import { describe, expect, it } from 'vitest';
import {
  calculateStatutoryRetentionDate,
  evaluatePoctComparability,
  evaluatePtEvent,
  evaluateRollingPtStreak,
  getAlternativeAccuracySchedule,
  getPtPassThresholdPct,
  IMMUNOHEMATOLOGY_100_PCT_ANALYTES,
  lookupTightenedCliaLimit,
  NEWLY_REGULATED_CLIA_2025_ANALYTES,
  REMOVED_CLIA_2025_ANALYTES,
  requiresBiannualAlternativeAssessment,
  TIGHTENED_CLIA_2025_LIMITS,
} from '../src/engine/clia2025Rulebook';
import {
  computeCompetencyDueDate,
  evaluateEnvironmentalExcursion,
  evaluateStaffCompetency,
  ISO_15189_ANNEX_A_POCT_CLAUSES,
} from '../src/engine/competency';
import { evaluateCapaGate, isSubstantiveRootCause } from '../src/engine/capaGate';
import {
  generateIqcCsvTemplate,
  MAX_CSV_IMPORT_ROWS,
  parseIqcCsv,
} from '../src/engine/csvParser';
import {
  canonicalJsonStringify,
  createAuditLedgerEntry,
  GENESIS_HASH,
  verifyAuditChain,
} from '../src/engine/auditChain';
import { PhiGuardBlockedError } from '../src/engine/phiGuard';
import { PHI_GUARD_BLOCKED_CODE } from '../src/engine/types';
import { calculateZScore } from '../src/engine/westgard';

