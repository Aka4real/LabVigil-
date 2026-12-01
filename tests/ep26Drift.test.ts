import { describe, expect, it } from 'vitest';
import {
  computeCompoundedCumulativeDrift,
  computeEp26Limits,
  CUMULATIVE_LOT_DRIFT_ALERT,
  evaluatePairedSamples,
  evaluateReagentLotVerification,
  isEp26ExemptAssay,
  PAIRWISE_LOT_DRIFT_FAIL,
} from '../src/engine/ep26Drift';
import { PhiGuardBlockedError } from '../src/engine/phiGuard';

describe('CLSI EP26-Ed2 limits & compounded cumulative drift math', () => {
  it('computes HbA1c CLIA 2025 limits (TEa 8.0% -> CD 4.00%, RL 2.40%)', () => {
    expect(computeEp26Limits(8.0)).toEqual({
      teaPct: 8.0,
      criticalDiffPct: 4.0,
      rejectionLimitPct: 2.4,
    });
  });

  it('throws on zero, negative, or non-finite TEa', () => {
    expect(() => computeEp26Limits(0)).toThrow(RangeError);
    expect(() => computeEp26Limits(-4)).toThrow(RangeError);
    expect(() => computeEp26Limits(Number.NaN)).toThrow(RangeError);
  });

  it('compounds HbA1c Lots #2 (+1.90%), #3 (+2.00%), #4 (+1.85%) to exact +5.86% cumulative drift', () => {
    expect(computeCompoundedCumulativeDrift([1.9])).toBe(1.9);
    expect(computeCompoundedCumulativeDrift([1.9, 2.0])).toBe(3.94);
    expect(computeCompoundedCumulativeDrift([1.9, 2.0, 1.85])).toBe(5.86);
  });

  it('handles negative cumulative drift and cancelling opposite-sign lot shifts accurately', () => {
    expect(computeCompoundedCumulativeDrift([-1.9, -2.0, -1.85])).toBe(-5.64);
    expect(computeCompoundedCumulativeDrift([2.0, -2.0])).toBe(-0.04);
    expect(computeCompoundedCumulativeDrift([])).toBe(0);
  });

  it('rejects fewer than 3 paired patient samples and non-positive oldValue', () => {
    expect(() =>
      evaluatePairedSamples([
        { accessionToken: 'ACC-2026-01', oldValue: 6.0, newValue: 6.1 },
        { accessionToken: 'ACC-2026-02', oldValue: 8.0, newValue: 8.1 },
      ]),
    ).toThrow(/at least 3/i);

    expect(() =>
      evaluatePairedSamples([
        { accessionToken: 'ACC-2026-01', oldValue: 0, newValue: 6.1 },
        { accessionToken: 'ACC-2026-02', oldValue: 8.0, newValue: 8.1 },
        { accessionToken: 'ACC-2026-03', oldValue: 10.0, newValue: 10.1 },
      ]),
    ).toThrow(RangeError);
  });
});