describe('CLIA 2025 (CMS-3355-F) Rulebook, PT Streaks, Retention & Annex A POCT', () => {
  it('encodes exact 29 newly regulated Subpart I analytes and 5 removed analytes', () => {
    expect(NEWLY_REGULATED_CLIA_2025_ANALYTES).toHaveLength(29);
    const uniqueNewCodes = new Set(NEWLY_REGULATED_CLIA_2025_ANALYTES.map((a) => a.code));
    expect(uniqueNewCodes.size).toBe(29);

    const bySection = (s: string) =>
      NEWLY_REGULATED_CLIA_2025_ANALYTES.filter((a) => a.section === s).length;
    expect(bySection('493.927_GENERAL_IMMUNOLOGY')).toBe(3);
    expect(bySection('493.931_ROUTINE_CHEMISTRY')).toBe(12);
    expect(bySection('493.933_ENDOCRINOLOGY')).toBe(11);
    expect(bySection('493.937_TOXICOLOGY')).toBe(3);

    expect(REMOVED_CLIA_2025_ANALYTES).toHaveLength(5);
    for (const removed of REMOVED_CLIA_2025_ANALYTES) {
      expect(requiresBiannualAlternativeAssessment(removed.code)).toBe(true);
    }
    expect(requiresBiannualAlternativeAssessment('HBA1C')).toBe(false);
  });

  it('enforces 100% pass threshold on Blood Bank Unexpected Antibody Detection and 80% on general analytes', () => {
    expect(IMMUNOHEMATOLOGY_100_PCT_ANALYTES).toHaveLength(4);
    expect(getPtPassThresholdPct('UNEXPECTED_ANTIBODY')).toBe(100);
    expect(getPtPassThresholdPct('HBA1C')).toBe(80);

    const bb80 = evaluatePtEvent({
      analyteCode: 'UNEXPECTED_ANTIBODY',
      eventCode: 'CAP-BB-2026-A',
      eventDate: '2026-04-15',
      scorePct: 80,
    });
    expect(bb80.gradingStatus).toBe('UNSATISFACTORY');
    expect(bb80.retentionUntil).toBe('2036-04-15'); // 10-year 21 CFR 606.160

    const bb100 = evaluatePtEvent({
      analyteCode: 'UNEXPECTED_ANTIBODY',
      eventCode: 'CAP-BB-2026-B',
      eventDate: '2026-08-15',
      scorePct: 100,
    });
    expect(bb100.gradingStatus).toBe('SATISFACTORY');

    const chem80 = evaluatePtEvent({
      analyteCode: 'HBA1C',
      eventCode: 'CAP-GH2-2026-A',
      eventDate: '2026-04-15',
      scorePct: 80,
    });
    expect(chem80.gradingStatus).toBe('SATISFACTORY');
    expect(chem80.retentionUntil).toBe('2028-04-15'); // 2-year 42 CFR 493.1105
  });

  it('flags rolling 3-event unsuccessful PT on 2 consecutive or 2-of-3 unsatisfactory events', () => {
    const twoConsecutive = evaluateRollingPtStreak('HBA1C', [
      { eventDate: '2026-01-10', gradingStatus: 'SATISFACTORY' },
      { eventDate: '2026-05-10', gradingStatus: 'UNSATISFACTORY' },
      { eventDate: '2026-09-10', gradingStatus: 'UNSATISFACTORY' },
    ]);
    expect(twoConsecutive.consecutiveUnsatisfactory).toBe(true);
    expect(twoConsecutive.unsuccessfulPtEscalation).toBe(true);
    expect(twoConsecutive.requiresCapa).toBe(true);

    const twoOfThree = evaluateRollingPtStreak('HBA1C', [
      { eventDate: '2026-01-10', gradingStatus: 'UNSATISFACTORY' },
      { eventDate: '2026-05-10', gradingStatus: 'SATISFACTORY' },
      { eventDate: '2026-09-10', gradingStatus: 'LATE' },
    ]);
    expect(twoOfThree.consecutiveUnsatisfactory).toBe(false);
    expect(twoOfThree.unsuccessfulPtEscalation).toBe(true);

    const singleFailOk = evaluateRollingPtStreak('HBA1C', [
      { eventDate: '2026-01-10', gradingStatus: 'SATISFACTORY' },
      { eventDate: '2026-05-10', gradingStatus: 'UNSATISFACTORY' },
      { eventDate: '2026-09-10', gradingStatus: 'SATISFACTORY' },
    ]);
    expect(singleFailOk.unsuccessfulPtEscalation).toBe(false);
    expect(singleFailOk.requiresCapa).toBe(false);
  });

  it('stamps all 42 CFR 493.1105 and 21 CFR 606.160 retention horizons accurately', () => {
    expect(calculateStatutoryRetentionDate('GENERAL_QC_PT_SOP', '2026-12-01')).toMatchObject({
      yearsMinimum: 2,
      retainUntilDate: '2028-12-01',
      lifetimeOfSystemRequired: false,
    });
    expect(calculateStatutoryRetentionDate('METHOD_VERIFICATION', '2026-12-01')).toMatchObject({
      yearsMinimum: 2,
      retainUntilDate: '2028-12-01',
      lifetimeOfSystemRequired: true,
    });
    expect(calculateStatutoryRetentionDate('CYTOLOGY_SLIDES', '2026-12-01')).toMatchObject({
      yearsMinimum: 5,
      retainUntilDate: '2031-12-01',
    });
    expect(calculateStatutoryRetentionDate('PATHOLOGY_HISTOPATHOLOGY', '2026-12-01')).toMatchObject({
      yearsMinimum: 10,
      retainUntilDate: '2036-12-01',
    });
    expect(calculateStatutoryRetentionDate('BLOOD_BANK_21CFR606', '2026-12-01')).toMatchObject({
      yearsMinimum: 10,
      retainUntilDate: '2036-12-01',
    });
  });

  it('evaluates ISO 15189:2022 Annex A.3 POCT-to-central-lab comparability for POCT-ICU-04', () => {
    const pass = evaluatePoctComparability({
      deviceId: 'POCT-ICU-04',
      assayCode: 'GLU',
      maxAllowableDiffPct: 8.0,
      pairedComparisons: [
        { accessionToken: 'ACC-2026-P1', poctValue: 104, centralLabValue: 100 },
        { accessionToken: 'ACC-2026-P2', poctValue: 210, centralLabValue: 200 },
      ],
    });
    expect(pass.comparable).toBe(true);
    expect(pass.maxObservedDiffPct).toBe(5.0);

    const fail = evaluatePoctComparability({
      deviceId: 'POCT-ICU-04',
      assayCode: 'GLU',
      maxAllowableDiffPct: 8.0,
      pairedComparisons: [
        { accessionToken: 'ACC-2026-P3', poctValue: 112, centralLabValue: 100 },
      ],
    });
    expect(fail.comparable).toBe(false);
    expect(fail.maxObservedDiffPct).toBe(12.0);
  });
});

describe('CLIA 6-Element Competency (5-Element PPM, QSO-25-10) & Cold-Chain Excursions', () => {
  it('computes Year-1 6-month and 12-month competency deadlines from firstTestingDate', () => {
    expect(computeCompetencyDueDate('2026-06-15', 'YEAR1_6MO')).toBe('2026-12-15');
    expect(computeCompetencyDueDate('2026-06-15', 'YEAR1_12MO')).toBe('2027-06-15');
    expect(computeCompetencyDueDate('2025-01-10', 'ANNUAL', '2026-01-10')).toBe('2027-01-10');
  });

  it('enforces 6 elements for MLS and 5 elements (Element 4 exempt) for PPM_PROVIDER', () => {
    const mlsMissingEl4 = evaluateStaffCompetency(
      {
        staffCode: 'MLS-02',
        roleType: 'MLS',
        assayOrPlatform: 'Cobas-Sim c503',
        isPoct: false,
        firstTestingDate: '2025-01-15',
        initialTrainingDate: '2025-01-05',
        cycleType: 'ANNUAL',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: false,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: false,
        assessorQualified: true,
        dueDateOverride: '2026-11-01',
      },
      '2026-12-01',
    );
    expect(mlsMissingEl4.requiredElementCount).toBe(6);
    expect(mlsMissingEl4.missingElements).toEqual(['EL4_MAINTENANCE_FUNCTION_CHECKS']);
    expect(mlsMissingEl4.authStatus).toBe('OVERDUE_HOLD');

    const ppmNoEl4 = evaluateStaffCompetency(
      {
        staffCode: 'PPM-01',
        roleType: 'PPM_PROVIDER',
        assayOrPlatform: 'Wet Mount Microscopy',
        isPoct: false,
        firstTestingDate: '2025-01-15',
        initialTrainingDate: '2025-01-10',
        cycleType: 'ANNUAL',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: false,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: false,
        assessorQualified: true,
        completedDate: '2026-01-14',
      },
      '2026-12-01',
    );
    expect(ppmNoEl4.requiredElementCount).toBe(5);
    expect(ppmNoEl4.missingElements).toHaveLength(0);
    expect(ppmNoEl4.authStatus).toBe('AUTHORIZED');
  });

  it('flags OVERDUE_HOLD if initialTrainingDate > firstTestingDate or assessor is unqualified, and supports QSO-25-10 BSN POCT', () => {
    const bsnPoct = evaluateStaffCompetency(
      {
        staffCode: 'RN-BSN-04',
        roleType: 'POCT_RN_BSN',
        assayOrPlatform: 'POCT-ICU-04 Glucometer',
        isPoct: true,
        firstTestingDate: '2026-06-15',
        initialTrainingDate: '2026-06-01',
        cycleType: 'YEAR1_6MO',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: true,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: true,
        assessorQualified: true,
        completedDate: '2026-11-28',
      },
      '2026-12-01',
    );
    expect(bsnPoct.bsnPoctEligible).toBe(true);
    expect(bsnPoct.authStatus).toBe('AUTHORIZED');

    const badOrder = evaluateStaffCompetency(
      {
        staffCode: 'MLS-99',
        roleType: 'MLS',
        assayOrPlatform: 'CHEM-A1',
        isPoct: false,
        firstTestingDate: '2026-06-01',
        initialTrainingDate: '2026-06-15', // training AFTER testing
        cycleType: 'YEAR1_6MO',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: true,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: false,
        assessorQualified: true,
        completedDate: '2026-11-01',
      },
      '2026-12-01',
    );
    expect(badOrder.trainingPrecedesTesting).toBe(false);
    expect(badOrder.authStatus).toBe('OVERDUE_HOLD');

    const badAssessor = evaluateStaffCompetency(
      {
        staffCode: 'MLS-98',
        roleType: 'MLS',
        assayOrPlatform: 'CHEM-A1',
        isPoct: false,
        firstTestingDate: '2026-06-01',
        initialTrainingDate: '2026-05-20',
        cycleType: 'YEAR1_6MO',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: true,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: false,
        assessorQualified: false,
        completedDate: '2026-11-01',
      },
      '2026-12-01',
    );
    expect(badAssessor.authStatus).toBe('OVERDUE_HOLD');
  });

  it('auto-quarantines stored reagent lots on cold-chain temperature excursions and accepts in-range logs', () => {
    const ok = evaluateEnvironmentalExcursion({
      storageUnitId: 'fridge-chem-01',
      unitName: 'Chem Reagent Fridge #1',
      unitType: 'FRIDGE_2_8',
      minLimitC: 2.0,
      maxLimitC: 8.0,
      recordedMinC: 3.2,
      recordedMaxC: 6.8,
      recordedCurrC: 4.5,
    });
    expect(ok.excursionDetected).toBe(false);
    expect(ok.shouldQuarantineStoredLots).toBe(false);
    expect(ok.recommendedLotStatus).toBe('ACTIVE');

    const high = evaluateEnvironmentalExcursion({
      storageUnitId: 'fridge-chem-01',
      unitName: 'Chem Reagent Fridge #1',
      unitType: 'FRIDGE_2_8',
      minLimitC: 2.0,
      maxLimitC: 8.0,
      recordedMinC: 4.0,
      recordedMaxC: 10.4,
      recordedCurrC: 9.2,
      durationMinutes: 45,
    });
    expect(high.excursionDetected).toBe(true);
    expect(high.direction).toBe('HIGH');
    expect(high.shouldQuarantineStoredLots).toBe(true);
    expect(high.recommendedLotStatus).toBe('QUARANTINED_TEMP');

    const both = evaluateEnvironmentalExcursion({
      storageUnitId: 'freezer-01',
      unitName: 'Control Freezer -20C',
      unitType: 'FREEZER_M20',
      minLimitC: -25.0,
      maxLimitC: -15.0,
      recordedMinC: -28.0,
      recordedMaxC: -12.0,
      recordedCurrC: -18.0,
    });
    expect(both.direction).toBe('BOTH');
    expect(both.shouldQuarantineStoredLots).toBe(true);
  });
});