describe('CLSI EP26-Ed2 Reagent Lot Verification verdicts & coagulation exemption', () => {
  it('flags HbA1c Lot #4 as QUARANTINE_CUMULATIVE_DRIFT (+5.86% > 4.00% CD) despite passing pairwise (+1.85% <= 2.40% RL)', () => {
    const res = evaluateReagentLotVerification({
      assayCode: 'HBA1C',
      teaPct: 8.0,
      currentLotNumber: 'LOT-HBA1C-03',
      candidateLotNumber: 'LOT-HBA1C-04',
      priorPairwiseBiasesPct: [1.9, 2.0],
      pairedSamples: [
        { accessionToken: 'ACC-2026-0301', oldValue: 5.4, newValue: 5.5 }, // +1.85%
        { accessionToken: 'ACC-2026-0302', oldValue: 6.5, newValue: 6.62 }, // +1.85%
        { accessionToken: 'ACC-2026-0303', oldValue: 9.2, newValue: 9.37 }, // +1.85%
      ],
    });

    expect(res.exempt).toBe(false);
    expect(res.meanPairwiseBiasPct).toBe(1.85);
    expect(res.pairwisePass).toBe(true);
    expect(res.cumulativeDriftPct).toBe(5.86);
    expect(res.cumulativePass).toBe(false);
    expect(res.verdict).toBe('QUARANTINE_CUMULATIVE_DRIFT');
    expect(res.alertCode).toBe(CUMULATIVE_LOT_DRIFT_ALERT);
    expect(res.recommendedLotStatus).toBe('QUARANTINED_DRIFT');
    expect(res.investigationClue).toMatch(/contributing investigation clue/i);
  });

  it('accepts Lot #2 (+1.90% pairwise, +1.90% cumulative) and Lot #3 (+2.00% pairwise, +3.94% cumulative <= 4.00% CD)', () => {
    const lot3 = evaluateReagentLotVerification({
      assayCode: 'HBA1C',
      teaPct: 8.0,
      currentLotNumber: 'LOT-HBA1C-02',
      candidateLotNumber: 'LOT-HBA1C-03',
      priorPairwiseBiasesPct: [1.9],
      pairedSamples: [
        { accessionToken: 'ACC-2026-0201', oldValue: 5.0, newValue: 5.1 }, // +2.00%
        { accessionToken: 'ACC-2026-0202', oldValue: 7.0, newValue: 7.14 }, // +2.00%
        { accessionToken: 'ACC-2026-0203', oldValue: 10.0, newValue: 10.2 }, // +2.00%
      ],
    });
    expect(lot3.pairwisePass).toBe(true);
    expect(lot3.cumulativePass).toBe(true);
    expect(lot3.cumulativeDriftPct).toBe(3.94);
    expect(lot3.verdict).toBe('ACCEPT');
    expect(lot3.recommendedLotStatus).toBe('ACTIVE');
  });

  it('rejects pairwise failure (REJECT_PAIRWISE) when pairwise > RL but cumulative <= CD', () => {
    const res = evaluateReagentLotVerification({
      assayCode: 'HBA1C',
      teaPct: 8.0,
      currentLotNumber: 'LOT-HBA1C-01',
      candidateLotNumber: 'LOT-HBA1C-02B',
      priorPairwiseBiasesPct: [],
      pairedSamples: [
        { accessionToken: 'ACC-2026-0501', oldValue: 10.0, newValue: 10.3 }, // +3.00%
        { accessionToken: 'ACC-2026-0502', oldValue: 10.0, newValue: 10.3 },
        { accessionToken: 'ACC-2026-0503', oldValue: 10.0, newValue: 10.3 },
      ],
    });
    expect(res.pairwisePass).toBe(false);
    expect(res.cumulativePass).toBe(true);
    expect(res.verdict).toBe('REJECT_PAIRWISE');
    expect(res.alertCode).toBe(PAIRWISE_LOT_DRIFT_FAIL);
    expect(res.recommendedLotStatus).toBe('QUARANTINED_DRIFT');
  });

  it('returns REJECT_BOTH when a single candidate lot breaches both RL and CD', () => {
    const res = evaluateReagentLotVerification({
      assayCode: 'HBA1C',
      teaPct: 8.0,
      currentLotNumber: 'LOT-HBA1C-01',
      candidateLotNumber: 'LOT-HBA1C-BAD',
      priorPairwiseBiasesPct: [],
      pairedSamples: [
        { accessionToken: 'ACC-2026-0601', oldValue: 10.0, newValue: 10.5 }, // +5.00%
        { accessionToken: 'ACC-2026-0602', oldValue: 10.0, newValue: 10.5 },
        { accessionToken: 'ACC-2026-0603', oldValue: 10.0, newValue: 10.5 },
      ],
    });
    expect(res.pairwisePass).toBe(false);
    expect(res.cumulativePass).toBe(false);
    expect(res.verdict).toBe('REJECT_BOTH');
  });

  it('marks INR / PT and aPTT coagulation assays explicitly EXEMPT_COAGULATION', () => {
    expect(isEp26ExemptAssay('INR')).toBe(true);
    expect(isEp26ExemptAssay('INR/PT')).toBe(true);
    expect(isEp26ExemptAssay('aPTT')).toBe(true);
    expect(isEp26ExemptAssay('HBA1C')).toBe(false);

    const res = evaluateReagentLotVerification({
      assayCode: 'INR',
      teaPct: 15.0,
      currentLotNumber: 'LOT-PT-01',
      candidateLotNumber: 'LOT-PT-02',
      priorPairwiseBiasesPct: [8.0],
      pairedSamples: [],
    });
    expect(res.exempt).toBe(true);
    expect(res.verdict).toBe('EXEMPT_COAGULATION');
    expect(res.recommendedLotStatus).toBe('ACTIVE');
    expect(res.exemptionReason).toMatch(/ISI\/MNPT/i);
  });

  it('enforces Zero-PHI on accession tokens and lot identifiers during EP26 verification', () => {
    expect(() =>
      evaluateReagentLotVerification({
        assayCode: 'HBA1C',
        teaPct: 8.0,
        currentLotNumber: 'LOT-HBA1C-01',
        candidateLotNumber: 'LOT-HBA1C-02',
        priorPairwiseBiasesPct: [],
        pairedSamples: [
          { accessionToken: 'MRN: 8492014', oldValue: 6.0, newValue: 6.05 },
          { accessionToken: 'ACC-2026-02', oldValue: 7.0, newValue: 7.05 },
          { accessionToken: 'ACC-2026-03', oldValue: 9.0, newValue: 9.05 },
        ],
      }),
    ).toThrow(PhiGuardBlockedError);
  });
});