describe('Closed-Loop CAPA 4-Prerequisite Release Gate (evaluateCapaGate)', () => {
  const validCapaInput = {
    jiraIssueKey: 'LAB-12',
    sourceType: 'WESTGARD_REJECT' as const,
    rootCause: 'Positive bias linked to cumulative reagent lot drift on LOT-HBA1C-04 (+5.86% EP26).',
    correctiveAction: 'Reverted to verified baseline LOT-HBA1C-01, recalibrated CHEM-A1, and ran recovery QC.',
    repeatQcVerified: true,
    repeatQcRunId: 'run-hba1c-012',
    lookbackCompleted: true,
    aggregateSpecimenCount: 18,
    lookbackAccessions: [
      {
        accessionToken: 'ACC-2026-0412',
        exceedsRcv: true,
        disposition: 'CORRECTED_REPORT_ISSUED' as const,
        clinicianNotifiedAt: '2026-12-01T12:15:00Z',
      },
    ],
    reviewerAccountId: '557058:tech-supervisor-01',
    reviewerSignedAt: '2026-12-01T12:30:00Z',
  };

  it('allows CAPA closure when all 4 prerequisites and Zero-PHI checks pass', () => {
    const res = evaluateCapaGate(validCapaInput);
    expect(res.allowed).toBe(true);
    expect(res.missingRequirements).toHaveLength(0);
    expect(res.errorMessage).toBeUndefined();
    expect(res.checklist.every((item) => item.passed)).toBe(true);
  });

  it('rejects bare dismissive root causes ("clerical error", "human error", "typo", "N/A")', () => {
    for (const bad of ['clerical error', 'Clerical Error.', 'human error', 'typo', 'N/A', 'short']) {
      expect(isSubstantiveRootCause(bad).valid).toBe(false);
    }
    const res = evaluateCapaGate({ ...validCapaInput, rootCause: 'clerical error' });
    expect(res.allowed).toBe(false);
    expect(res.errorMessage).toContain('clerical error');
  });

  it('blocks premature closure when recovery QC, lookback, clinician notification, or supervisory sign-off is missing', () => {
    expect(evaluateCapaGate({ ...validCapaInput, repeatQcVerified: false }).allowed).toBe(false);
    expect(evaluateCapaGate({ ...validCapaInput, repeatQcRunId: null }).allowed).toBe(false);
    expect(evaluateCapaGate({ ...validCapaInput, lookbackCompleted: false }).allowed).toBe(false);
    expect(
      evaluateCapaGate({
        ...validCapaInput,
        lookbackAccessions: [
          {
            accessionToken: 'ACC-2026-0412',
            exceedsRcv: true,
            disposition: 'CORRECTED_REPORT_REQUIRED',
            clinicianNotifiedAt: null,
          },
        ],
      }).allowed,
    ).toBe(false);
    expect(evaluateCapaGate({ ...validCapaInput, reviewerAccountId: null }).allowed).toBe(false);
  });

  it('blocks CAPA closure if PHI is present in rootCause or correctiveAction', () => {
    const res = evaluateCapaGate({
      ...validCapaInput,
      rootCause: 'Sample for Patient: John Smith (SSN 123-45-6789) showed reagent drift.',
    });
    expect(res.allowed).toBe(false);
    expect(res.errorMessage).toContain(PHI_GUARD_BLOCKED_CODE);
  });
});

describe('Validated Synthetic IQC CSV Importer (parseIqcCsv)', () => {
  it('parses the generated CSV template and quoted notes with commas cleanly', () => {
    const templateRes = parseIqcCsv(generateIqcCsvTemplate());
    expect(templateRes.valid).toBe(true);
    expect(templateRes.rows).toHaveLength(2);
    expect(templateRes.rows[0]?.l1Value).toBe(6.02);

    const quoted = [
      'run_timestamp,l1_value,l2_value,l3_value,reagent_lot_number,operator_note',
      '2026-12-01T08:00:00Z,6.05,9.55,12.01,LOT-HBA1C-01,"Recalibrated CHEM-A1, verified L1/L2/L3"',
    ].join('\r\n');
    const qRes = parseIqcCsv(quoted);
    expect(qRes.valid).toBe(true);
    expect(qRes.rows[0]?.l3Value).toBe(12.01);
    expect(qRes.rows[0]?.operatorNote).toBe('Recalibrated CHEM-A1, verified L1/L2/L3');
  });

  it('rejects PHI rows, missing/unknown headers, bad numbers/timestamps, and > 500 row imports', () => {
    const phiCsv = [
      'run_timestamp,l1_value,l2_value,operator_note',
      '2026-12-01T08:00:00Z,6.02,9.51,Contact jane.doe@clinic.org for MRN: 882211',
    ].join('\n');
    const phiRes = parseIqcCsv(phiCsv);
    expect(phiRes.valid).toBe(false);
    expect(phiRes.errors[0]?.code).toBe(PHI_GUARD_BLOCKED_CODE);

    expect(parseIqcCsv('run_timestamp,l1_value\n2026-12-01T08:00:00Z,6.0').errors[0]?.code).toBe(
      'INVALID_HEADER',
    );
    expect(parseIqcCsv('run_timestamp,l1_value,l2_value,patient_name\n2026-12-01T08:00:00Z,6.0,9.5,X').errors[0]?.code).toBe(
      'INVALID_HEADER',
    );
    expect(parseIqcCsv('run_timestamp,l1_value,l2_value\nbad-date,6.0,9.5').errors[0]?.code).toBe(
      'INVALID_TIMESTAMP',
    );
    expect(parseIqcCsv('run_timestamp,l1_value,l2_value\n2026-12-01T08:00:00Z,abc,9.5').errors[0]?.code).toBe(
      'INVALID_NUMBER',
    );

    const tooMany = [
      'run_timestamp,l1_value,l2_value',
      ...Array.from({ length: MAX_CSV_IMPORT_ROWS + 1 }, () => '2026-12-01T08:00:00Z,6.0,9.5'),
    ].join('\n');
    expect(parseIqcCsv(tooMany).errors[0]?.code).toBe('ROW_LIMIT_EXCEEDED');
  });
});

describe('Tamper-Evident SHA-256 Audit Ledger Chain (auditChain.ts)', () => {
  it('produces identical canonical JSON regardless of object key insertion order', () => {
    const a = canonicalJsonStringify({ b: 2, a: { z: true, m: [3, 1] } });
    const b = canonicalJsonStringify({ a: { m: [3, 1], z: true }, b: 2 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"m":[3,1],"z":true},"b":2}');
  });

  it('builds and verifies a 12-entry genesis-linked SHA-256 chain as CHAIN_INTACT', () => {
    const entries = [];
    let prev = GENESIS_HASH;
    for (let i = 1; i <= 12; i += 1) {
      const entry = createAuditLedgerEntry(
        {
          seqNo: i,
          eventId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          eventTs: `2026-12-01T${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '30' : '00'}:00Z`,
          actorAccountId: '557058:mls-01',
          eventType: i === 11 ? 'REPEAT_QC_BLOCKED' : 'QC_RUN_EVALUATED',
          entityRef: `HBA1C:RUN-${i}`,
          payload: { runSeq: i, verdict: i === 10 ? 'REJECT' : 'ACCEPT' },
        },
        prev,
      );
      entries.push(entry);
      prev = entry.entryHash;
    }

    const check = verifyAuditChain(entries);
    expect(check.intact).toBe(true);
    expect(check.status).toBe('CHAIN_INTACT');
    expect(check.verifiedCount).toBe(12);
    expect(check.brokenAtSeqNo).toBeNull();

    // Order-independent replay (re-sorts by seqNo)
    expect(verifyAuditChain(entries.slice().reverse()).intact).toBe(true);
  });

  it('detects 1-byte payload mutation, broken prevHash links, and deleted rows with exact brokenAtSeqNo', () => {
    const e1 = createAuditLedgerEntry(
      {
        seqNo: 1,
        eventId: 'evt-1',
        eventTs: '2026-12-01T08:00:00Z',
        actorAccountId: 'acct-1',
        eventType: 'QC_RUN_EVALUATED',
        entityRef: 'HBA1C:RUN-1',
        payload: { verdict: 'REJECT' },
      },
      GENESIS_HASH,
    );
    const e2 = createAuditLedgerEntry(
      {
        seqNo: 2,
        eventId: 'evt-2',
        eventTs: '2026-12-01T08:15:00Z',
        actorAccountId: 'acct-1',
        eventType: 'REPEAT_QC_BLOCKED',
        entityRef: 'HBA1C:RUN-2',
        payload: { verdict: 'BLOCKED_REPEAT' },
      },
      e1.entryHash,
    );
    const e3 = createAuditLedgerEntry(
      {
        seqNo: 3,
        eventId: 'evt-3',
        eventTs: '2026-12-01T09:00:00Z',
        actorAccountId: 'acct-2',
        eventType: 'CAPA_SIGNED_OFF',
        entityRef: 'LAB-12',
        payload: { gateReady: true },
      },
      e2.entryHash,
    );

    // 1-byte tamper on entry 2 payloadJson
    const tamperedPayload = [
      e1,
      { ...e2, payloadJson: e2.payloadJson.replace('BLOCKED_REPEAT', 'BLOCKED_REPEAS') },
      e3,
    ];
    const rTamper = verifyAuditChain(tamperedPayload);
    expect(rTamper.intact).toBe(false);
    expect(rTamper.status).toBe('CHAIN_TAMPERED');
    expect(rTamper.brokenAtSeqNo).toBe(2);

    // Deleted middle entry (sequence gap)
    const rGap = verifyAuditChain([e1, e3]);
    expect(rGap.intact).toBe(false);
    expect(rGap.brokenAtSeqNo).toBe(3);

    // Broken prevHash link
    const rPrev = verifyAuditChain([e1, { ...e2, prevHash: 'f'.repeat(64) }, e3]);
    expect(rPrev.intact).toBe(false);
    expect(rPrev.brokenAtSeqNo).toBe(2);
  });

  it('rejects PHI payloads before hashing into audit_ledger and reports EMPTY for zero entries', () => {
    expect(verifyAuditChain([]).status).toBe('EMPTY');
    expect(() =>
      createAuditLedgerEntry(
        {
          seqNo: 1,
          eventId: 'evt-phi',
          eventTs: '2026-12-01T08:00:00Z',
          actorAccountId: 'acct-1',
          eventType: 'CAPA_UPDATED',
          entityRef: 'LAB-12',
          payload: { note: 'Patient: Jane Doe SSN 123-45-6789' },
        },
        GENESIS_HASH,
      ),
    ).toThrow(PhiGuardBlockedError);
  });
});

describe('Property-based strict-inequality Z-score boundary sweep', () => {
  const meanSdPairs = [
    [6.0, 0.1],
    [9.5, 0.16],
    [13.5, 0.14],
    [90.0, 1.1],
    [3.8, 0.032],
    [138.0, 1.0],
    [38.0, 0.72],
    [1.05, 0.022],
  ] as const;

  for (const [mean, sd] of meanSdPairs) {
    it(`preserves exact integer Z-scores (-3..+3) without IEEE-754 drift for μ=${mean}, σ=${sd}`, () => {
      for (const k of [-3, -2, -1, 0, 1, 2, 3]) {
        const x = mean + k * sd;
        expect(calculateZScore(x, mean, sd)).toBe(k);
      }
    });
  }
});

describe('Parameterized CLIA 2025 Subpart I registry & Blood Bank 100% verification', () => {
  for (const analyte of NEWLY_REGULATED_CLIA_2025_ANALYTES) {
    it(`grades CLIA 2025 newly regulated analyte ${analyte.code} (${analyte.section}) cleanly at 80% threshold`, () => {
      const pass = evaluatePtEvent({
        analyteCode: analyte.code,
        eventCode: `PT-${analyte.code}-2026`,
        eventDate: '2026-06-01',
        scorePct: 80,
      });
      const fail = evaluatePtEvent({
        analyteCode: analyte.code,
        eventCode: `PT-${analyte.code}-2026F`,
        eventDate: '2026-06-01',
        scorePct: 79.9,
      });
      expect(pass.gradingStatus).toBe('SATISFACTORY');
      expect(fail.gradingStatus).toBe('UNSATISFACTORY');
      expect(pass.retentionUntil).toBe('2028-06-01');
    });
  }

  for (const bb of IMMUNOHEMATOLOGY_100_PCT_ANALYTES) {
    it(`enforces strict 100% pass & 10-year 21 CFR 606.160 retention for Blood Bank analyte ${bb.code}`, () => {
      const fail99 = evaluatePtEvent({
        analyteCode: bb.code,
        eventCode: `BB-${bb.code}-1`,
        eventDate: '2026-06-01',
        scorePct: 99,
      });
      const pass100 = evaluatePtEvent({
        analyteCode: bb.code,
        eventCode: `BB-${bb.code}-2`,
        eventDate: '2026-06-01',
        scorePct: 100,
      });
      expect(fail99.gradingStatus).toBe('UNSATISFACTORY');
      expect(pass100.gradingStatus).toBe('SATISFACTORY');
      expect(pass100.retentionUntil).toBe('2036-06-01');
    });
  }

  it('encodes CMS-3355-F tightened quantitative limits and biannual alternative accuracy schedule for removed analytes', () => {
    expect(TIGHTENED_CLIA_2025_LIMITS.length).toBeGreaterThanOrEqual(20);
    expect(lookupTightenedCliaLimit('HGB')?.clia2025Limit).toBe('TV ± 4%');
    expect(lookupTightenedCliaLimit('HBA1C')?.clia2025Limit).toBe('TV ± 8%');
    expect(lookupTightenedCliaLimit('K')?.clia2025Limit).toBe('TV ± 0.3 mmol/L');
    expect(lookupTightenedCliaLimit('GLU')?.clia2025Limit).toContain('± 8%');
    expect(lookupTightenedCliaLimit('UNEXPECTED_ANTIBODY')?.clia2025Limit).toBe('100% accuracy');

    const biannual = getAlternativeAccuracySchedule('LDH_ISOENZYMES', '2026-01-15');
    expect(biannual).toMatchObject({
      analyteCode: 'LDH_ISOENZYMES',
      required: true,
      cadenceMonths: 6,
      nextDueDate: '2026-07-15',
    });
    expect(getAlternativeAccuracySchedule('HBA1C', '2026-01-15').required).toBe(false);
  });

  it('attaches ISO 15189:2022 Annex A (A.2, A.3, A.4) and QSO-25-10 virtual observation status for POCT operators', () => {
    expect(ISO_15189_ANNEX_A_POCT_CLAUSES.map((c) => c.clause)).toEqual(['A.2', 'A.3', 'A.4']);

    const poctEval = evaluateStaffCompetency(
      {
        staffCode: 'RN-ICU-04',
        roleType: 'POCT_RN_BSN',
        assayOrPlatform: 'POCT-ICU-04',
        isPoct: true,
        firstTestingDate: '2026-06-01',
        initialTrainingDate: '2026-05-20',
        cycleType: 'YEAR1_6MO',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: true,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: true,
        assessorQualified: true,
        completedDate: '2026-11-25',
      },
      '2026-12-01',
    );
    expect(poctEval.virtualObsPermitted).toBe(true);
    expect(poctEval.bsnPoctEligible).toBe(true);
    expect(poctEval.iso15189AnnexAClauses).toHaveLength(3);
  });
});
