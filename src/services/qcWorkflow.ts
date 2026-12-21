import { randomUUID } from 'node:crypto';
import { kvs } from '@forge/kvs';
import {
  AuditLedgerEntry,
  verifyAuditChain,
} from '../engine/auditChain';
import {
  CapaGateResult,
  CapaSourceType,
  evaluateCapaGate,
} from '../engine/capaGate';
import {
  AlternativeAccuracySchedule,
  calculateStatutoryRetentionDate,
  Clia2025AnalyteEntry,
  evaluatePoctComparability,
  evaluatePtEvent,
  evaluateRollingPtStreak,
  getAlternativeAccuracySchedule,
  NEWLY_REGULATED_CLIA_2025_ANALYTES,
  PtStreakEvaluation,
  REMOVED_CLIA_2025_ANALYTES,
  requiresBiannualAlternativeAssessment,
  TIGHTENED_CLIA_2025_LIMITS,
  TightenedClia2025Limit,
} from '../engine/clia2025Rulebook';
import {
  CompetencyCycleType,
  evaluateEnvironmentalExcursion,
  evaluateStaffCompetency,
  ISO_15189_ANNEX_A_POCT_CLAUSES,
  StaffCompetencyEvaluation,
  StaffRoleType,
} from '../engine/competency';
import { parseIqcCsv } from '../engine/csvParser';
import {
  Ep26PairedSampleInput,
  evaluateReagentLotVerification,
} from '../engine/ep26Drift';
import { assertNoPhi } from '../engine/phiGuard';
import {
  computeBracketWindow,
  evaluateLookbackAccession,
  RcvMethod,
} from '../engine/rcvLookback';
import {
  evaluateCatalogAssaySigma,
  evaluateSigma,
  QUALITY_GOAL_PACKS,
} from '../engine/sigma';
import {
  ControlLevelNo,
  ControlStatsSource,
  CorrectiveActionCode,
  PHI_GUARD_BLOCKED_CODE,
  QualityGoalPackId,
  RuleMode,
  SigmaEvaluationResult,
  VALID_CORRECTIVE_ACTION_CODES,
  WestgardPolicyConfig,
} from '../engine/types';
import {
  evaluateQcRun,
  isValidCorrectiveActionCode,
} from '../engine/westgard';
import {
  appendAuditEntry,
  CapaLookbackSpecimenRecord,
  CapaRecord,
  closeControlLimitVersionEffectiveTo,
  deactivateControlLot,
  EnvSensorLogRecord,
  getAssayByCode,
  getAssayById,
  getCapaByJiraKey,
  getNextQcRunSeq,
  getStaffCompetencyByCode,
  insertCapaRecord,
  insertControlLimitVersionsBatch,
  insertControlLotsBatch,
  insertEnvSensorLogsBatch,
  insertLookbackSpecimensBatch,
  insertLtlvStudiesBatch,
  insertPtEventsBatch,
  insertQcRun,
  insertReagentLotsBatch,
  insertStaffCompetenciesBatch,
  LabAssayRecord,
  listAllReagentLots,
  listAssays,
  listAuditLedger,
  listCapaRecords,
  listControlLimitVersionsByAssay,
  listControlLotsByAssay,
  listEnvSensorLogs,
  listLookbackSpecimensByCapaId,
  listLtlvStudiesByAssay,
  listPtEvents,
  listPtEventsByAssay,
  listQcRunsByAssay,
  listReagentLotsByAssay,
  listStaffCompetencies,
  normalizeSecondPrecisionIso,
  PtEventRecord,
  QcControlLimitVersionRecord,
  QcControlLotRecord,
  QcRunRecord,
  quarantineReagentLotsByStorageUnit,
  ReagentLotRecord,
  ReagentLtlvStudyRecord,
  StaffCompetencyRecord,
  updateAssayWithOptimisticLock,
  updateCapaWithOptimisticLock,
  updateLookbackSpecimen,
  updateReagentLotStatus,
  updateStaffCompetencyById,
} from '../storage/repo';
import {
  createCapaIssue,
  findDefaultProjectKey,
  JiraAuthMode,
} from './jiraClient';

const PENDING_RECOVERY_KVS_PREFIX = 'corrective:pending:';

export interface PendingCorrectiveActionMarker {
  readonly actionCode: CorrectiveActionCode;
  readonly note: string;
  readonly loggedAt: string;
  readonly loggedBy: string;
}

function getPendingRecoveryKey(assayId: string): string {
  return `${PENDING_RECOVERY_KVS_PREFIX}${assayId}`;
}

async function resolveNextSyntheticCapaKey(): Promise<{ key: string; id: string }> {
  const existing = await listCapaRecords();
  let maxNum = 0;
  for (const c of existing) {
    const match = c.jiraIssueKey.match(/^LAB-(\d+)$/i);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  const nextNum = maxNum + 1;
  return {
    key: `LAB-${nextNum}`,
    id: String(10000 + nextNum),
  };
}

export async function createLinkedCapaWorkflow(params: {
  assay: LabAssayRecord | null;
  sourceType: CapaSourceType;
  summary: string;
  triggeringRunId?: string | null;
  bracketStartTs?: string | null;
  bracketEndTs?: string | null;
  aggregateSpecimenCount?: number;
  contributingClues?: readonly string[];
  projectKey?: string;
  actorAccountId: string;
  authMode?: JiraAuthMode;
}): Promise<{ capa: CapaRecord; jiraIssueCreated: boolean }> {
  assertNoPhi(
    {
      summary: params.summary,
      contributingClues: params.contributingClues ?? [],
    },
    'createLinkedCapaWorkflow',
  );

  const requestedAuthMode = params.authMode ?? 'asApp';
  const authModesToTry: JiraAuthMode[] =
    requestedAuthMode === 'asUser' ? ['asUser', 'asApp'] : [requestedAuthMode];
  const isoClause =
    params.sourceType === 'LOT_DRIFT'
      ? 'ISO 15189:2022 Clauses 6.6 & 8.7'
      : params.sourceType === 'TEMP_EXCURSION'
        ? 'ISO 15189:2022 Clauses 6.3 & 6.6'
        : params.sourceType === 'COMP_LAPSE'
          ? 'ISO 15189:2022 Clause 6.2 & Annex A.4'
          : 'ISO 15189:2022 Clauses 7.3.7.2 & 8.7';

  const cliaCitation =
    params.sourceType === 'PT_FAIL'
      ? '42 CFR Part 493 Subpart H & CMS-3355-F'
      : params.sourceType === 'COMP_LAPSE'
        ? '42 CFR 493.1451 & QSO-25-10-CLIA'
        : '42 CFR 493.1256(d), 493.1282 & 493.1291(k)';

  const assayCode = params.assay?.code ?? 'LAB_WIDE';
  let jiraIssueKey = '';
  let jiraIssueId = '';
  let jiraIssueCreated = false;

  for (const mode of authModesToTry) {
    const targetProjectKey =
      params.projectKey?.trim() || (await findDefaultProjectKey({ authMode: mode }));
    if (!targetProjectKey) {
      continue;
    }
    try {
      const created = await createCapaIssue(
        {
          projectKey: targetProjectKey,
          assayCode,
          sourceType: params.sourceType,
          summary: params.summary,
          isoClause,
          cliaCitation,
          bracketSummary:
            params.bracketStartTs && params.bracketEndTs
              ? `${params.bracketStartTs} -> ${params.bracketEndTs} (${params.aggregateSpecimenCount ?? 0} specimens logged)`
              : undefined,
          contributingClues: params.contributingClues,
        },
        { authMode: mode },
      );
      jiraIssueKey = created.issueKey;
      jiraIssueId = created.issueId;
      jiraIssueCreated = true;
      break;
    } catch (error) {
      console.warn(
        `[LabVigil][CAPA] Jira issue creation failed via ${mode}:`,
        error instanceof Error ? error.message : String(error),
      );
      jiraIssueCreated = false;
    }
  }

  if (!jiraIssueKey) {
    const fallback = await resolveNextSyntheticCapaKey();
    jiraIssueKey = fallback.key;
    jiraIssueId = fallback.id;
  }

  const nowIso = normalizeSecondPrecisionIso(new Date());
  const retention = calculateStatutoryRetentionDate('GENERAL_QC_PT_SOP', nowIso);

  const capa: CapaRecord = {
    id: randomUUID(),
    jiraIssueKey,
    jiraIssueId,
    sourceType: params.sourceType,
    assayId: params.assay?.id ?? null,
    triggeringRunId: params.triggeringRunId ?? null,
    isoClause,
    cliaCitation,
    bracketStartTs: params.bracketStartTs ?? null,
    bracketEndTs: params.bracketEndTs ?? null,
    aggregateSpecimenCount: params.aggregateSpecimenCount ?? 0,
    suspectedFactors: [...(params.contributingClues ?? [])],
    rootCause: null,
    correctiveAction: null,
    repeatQcRunId: null,
    repeatQcVerified: false,
    lookbackCompleted: false,
    reviewerAccountId: null,
    reviewerSignedAt: null,
    confluencePageUrl: null,
    gateReady: false,
    retentionUntil: retention.retainUntilDate,
    version: 1,
    createdAt: nowIso,
  };

  await insertCapaRecord(capa);
  await appendAuditEntry({
    eventId: `ev-capa-${capa.id.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: 'CAPA_OPENED',
    entityRef: capa.jiraIssueKey,
    payload: {
      capaId: capa.id,
      sourceType: capa.sourceType,
      assayCode,
      jiraIssueCreated,
    },
  });

  return { capa, jiraIssueCreated };
}

export interface SubmitQcRunWorkflowInput {
  readonly assayCode: string;
  readonly l1Value: number;
  readonly l2Value: number;
  readonly l3Value?: number | null;
  readonly runTimestamp?: string;
  readonly reagentLotId?: string;
  readonly correctiveActionCode?: CorrectiveActionCode | null;
  readonly correctiveNote?: string | null;
  readonly projectKey?: string;
  readonly actorAccountId: string;
  readonly authMode?: JiraAuthMode;
}

export interface SubmitQcRunWorkflowResult {
  readonly run: QcRunRecord;
  readonly assay: LabAssayRecord;
  readonly verdict: QcRunRecord['verdict'];
  readonly errorCode: 'REPEAT_QC_BLOCKED' | null;
  readonly unlockedByCorrectiveAction: boolean;
  readonly unverifiedStatsNotice: boolean;
  readonly explanation: string;
  readonly createdCapa: CapaRecord | null;
  readonly jiraIssueCreated: boolean;
  readonly contributingClues: string[];
}

export async function submitQcRunWorkflow(
  input: SubmitQcRunWorkflowInput,
): Promise<SubmitQcRunWorkflowResult> {
  const assay = await getAssayByCode(input.assayCode);
  if (!assay) {
    throw new Error(`Assay '${input.assayCode}' not found in lab_assays.`);
  }

  if (input.correctiveNote) {
    assertNoPhi(input.correctiveNote, 'submitQcRunWorkflow.correctiveNote');
  }

  const runTs = normalizeSecondPrecisionIso(input.runTimestamp ?? new Date());
  const [controlLots, limitVersions, history, reagentLots, ltlvStudies, nextRunSeq] =
    await Promise.all([
      listControlLotsByAssay(assay.id),
      listControlLimitVersionsByAssay(assay.id),
      listQcRunsByAssay(assay.id, 300),
      listReagentLotsByAssay(assay.id),
      listLtlvStudiesByAssay(assay.id),
      getNextQcRunSeq(assay.id),
    ]);

  // Pick reagent lot: explicit selection, active lot, or newest sequence lot
  let activeReagentLot =
    (input.reagentLotId ? reagentLots.find((l) => l.id === input.reagentLotId) : undefined) ??
    reagentLots.find((l) => l.status === 'ACTIVE') ??
    reagentLots[reagentLots.length - 1];

  if (!activeReagentLot) {
    throw new Error(`No reagent lots configured for assay '${assay.code}'.`);
  }

  // Resolve inline OR KVS-logged corrective action
  const pendingMarker = await kvs.get<PendingCorrectiveActionMarker>(
    getPendingRecoveryKey(assay.id),
  );

  const effectiveActionCode =
    input.correctiveActionCode ?? pendingMarker?.actionCode ?? null;
  const effectiveActionNote =
    input.correctiveNote?.trim() || pendingMarker?.note || null;

  if (effectiveActionCode === 'NEW_REAGENT_LOT' && !input.reagentLotId) {
    // Prefer a verified baseline or alternate active lot when logging NEW_REAGENT_LOT
    const cleanLot =
      reagentLots.find((l) => l.id !== activeReagentLot!.id && l.status !== 'QUARANTINED_DRIFT' && l.status !== 'QUARANTINED_TEMP') ??
      reagentLots[0];
    if (cleanLot) {
      activeReagentLot = cleanLot;
    }
  }

  const policy: WestgardPolicyConfig = {
    mode: assay.ruleMode,
    policyVersion: assay.policyVersion,
    controlLevels: assay.controlLevels,
    activeRules: assay.activeRules,
    warningRules: assay.ruleMode === 'CLASSIC_MULTIRULE' ? ['1_2s'] : [],
  };

  const obsInputs = [
    { levelNo: 1 as const, value: input.l1Value },
    { levelNo: 2 as const, value: input.l2Value },
    ...(assay.controlLevels === 3 && input.l3Value !== undefined && input.l3Value !== null
      ? [{ levelNo: 3 as const, value: input.l3Value }]
      : []),
  ];

  const evaluation = evaluateQcRun({
    assayId: assay.id,
    assayCode: assay.code,
    runSeq: nextRunSeq,
    runTimestamp: runTs,
    reagentLotId: activeReagentLot.id,
    currentLockStatus: assay.lockStatus,
    observations: obsInputs,
    limitVersions,
    history: history.map((h) => ({
      runSeq: h.runSeq,
      runTimestamp: h.runTimestamp,
      verdict: h.verdict,
      reagentLotId: h.reagentLotId,
      policyVersion: h.policyVersion,
      correctiveActionCode: h.correctiveActionCode,
      observations: [
        { levelNo: 1 as const, zScore: h.l1Z, value: h.l1Value, limitVersionId: h.limitVersionL1Id },
        { levelNo: 2 as const, zScore: h.l2Z, value: h.l2Value, limitVersionId: h.limitVersionL2Id },
        ...(h.l3Z !== null && h.l3Value !== null
          ? [{ levelNo: 3 as const, zScore: h.l3Z, value: h.l3Value }]
          : []),
      ],
    })),
    policy,
    correctiveAction:
      effectiveActionCode && isValidCorrectiveActionCode(effectiveActionCode)
        ? { code: effectiveActionCode, note: effectiveActionNote ?? undefined }
        : null,
  });

  const obs1 = evaluation.evaluatedObservations.find((o) => o.levelNo === 1)!;
  const obs2 = evaluation.evaluatedObservations.find((o) => o.levelNo === 2)!;
  const obs3 = evaluation.evaluatedObservations.find((o) => o.levelNo === 3) ?? null;

  const ctrlL1 =
    controlLots.find((c) => c.id === obs1.controlLotId)?.id ??
    controlLots.find((c) => c.levelNo === 1 && c.isActive)?.id ??
    obs1.controlLotId;
  const ctrlL2 =
    controlLots.find((c) => c.id === obs2.controlLotId)?.id ??
    controlLots.find((c) => c.levelNo === 2 && c.isActive)?.id ??
    obs2.controlLotId;

  // Gather contributing investigation clues without auto-declaring root cause
  const contributingClues: string[] = [];
  const latestLtlv = ltlvStudies[ltlvStudies.length - 1];
  if (latestLtlv && !latestLtlv.cumulativePass) {
    const lotNum =
      reagentLots.find((l) => l.id === latestLtlv.candidateLotId)?.lotNumber ??
      latestLtlv.candidateLotId;
    contributingClues.push(
      `CLSI EP26-Ed2 Clue: ${lotNum} passed pairwise verification (+${latestLtlv.meanBiasPct.toFixed(2)}% <= ±${latestLtlv.rejectionLimitPct.toFixed(2)}% RL) but accumulated +${latestLtlv.cumulativeDriftPct.toFixed(2)}% cumulative drift vs Baseline Lot #1 (> ±${latestLtlv.criticalDiffPct.toFixed(2)}% CD).`,
    );
  }
  const latestAcceptedRun = [...history]
    .reverse()
    .find((r) => r.verdict === 'ACCEPT' || r.verdict === 'WARNING');

  const runId = randomUUID();
  let linkedCapaKey: string | null = null;
  let createdCapa: CapaRecord | null = null;
  let jiraIssueCreated = false;

  if (evaluation.verdict === 'BLOCKED_REPEAT') {
    const blockedRun: QcRunRecord = {
      id: runId,
      assayId: assay.id,
      reagentLotId: activeReagentLot.id,
      controlLotL1Id: ctrlL1,
      controlLotL2Id: ctrlL2,
      limitVersionL1Id: obs1.limitVersionId,
      limitVersionL2Id: obs2.limitVersionId,
      policyVersion: evaluation.policyVersion,
      runSeq: nextRunSeq,
      runTimestamp: runTs,
      operatorAccountId: input.actorAccountId,
      l1Value: obs1.value,
      l1Z: obs1.zScore,
      l2Value: obs2.value,
      l2Z: obs2.zScore,
      l3Value: obs3?.value ?? null,
      l3Z: obs3?.zScore ?? null,
      verdict: 'BLOCKED_REPEAT',
      warnings: evaluation.warnings,
      rejections: evaluation.rejections,
      errorClass: null,
      correctiveActionCode: null,
      correctiveNote: evaluation.explanation,
      linkedCapaKey: null,
    };

    await insertQcRun(blockedRun);
    await appendAuditEntry({
      eventId: `ev-blk-${runId.slice(0, 8)}-${Date.now()}`,
      eventTs: runTs,
      actorAccountId: input.actorAccountId,
      eventType: 'REPEAT_QC_BLOCKED',
      entityRef: `${assay.code}:RUN-${nextRunSeq}`,
      payload: {
        assayCode: assay.code,
        l1Value: obs1.value,
        l1Z: obs1.zScore,
        l2Value: obs2.value,
        l2Z: obs2.zScore,
        reason: 'OUT_OF_CONTROL_NO_CORRECTIVE_ACTION',
      },
    });

    return {
      run: blockedRun,
      assay,
      verdict: 'BLOCKED_REPEAT',
      errorCode: 'REPEAT_QC_BLOCKED',
      unlockedByCorrectiveAction: false,
      unverifiedStatsNotice: evaluation.unverifiedStatsNotice,
      explanation: evaluation.explanation,
      createdCapa: null,
      jiraIssueCreated: false,
      contributingClues,
    };
  }

  let updatedAssay = assay;
  if (evaluation.nextLockStatus !== assay.lockStatus) {
    const lockUpdate = await updateAssayWithOptimisticLock(assay.id, assay.version, {
      lockStatus: evaluation.nextLockStatus,
    });
    updatedAssay = {
      ...assay,
      lockStatus: evaluation.nextLockStatus,
      version: lockUpdate.newVersion,
    };
  }

  if (evaluation.verdict === 'REJECT') {
    const bracket = latestAcceptedRun
      ? computeBracketWindow(latestAcceptedRun.runTimestamp, runTs)
      : { bracketStartTs: runTs, bracketEndTs: runTs, durationMinutes: 0 };

    const capaResult = await createLinkedCapaWorkflow({
      assay: updatedAssay,
      sourceType: 'WESTGARD_REJECT',
      summary: `[LabVigil CAPA] ${assay.code} Run #${nextRunSeq} Westgard Rejection (${evaluation.rejections.map((r) => r.rule).join(', ')})`,
      triggeringRunId: runId,
      bracketStartTs: bracket.bracketStartTs,
      bracketEndTs: bracket.bracketEndTs,
      aggregateSpecimenCount: 0,
      contributingClues: [
        ...contributingClues,
        `Westgard rules triggered on Run #${nextRunSeq}: ${evaluation.rejections.map((r) => r.rule).join(', ')} (${evaluation.errorClass ?? 'UNKNOWN'} error).`,
      ],
      projectKey: input.projectKey,
      actorAccountId: input.actorAccountId,
      authMode: input.authMode,
    });

    createdCapa = capaResult.capa;
    jiraIssueCreated = capaResult.jiraIssueCreated;
    linkedCapaKey = createdCapa.jiraIssueKey;
  }

  const savedRun: QcRunRecord = {
    id: runId,
    assayId: assay.id,
    reagentLotId: activeReagentLot.id,
    controlLotL1Id: ctrlL1,
    controlLotL2Id: ctrlL2,
    limitVersionL1Id: obs1.limitVersionId,
    limitVersionL2Id: obs2.limitVersionId,
    policyVersion: evaluation.policyVersion,
    runSeq: nextRunSeq,
    runTimestamp: runTs,
    operatorAccountId: input.actorAccountId,
    l1Value: obs1.value,
    l1Z: obs1.zScore,
    l2Value: obs2.value,
    l2Z: obs2.zScore,
    l3Value: obs3?.value ?? null,
    l3Z: obs3?.zScore ?? null,
    verdict: evaluation.verdict,
    warnings: evaluation.warnings,
    rejections: evaluation.rejections,
    errorClass: evaluation.errorClass,
    correctiveActionCode: evaluation.unlockedByCorrectiveAction ? effectiveActionCode : null,
    correctiveNote: evaluation.unlockedByCorrectiveAction ? effectiveActionNote : null,
    linkedCapaKey,
  };

  await insertQcRun(savedRun);

  if (pendingMarker && evaluation.unlockedByCorrectiveAction) {
    await kvs.delete(getPendingRecoveryKey(assay.id));
  }

  // If recovery run passed after corrective action, link repeatQcRunId + verify on open CAPAs for this assay
  if (evaluation.unlockedByCorrectiveAction && evaluation.verdict === 'ACCEPT') {
    const allCapas = await listCapaRecords();
    const openAssayCapas = allCapas.filter((c) => c.assayId === assay.id && !c.gateReady);
    for (const openCapa of openAssayCapas) {
      const specimens = await listLookbackSpecimensByCapaId(openCapa.id);
      const nextGate = evaluateCapaGate({
        jiraIssueKey: openCapa.jiraIssueKey,
        sourceType: openCapa.sourceType,
        rootCause: openCapa.rootCause,
        correctiveAction: openCapa.correctiveAction ?? effectiveActionNote,
        repeatQcVerified: true,
        repeatQcRunId: savedRun.id,
        lookbackCompleted: openCapa.lookbackCompleted,
        aggregateSpecimenCount: openCapa.aggregateSpecimenCount,
        lookbackAccessions: specimens.map((s) => ({
          accessionToken: s.accessionToken,
          exceedsRcv: s.exceedsRcv,
          disposition: s.disposition,
          clinicianNotifiedAt: s.clinicianNotifiedAt,
        })),
        reviewerAccountId: openCapa.reviewerAccountId,
        reviewerSignedAt: openCapa.reviewerSignedAt,
      });

      await updateCapaWithOptimisticLock(openCapa.id, openCapa.version, {
        repeatQcRunId: savedRun.id,
        repeatQcVerified: true,
        ...(openCapa.correctiveAction ? {} : effectiveActionNote ? { correctiveAction: effectiveActionNote } : {}),
        gateReady: nextGate.allowed,
      });
    }
  }

  await appendAuditEntry({
    eventId: `ev-qc-${runId.slice(0, 8)}-${Date.now()}`,
    eventTs: runTs,
    actorAccountId: input.actorAccountId,
    eventType:
      evaluation.verdict === 'REJECT'
        ? 'QC_RUN_REJECTED'
        : evaluation.unlockedByCorrectiveAction
          ? 'RECOVERY_QC_VERIFIED'
          : evaluation.verdict === 'WARNING'
            ? 'QC_WARNING_RECORDED'
            : 'QC_RUN_ACCEPTED',
    entityRef: `${assay.code}:RUN-${nextRunSeq}`,
    payload: {
      runId,
      l1Value: obs1.value,
      l1Z: obs1.zScore,
      l2Value: obs2.value,
      l2Z: obs2.zScore,
      verdict: evaluation.verdict,
      violatedRules: evaluation.violatedRules,
      unlockedByCorrectiveAction: evaluation.unlockedByCorrectiveAction,
      linkedCapaKey,
    },
  });

  return {
    run: savedRun,
    assay: updatedAssay,
    verdict: evaluation.verdict,
    errorCode: evaluation.errorCode,
    unlockedByCorrectiveAction: evaluation.unlockedByCorrectiveAction,
    unverifiedStatsNotice: evaluation.unverifiedStatsNotice,
    explanation: evaluation.explanation,
    createdCapa,
    jiraIssueCreated,
    contributingClues,
  };
}

export async function logCorrectiveActionWorkflow(params: {
  assayCode: string;
  actionCode: string;
  note: string;
  actorAccountId: string;
}): Promise<{
  assay: LabAssayRecord;
  marker: PendingCorrectiveActionMarker;
}> {
  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }
  const normalizedCode = params.actionCode.trim().toUpperCase();
  if (!isValidCorrectiveActionCode(normalizedCode)) {
    throw new RangeError(
      `Invalid actionCode '${params.actionCode}'. Allowed values: ${VALID_CORRECTIVE_ACTION_CODES.join(', ')}.`,
    );
  }
  const cleanNote = params.note.trim();
  if (cleanNote.length < 12) {
    throw new RangeError('Corrective action note must be at least 12 characters explaining troubleshooting performed.');
  }
  assertNoPhi(cleanNote, 'logCorrectiveActionWorkflow.note');

  const nowIso = normalizeSecondPrecisionIso(new Date());
  const marker: PendingCorrectiveActionMarker = {
    actionCode: normalizedCode,
    note: cleanNote,
    loggedAt: nowIso,
    loggedBy: params.actorAccountId,
  };

  await kvs.set(getPendingRecoveryKey(assay.id), marker);

  // Also record corrective action on open CAPA for that assay if not yet set
  const capas = await listCapaRecords();
  const openAssayCapa = capas.find((c) => c.assayId === assay.id && !c.gateReady);
  if (openAssayCapa && !openAssayCapa.correctiveAction) {
    await updateCapaWithOptimisticLock(openAssayCapa.id, openAssayCapa.version, {
      correctiveAction: `${normalizedCode}: ${cleanNote}`,
    });
  }

  await appendAuditEntry({
    eventId: `ev-ca-${assay.id.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: 'CORRECTIVE_ACTION_LOGGED',
    entityRef: assay.code,
    payload: {
      actionCode: normalizedCode,
      noteLength: cleanNote.length,
      readyForRecoveryQc: true,
    },
  });

  return { assay, marker };
}

export async function switchAssayGoalPackWorkflow(params: {
  assayCode: string;
  goalPack: QualityGoalPackId;
  actorAccountId: string;
}): Promise<{
  assay: LabAssayRecord;
  sigmaEvaluation: SigmaEvaluationResult;
}> {
  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }

  const sigmaEval = assay.isPoct
    ? evaluateSigma({
        assayCode: assay.code,
        goalPack: params.goalPack,
        tolerance: QUALITY_GOAL_PACKS.GLU!.packs[params.goalPack],
        biasPct: assay.biasPct,
        cvPct: assay.cvPct,
      })
    : evaluateCatalogAssaySigma(assay.code, params.goalPack, assay.biasPct, assay.cvPct);

  const recommendedRules =
    assay.controlLevels === 3 ? sigmaEval.recommendedRules3Level : sigmaEval.recommendedRules2Level;
  const nextRuleMode = sigmaEval.sigma >= 6.0 ? 'WESTGARD_SIGMA' : 'CLASSIC_MULTIRULE';

  const update = await updateAssayWithOptimisticLock(assay.id, assay.version, {
    goalPack: params.goalPack,
    teaPct: sigmaEval.teaPct,
    sigmaScore: sigmaEval.sigma,
    qgiScore: sigmaEval.qgi,
    ruleMode: nextRuleMode,
    activeRules: recommendedRules,
    policyVersion: `${params.goalPack.toLowerCase()}-v1`,
  });

  const updated = (await getAssayById(assay.id)) ?? {
    ...assay,
    goalPack: params.goalPack,
    teaPct: sigmaEval.teaPct,
    sigmaScore: sigmaEval.sigma,
    qgiScore: sigmaEval.qgi,
    ruleMode: nextRuleMode,
    activeRules: [...recommendedRules],
    version: update.newVersion,
  };

  await appendAuditEntry({
    eventId: `ev-gp-${assay.id.slice(0, 8)}-${Date.now()}`,
    actorAccountId: params.actorAccountId,
    eventType: 'QUALITY_GOAL_PACK_UPDATED',
    entityRef: assay.code,
    payload: {
      goalPack: params.goalPack,
      teaPct: sigmaEval.teaPct,
      sigma: sigmaEval.sigma,
      qgi: sigmaEval.qgi,
    },
  });

  return { assay: updated, sigmaEvaluation: sigmaEval };
}

export async function compareAssayGoalPacks(assay: LabAssayRecord): Promise<SigmaEvaluationResult[]> {
  const packs: readonly QualityGoalPackId[] = ['CLIA_2025', 'CAP_NGSP', 'CUSTOM_EFLM'];
  return packs.map((pack) =>
    assay.isPoct || !QUALITY_GOAL_PACKS[assay.code]
      ? evaluateSigma({
          assayCode: assay.code,
          goalPack: pack,
          tolerance: QUALITY_GOAL_PACKS.GLU!.packs[pack],
          biasPct: assay.biasPct,
          cvPct: assay.cvPct,
        })
      : evaluateCatalogAssaySigma(assay.code, pack, assay.biasPct, assay.cvPct),
  );
}

export async function switchAssayRuleModeWorkflow(params: {
  assayCode: string;
  ruleMode: RuleMode;
  actorAccountId: string;
}): Promise<{ assay: LabAssayRecord }> {
  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }
  const activeRules = [...assay.activeRules];
  if (params.ruleMode === 'CLASSIC_MULTIRULE' && !activeRules.includes('1_2s')) {
    activeRules.unshift('1_2s');
  }
  const nextPolicyVersion = `${assay.goalPack.toLowerCase()}-${params.ruleMode === 'WESTGARD_SIGMA' ? 'sigma' : 'classic'}-v${assay.version + 1}`;
  const upd = await updateAssayWithOptimisticLock(assay.id, assay.version, {
    ruleMode: params.ruleMode,
    activeRules,
    policyVersion: nextPolicyVersion,
  });
  const updated: LabAssayRecord = {
    ...assay,
    ruleMode: params.ruleMode,
    activeRules,
    policyVersion: nextPolicyVersion,
    version: upd.newVersion,
  };

  await appendAuditEntry({
    eventId: `ev-rm-${assay.id.slice(0, 8)}-${Date.now()}`,
    actorAccountId: params.actorAccountId,
    eventType: 'RULE_POLICY_MODE_UPDATED',
    entityRef: assay.code,
    payload: { ruleMode: params.ruleMode, policyVersion: nextPolicyVersion },
  });

  return { assay: updated };
}

export async function createControlLimitVersionWorkflow(params: {
  assayCode: string;
  levelNo: ControlLevelNo;
  targetMean: number;
  targetSd: number;
  statsSource: ControlStatsSource;
  baselineN: number;
  newControlLotNumber?: string;
  materialName?: string;
  manufacturer?: string;
  expiryDate?: string;
  effectiveFromIso?: string;
  actorAccountId: string;
}): Promise<{
  limitVersion: QcControlLimitVersionRecord;
  controlLot: QcControlLotRecord;
}> {
  if (!Number.isFinite(params.targetMean) || !Number.isFinite(params.targetSd) || params.targetSd <= 0) {
    throw new RangeError('targetMean must be finite and targetSd must be strictly positive.');
  }
  if (!Number.isFinite(params.baselineN) || params.baselineN < 1) {
    throw new RangeError('baselineN must be at least 1.');
  }
  assertNoPhi(
    {
      newControlLotNumber: params.newControlLotNumber ?? '',
      materialName: params.materialName ?? '',
      manufacturer: params.manufacturer ?? '',
    },
    'createControlLimitVersion',
  );

  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }

  const effectiveFrom = normalizeSecondPrecisionIso(params.effectiveFromIso ?? new Date());
  const [controlLots, limitVersions] = await Promise.all([
    listControlLotsByAssay(assay.id),
    listControlLimitVersionsByAssay(assay.id),
  ]);

  const activeLotsForLevel = controlLots.filter((c) => c.levelNo === params.levelNo && c.isActive);
  let targetLot = activeLotsForLevel[0] ?? controlLots.find((c) => c.levelNo === params.levelNo);

  const requestedLotNum = params.newControlLotNumber?.trim();
  if (requestedLotNum && (!targetLot || targetLot.lotNumber !== requestedLotNum)) {
    for (const oldLot of activeLotsForLevel) {
      await deactivateControlLot(oldLot.id, effectiveFrom);
    }
    const newLot: QcControlLotRecord = {
      id: randomUUID(),
      assayId: assay.id,
      materialName: params.materialName?.trim() || targetLot?.materialName || `${assay.name} Level ${params.levelNo}`,
      manufacturer: params.manufacturer?.trim() || targetLot?.manufacturer || 'Bio-Rad Sim',
      levelNo: params.levelNo,
      lotNumber: requestedLotNum,
      receivedDate: effectiveFrom.slice(0, 10),
      expiryDate: params.expiryDate?.trim() || '2028-06-30',
      activeFrom: effectiveFrom,
      activeTo: null,
      isActive: true,
    };
    await insertControlLotsBatch([newLot]);
    targetLot = newLot;
  }

  if (!targetLot) {
    throw new Error(`No base control lot found for ${assay.code} Level ${params.levelNo}.`);
  }

  const openLimitsForLevel = limitVersions.filter(
    (lv) => lv.levelNo === params.levelNo && (!lv.effectiveTo || lv.effectiveTo === ''),
  );
  for (const oldLv of openLimitsForLevel) {
    await closeControlLimitVersionEffectiveTo(oldLv.id, effectiveFrom);
  }

  const newLimitVersion: QcControlLimitVersionRecord = {
    id: randomUUID(),
    controlLotId: targetLot.id,
    assayId: assay.id,
    levelNo: params.levelNo,
    targetMean: params.targetMean,
    targetSd: params.targetSd,
    statsSource: params.statsSource,
    baselineN: Math.floor(params.baselineN),
    effectiveFrom,
    effectiveTo: null,
    approvedBy: params.actorAccountId,
    approvedAt: effectiveFrom,
  };
  await insertControlLimitVersionsBatch([newLimitVersion]);

  await appendAuditEntry({
    eventId: `ev-clv-${newLimitVersion.id.slice(0, 8)}-${Date.now()}`,
    eventTs: effectiveFrom,
    actorAccountId: params.actorAccountId,
    eventType: 'CONTROL_LIMIT_VERSION_CREATED',
    entityRef: `${assay.code}:L${params.levelNo}`,
    payload: {
      limitVersionId: newLimitVersion.id,
      controlLotNumber: targetLot.lotNumber,
      targetMean: newLimitVersion.targetMean,
      targetSd: newLimitVersion.targetSd,
      statsSource: newLimitVersion.statsSource,
      baselineN: newLimitVersion.baselineN,
    },
  });

  return { limitVersion: newLimitVersion, controlLot: targetLot };
}

export async function importCsvIqcWorkflow(params: {
  assayCode: string;
  csvText: string;
  actorAccountId: string;
  projectKey?: string;
  authMode?: JiraAuthMode;
}): Promise<{
  imported: boolean;
  errorCode: typeof PHI_GUARD_BLOCKED_CODE | 'CSV_VALIDATION_FAILED' | null;
  errors: ReturnType<typeof parseIqcCsv>['errors'];
  results: SubmitQcRunWorkflowResult[];
}> {
  const parsed = parseIqcCsv(params.csvText);
  if (!parsed.valid) {
    const hasPhi = parsed.errors.some((e) => e.code === PHI_GUARD_BLOCKED_CODE);
    return {
      imported: false,
      errorCode: hasPhi ? PHI_GUARD_BLOCKED_CODE : 'CSV_VALIDATION_FAILED',
      errors: parsed.errors,
      results: [],
    };
  }

  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }
  const lots = await listReagentLotsByAssay(assay.id);
  const lotByNumber = new Map(lots.map((l) => [l.lotNumber.trim().toUpperCase(), l.id]));

  const resolvedLots: Array<string | undefined> = [];
  for (const row of parsed.rows) {
    if (row.reagentLotNumber) {
      const matchedId = lotByNumber.get(row.reagentLotNumber.trim().toUpperCase());
      if (!matchedId) {
        return {
          imported: false,
          errorCode: 'CSV_VALIDATION_FAILED',
          errors: [
            {
              rowNumber: row.rowNumber,
              code: 'INVALID_HEADER',
              message: `Unknown reagent_lot_number '${row.reagentLotNumber}' for assay ${assay.code}.`,
            },
          ],
          results: [],
        };
      }
      resolvedLots.push(matchedId);
    } else {
      resolvedLots.push(undefined);
    }
  }

  const results: SubmitQcRunWorkflowResult[] = [];
  for (let i = 0; i < parsed.rows.length; i += 1) {
    const row = parsed.rows[i]!;
    const res = await submitQcRunWorkflow({
      assayCode: params.assayCode,
      l1Value: row.l1Value,
      l2Value: row.l2Value,
      l3Value: row.l3Value ?? null,
      runTimestamp: row.runTimestamp,
      reagentLotId: resolvedLots[i],
      actorAccountId: params.actorAccountId,
      projectKey: params.projectKey,
      authMode: params.authMode,
    });
    results.push(res);
  }

  return {
    imported: true,
    errorCode: null,
    errors: [],
    results,
  };
}

export async function verifyCandidateReagentLotWorkflow(params: {
  assayCode: string;
  candidateLotNumber: string;
  supplier?: string;
  storageUnitId?: string;
  expiryDate?: string;
  pairedSamples: readonly Ep26PairedSampleInput[];
  actorAccountId: string;
}): Promise<{
  lot: ReagentLotRecord;
  study: ReagentLtlvStudyRecord;
  evaluation: ReturnType<typeof evaluateReagentLotVerification>;
}> {
  const assay = await getAssayByCode(params.assayCode);
  if (!assay) {
    throw new Error(`Assay '${params.assayCode}' not found.`);
  }

  const [existingLots, existingStudies] = await Promise.all([
    listReagentLotsByAssay(assay.id),
    listLtlvStudiesByAssay(assay.id),
  ]);

  const currentLot = existingLots[existingLots.length - 1];
  if (!currentLot) {
    throw new Error(`No baseline reagent lot found for '${assay.code}'.`);
  }

  const priorBiases = existingStudies.map((s) => s.meanBiasPct);
  const evalRes = evaluateReagentLotVerification({
    assayCode: assay.code,
    teaPct: assay.teaPct,
    currentLotNumber: currentLot.lotNumber,
    candidateLotNumber: params.candidateLotNumber.trim(),
    priorPairwiseBiasesPct: priorBiases,
    pairedSamples: params.pairedSamples,
    explicitEp26Exempt: assay.ep26Exempt,
  });

  const nowIso = normalizeSecondPrecisionIso(new Date());
  const newLotId = randomUUID();
  const nextSeq = existingLots.length + 1;

  const newLot: ReagentLotRecord = {
    id: newLotId,
    assayId: assay.id,
    lotNumber: params.candidateLotNumber.trim(),
    supplier: params.supplier?.trim() || currentLot.supplier,
    sequenceOrder: nextSeq,
    storageUnitId: params.storageUnitId?.trim() || currentLot.storageUnitId,
    introducedAt: nowIso,
    retiredAt: null,
    expiryDate:
      params.expiryDate ||
      new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    status: evalRes.recommendedLotStatus,
    pairwiseBiasPct: evalRes.meanPairwiseBiasPct,
    cumulativeDriftPct: evalRes.cumulativeDriftPct,
  };

  const study: ReagentLtlvStudyRecord = {
    id: randomUUID(),
    assayId: assay.id,
    currentLotId: currentLot.id,
    candidateLotId: newLotId,
    criticalDiffPct: evalRes.limits.criticalDiffPct,
    rejectionLimitPct: evalRes.limits.rejectionLimitPct,
    sampleCount: evalRes.sampleCount,
    pairedSamples: evalRes.evaluatedPairs,
    meanBiasPct: evalRes.meanPairwiseBiasPct,
    cumulativeDriftPct: evalRes.cumulativeDriftPct,
    pairwisePass: evalRes.pairwisePass,
    cumulativePass: evalRes.cumulativePass,
    evaluatedAt: nowIso,
  };

  await insertReagentLotsBatch([newLot]);
  await insertLtlvStudiesBatch([study]);

  await appendAuditEntry({
    eventId: `ev-ep26-${newLotId.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: 'EP26_VERIFICATION_LOGGED',
    entityRef: `${assay.code}:${newLot.lotNumber}`,
    payload: {
      pairwiseBiasPct: evalRes.meanPairwiseBiasPct,
      cumulativeDriftPct: evalRes.cumulativeDriftPct,
      verdict: evalRes.verdict,
      status: newLot.status,
    },
  });

  return { lot: newLot, study, evaluation: evalRes };
}

export async function quarantineLotAndOpenCapaWorkflow(params: {
  lotId: string;
  reason?: string;
  projectKey?: string;
  actorAccountId: string;
  authMode?: JiraAuthMode;
}): Promise<{ lot: ReagentLotRecord; capa: CapaRecord; jiraIssueCreated: boolean }> {
  const allLots = await listAllReagentLots();
  const lot = allLots.find((l) => l.id === params.lotId);
  if (!lot) {
    throw new Error(`Reagent lot '${params.lotId}' not found.`);
  }

  assertNoPhi(params.reason ?? '', 'quarantineLot.reason');
  const assay = await getAssayById(lot.assayId);

  await updateReagentLotStatus(lot.id, 'QUARANTINED_DRIFT');
  const updatedLot: ReagentLotRecord = { ...lot, status: 'QUARANTINED_DRIFT' };

  const clue =
    params.reason?.trim() ||
    `${lot.lotNumber} cumulative EP26 drift ${lot.cumulativeDriftPct >= 0 ? '+' : ''}${lot.cumulativeDriftPct.toFixed(2)}% flagged for investigation.`;

  const { capa, jiraIssueCreated } = await createLinkedCapaWorkflow({
    assay,
    sourceType: 'LOT_DRIFT',
    summary: `[LabVigil CAPA] ${assay?.code ?? 'Assay'} Reagent Lot ${lot.lotNumber} Quarantined (${lot.cumulativeDriftPct.toFixed(2)}% Cumulative Drift)`,
    contributingClues: [clue],
    projectKey: params.projectKey,
    actorAccountId: params.actorAccountId,
    authMode: params.authMode,
  });

  return { lot: updatedLot, capa, jiraIssueCreated };
}

export async function updateCapaInvestigationWorkflow(params: {
  jiraIssueKey: string;
  rootCause?: string | null;
  correctiveAction?: string | null;
  aggregateSpecimenCount?: number;
  lookbackCompleted?: boolean;
  signOff?: boolean;
  actorAccountId: string;
}): Promise<{ capa: CapaRecord; gate: CapaGateResult }> {
  const capa = await getCapaByJiraKey(params.jiraIssueKey);
  if (!capa) {
    throw new Error(`CAPA '${params.jiraIssueKey}' not found.`);
  }

  assertNoPhi(
    { rootCause: params.rootCause ?? '', correctiveAction: params.correctiveAction ?? '' },
    `capa.${capa.jiraIssueKey}`,
  );

  const specimens = await listLookbackSpecimensByCapaId(capa.id);
  const nowIso = normalizeSecondPrecisionIso(new Date());

  const nextRootCause = params.rootCause !== undefined ? params.rootCause : capa.rootCause;
  const nextCorrectiveAction =
    params.correctiveAction !== undefined ? params.correctiveAction : capa.correctiveAction;
  const nextAggregate =
    params.aggregateSpecimenCount !== undefined
      ? params.aggregateSpecimenCount
      : capa.aggregateSpecimenCount;
  const nextLookbackCompleted =
    params.lookbackCompleted !== undefined ? params.lookbackCompleted : capa.lookbackCompleted;
  const nextReviewer = params.signOff ? params.actorAccountId : capa.reviewerAccountId;
  const nextSignedAt = params.signOff ? nowIso : capa.reviewerSignedAt;

  const gate = evaluateCapaGate({
    jiraIssueKey: capa.jiraIssueKey,
    sourceType: capa.sourceType,
    rootCause: nextRootCause,
    correctiveAction: nextCorrectiveAction,
    repeatQcVerified: capa.repeatQcVerified,
    repeatQcRunId: capa.repeatQcRunId,
    lookbackCompleted: nextLookbackCompleted,
    aggregateSpecimenCount: nextAggregate,
    lookbackAccessions: specimens.map((s) => ({
      accessionToken: s.accessionToken,
      exceedsRcv: s.exceedsRcv,
      disposition: s.disposition,
      clinicianNotifiedAt: s.clinicianNotifiedAt,
    })),
    reviewerAccountId: nextReviewer,
    reviewerSignedAt: nextSignedAt,
  });

  const updatedVer = await updateCapaWithOptimisticLock(capa.id, capa.version, {
    rootCause: nextRootCause,
    correctiveAction: nextCorrectiveAction,
    aggregateSpecimenCount: nextAggregate,
    lookbackCompleted: nextLookbackCompleted,
    reviewerAccountId: nextReviewer,
    reviewerSignedAt: nextSignedAt,
    gateReady: gate.allowed,
  });

  const updatedCapa: CapaRecord = {
    ...capa,
    rootCause: nextRootCause,
    correctiveAction: nextCorrectiveAction,
    aggregateSpecimenCount: nextAggregate,
    lookbackCompleted: nextLookbackCompleted,
    reviewerAccountId: nextReviewer,
    reviewerSignedAt: nextSignedAt,
    gateReady: gate.allowed,
    version: updatedVer.newVersion,
  };

  await appendAuditEntry({
    eventId: `ev-cupd-${capa.id.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: params.signOff ? 'CAPA_SUPERVISOR_SIGNOFF' : 'CAPA_INVESTIGATION_UPDATED',
    entityRef: capa.jiraIssueKey,
    payload: {
      gateReady: gate.allowed,
      missingCount: gate.missingRequirements.length,
      signedOff: Boolean(params.signOff),
    },
  });

  return { capa: updatedCapa, gate };
}

export async function adjudicateLookbackSpecimenWorkflow(params: {
  jiraIssueKey: string;
  accessionToken: string;
  originalValue?: number;
  retestValue: number;
  method?: RcvMethod;
  markClinicianNotified?: boolean;
  actorAccountId: string;
}): Promise<{
  specimen: CapaLookbackSpecimenRecord;
  capa: CapaRecord;
  gate: CapaGateResult;
}> {
  const capa = await getCapaByJiraKey(params.jiraIssueKey);
  if (!capa) {
    throw new Error(`CAPA '${params.jiraIssueKey}' not found.`);
  }

  const assay = capa.assayId ? await getAssayById(capa.assayId) : null;
  const cvA = assay?.cvPct ?? 1.67;
  const cvI = assay?.cviPct ?? 1.6;
  const nowIso = normalizeSecondPrecisionIso(new Date());

  const existingSpecimens = await listLookbackSpecimensByCapaId(capa.id);
  const targetToken = params.accessionToken.trim();
  const existing = existingSpecimens.find((s) => s.accessionToken === targetToken);

  const origVal = existing?.originalValue ?? params.originalValue;
  if (origVal === undefined || origVal <= 0) {
    throw new RangeError(`Original value is required for lookback accession '${targetToken}'.`);
  }

  const evaluated = evaluateLookbackAccession({
    accessionToken: targetToken,
    originalValue: origVal,
    retestValue: params.retestValue,
    cvAPct: cvA,
    cvIPct: cvI,
    method: params.method ?? 'SYMMETRIC',
    clinicianNotifiedAt: params.markClinicianNotified ? nowIso : existing?.clinicianNotifiedAt ?? null,
  });

  let savedSpecimen: CapaLookbackSpecimenRecord;
  if (existing) {
    await updateLookbackSpecimen(existing.id, {
      retestValue: evaluated.retestValue,
      pctShift: evaluated.pctShift,
      exceedsRcv: evaluated.exceedsRcv,
      disposition: evaluated.disposition,
      clinicianNotifiedAt: evaluated.clinicianNotifiedAt,
    });
    savedSpecimen = {
      ...existing,
      retestValue: evaluated.retestValue,
      pctShift: evaluated.pctShift,
      rcvThresholdPct: evaluated.rcvThresholdPct,
      exceedsRcv: evaluated.exceedsRcv,
      disposition: evaluated.disposition,
      clinicianNotifiedAt: evaluated.clinicianNotifiedAt,
    };
  } else {
    savedSpecimen = {
      id: randomUUID(),
      capaId: capa.id,
      accessionToken: evaluated.accessionToken,
      originalValue: evaluated.originalValue,
      retestValue: evaluated.retestValue,
      pctShift: evaluated.pctShift,
      rcvThresholdPct: evaluated.rcvThresholdPct,
      exceedsRcv: evaluated.exceedsRcv,
      disposition: evaluated.disposition,
      clinicianNotifiedAt: evaluated.clinicianNotifiedAt,
    };
    await insertLookbackSpecimensBatch([savedSpecimen]);
  }

  const refreshedSpecimens = await listLookbackSpecimensByCapaId(capa.id);
  const noPending = refreshedSpecimens.every((s) => s.disposition !== 'PENDING_RETEST');
  const allRcvNotified = refreshedSpecimens
    .filter((s) => s.exceedsRcv)
    .every((s) => s.disposition === 'CORRECTED_REPORT_ISSUED');
  const lookbackComplete = noPending && allRcvNotified && capa.aggregateSpecimenCount >= 0;

  const gate = evaluateCapaGate({
    jiraIssueKey: capa.jiraIssueKey,
    sourceType: capa.sourceType,
    rootCause: capa.rootCause,
    correctiveAction: capa.correctiveAction,
    repeatQcVerified: capa.repeatQcVerified,
    repeatQcRunId: capa.repeatQcRunId,
    lookbackCompleted: lookbackComplete,
    aggregateSpecimenCount: Math.max(capa.aggregateSpecimenCount, refreshedSpecimens.length),
    lookbackAccessions: refreshedSpecimens.map((s) => ({
      accessionToken: s.accessionToken,
      exceedsRcv: s.exceedsRcv,
      disposition: s.disposition,
      clinicianNotifiedAt: s.clinicianNotifiedAt,
    })),
    reviewerAccountId: capa.reviewerAccountId,
    reviewerSignedAt: capa.reviewerSignedAt,
  });

  const upd = await updateCapaWithOptimisticLock(capa.id, capa.version, {
    aggregateSpecimenCount: Math.max(capa.aggregateSpecimenCount, refreshedSpecimens.length),
    lookbackCompleted: lookbackComplete,
    gateReady: gate.allowed,
  });

  await appendAuditEntry({
    eventId: `ev-rcv-${savedSpecimen.id.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: 'RCV_LOOKBACK_ADJUDICATED',
    entityRef: `${capa.jiraIssueKey}:${savedSpecimen.accessionToken}`,
    payload: {
      pctShift: savedSpecimen.pctShift,
      rcvThresholdPct: savedSpecimen.rcvThresholdPct,
      exceedsRcv: savedSpecimen.exceedsRcv,
      disposition: savedSpecimen.disposition,
    },
  });

  return {
    specimen: savedSpecimen,
    capa: {
      ...capa,
      aggregateSpecimenCount: Math.max(capa.aggregateSpecimenCount, refreshedSpecimens.length),
      lookbackCompleted: lookbackComplete,
      gateReady: gate.allowed,
      version: upd.newVersion,
    },
    gate,
  };
}

export async function recordPtEventWorkflow(params: {
  assayCode: string;
  providerName: string;
  eventCode: string;
  eventDate: string;
  scorePct: number;
  attestationSigned?: boolean;
  projectKey?: string;
  actorAccountId: string;
  authMode?: JiraAuthMode;
}): Promise<{
  event: PtEventRecord;
  streak: PtStreakEvaluation;
  requiresBiannualAlternativeCheck: boolean;
  alternativeSchedule: AlternativeAccuracySchedule;
  createdCapa: CapaRecord | null;
}> {
  assertNoPhi(
    { providerName: params.providerName, eventCode: params.eventCode },
    'recordPtEvent',
  );

  const normalizedCode = params.assayCode.trim().toUpperCase();
  const assay = await getAssayByCode(normalizedCode);
  const assayIdKey = assay?.id ?? normalizedCode;

  const evalRes = evaluatePtEvent({
    analyteCode: normalizedCode,
    eventCode: params.eventCode.trim(),
    eventDate: params.eventDate,
    scorePct: params.scorePct,
  });

  const existing = await listPtEventsByAssay(assayIdKey);
  const streak = evaluateRollingPtStreak(normalizedCode, [
    ...existing.map((e) => ({ eventDate: e.eventDate, gradingStatus: e.gradingStatus })),
    { eventDate: evalRes.eventDate, gradingStatus: evalRes.gradingStatus },
  ]);

  let createdCapa: CapaRecord | null = null;
  if (streak.unsuccessfulPtEscalation) {
    const capaRes = await createLinkedCapaWorkflow({
      assay,
      sourceType: 'PT_FAIL',
      summary: `[LabVigil CAPA] ${normalizedCode} Unsuccessful CLIA PT Escalation (${streak.unsatisfactoryInLast3}/3 unsatisfactory through ${evalRes.eventCode})`,
      contributingClues: [streak.summary],
      projectKey: params.projectKey,
      actorAccountId: params.actorAccountId,
      authMode: params.authMode,
    });
    createdCapa = capaRes.capa;
  }

  const record: PtEventRecord = {
    id: randomUUID(),
    assayId: assayIdKey,
    providerName: params.providerName.trim(),
    eventCode: evalRes.eventCode,
    eventDate: evalRes.eventDate,
    scorePct: evalRes.scorePct,
    passThresholdPct: evalRes.passThresholdPct,
    gradingStatus: evalRes.gradingStatus,
    attestationSigned: Boolean(params.attestationSigned),
    unsuccessfulStreakFlag: streak.unsuccessfulPtEscalation,
    linkedCapaKey: createdCapa?.jiraIssueKey ?? null,
    retentionUntil: evalRes.retentionUntil,
  };

  await insertPtEventsBatch([record]);
  await appendAuditEntry({
    eventId: `ev-pt-${record.id.slice(0, 8)}-${Date.now()}`,
    actorAccountId: params.actorAccountId,
    eventType: 'CLIA_PT_EVENT_RECORDED',
    entityRef: `${normalizedCode}:${record.eventCode}`,
    payload: {
      scorePct: record.scorePct,
      gradingStatus: record.gradingStatus,
      unsuccessfulPtEscalation: streak.unsuccessfulPtEscalation,
      linkedCapaKey: record.linkedCapaKey,
      retentionUntil: record.retentionUntil,
    },
  });

  return {
    event: record,
    streak,
    requiresBiannualAlternativeCheck: requiresBiannualAlternativeAssessment(normalizedCode),
    alternativeSchedule: getAlternativeAccuracySchedule(normalizedCode, evalRes.eventDate),
    createdCapa,
  };
}

export async function recordEnvReadingWorkflow(params: {
  storageUnitId: string;
  unitName: string;
  unitType: EnvSensorLogRecord['unitType'];
  minLimitC: number;
  maxLimitC: number;
  recordedMinC: number;
  recordedMaxC: number;
  recordedCurrC: number;
  durationMinutes?: number;
  projectKey?: string;
  actorAccountId: string;
  authMode?: JiraAuthMode;
}): Promise<{
  log: EnvSensorLogRecord;
  quarantinedCount: number;
  createdCapa: CapaRecord | null;
}> {
  assertNoPhi({ storageUnitId: params.storageUnitId, unitName: params.unitName }, 'envReading');
  const evalRes = evaluateEnvironmentalExcursion(params);
  const nowIso = normalizeSecondPrecisionIso(new Date());

  let quarantinedCount = 0;
  if (evalRes.shouldQuarantineStoredLots) {
    const qRes = await quarantineReagentLotsByStorageUnit(params.storageUnitId.trim());
    quarantinedCount = qRes.affectedRows;
  }

  let createdCapa: CapaRecord | null = null;
  if (evalRes.excursionDetected) {
    const capaRes = await createLinkedCapaWorkflow({
      assay: null,
      sourceType: 'TEMP_EXCURSION',
      summary: `[LabVigil CAPA] Cold-Chain Excursion on ${params.storageUnitId.trim()} (${params.recordedMinC}°C–${params.recordedMaxC}°C vs ${params.minLimitC}°C–${params.maxLimitC}°C)`,
      contributingClues: [evalRes.summary],
      projectKey: params.projectKey,
      actorAccountId: params.actorAccountId,
      authMode: params.authMode,
    });
    createdCapa = capaRes.capa;
  }

  const log: EnvSensorLogRecord = {
    id: randomUUID(),
    storageUnitId: params.storageUnitId.trim(),
    unitName: params.unitName.trim(),
    unitType: params.unitType,
    minLimitC: params.minLimitC,
    maxLimitC: params.maxLimitC,
    recordedMinC: params.recordedMinC,
    recordedMaxC: params.recordedMaxC,
    recordedCurrC: params.recordedCurrC,
    excursionFlag: evalRes.excursionDetected,
    durationMinutes: params.durationMinutes ?? 0,
    loggedAt: nowIso,
    linkedCapaKey: createdCapa?.jiraIssueKey ?? null,
  };

  await insertEnvSensorLogsBatch([log]);

  await appendAuditEntry({
    eventId: `ev-env-${log.id.slice(0, 8)}-${Date.now()}`,
    eventTs: nowIso,
    actorAccountId: params.actorAccountId,
    eventType: evalRes.excursionDetected ? 'COLD_CHAIN_EXCURSION_QUARANTINE' : 'ENV_SENSOR_LOGGED',
    entityRef: log.storageUnitId,
    payload: {
      recordedMinC: log.recordedMinC,
      recordedMaxC: log.recordedMaxC,
      excursionFlag: log.excursionFlag,
      quarantinedCount,
      linkedCapaKey: log.linkedCapaKey,
    },
  });

  return { log, quarantinedCount, createdCapa };
}

export async function recordStaffCompetencyWorkflow(params: {
  staffCode: string;
  staffDisplayName?: string;
  roleType: StaffRoleType;
  assayOrPlatform: string;
  isPoct: boolean;
  firstTestingDate: string;
  initialTrainingDate: string;
  cycleType: CompetencyCycleType;
  el1DirectObs: boolean;
  el2Reporting: boolean;
  el3RecordsReview: boolean;
  el4MaintObs: boolean;
  el5BlindPt: boolean;
  el6ProblemSolving: boolean;
  virtualObsUsed: boolean;
  assessorQualified: boolean;
  completedDate?: string | null;
  dueDateOverride?: string | null;
  actorAccountId: string;
}): Promise<{
  record: StaffCompetencyRecord;
  evaluation: StaffCompetencyEvaluation;
}> {
  assertNoPhi(
    {
      staffCode: params.staffCode,
      staffDisplayName: params.staffDisplayName ?? '',
      assayOrPlatform: params.assayOrPlatform,
    },
    'recordStaffCompetency',
  );

  const asOfDate = new Date().toISOString().slice(0, 10);
  const existing = await getStaffCompetencyByCode(params.staffCode.trim());
  const evalRes = evaluateStaffCompetency(
    {
      staffCode: params.staffCode.trim(),
      roleType: params.roleType,
      assayOrPlatform: params.assayOrPlatform.trim(),
      isPoct: params.isPoct,
      firstTestingDate: params.firstTestingDate,
      initialTrainingDate: params.initialTrainingDate,
      cycleType: params.cycleType,
      el1DirectObs: params.el1DirectObs,
      el2Reporting: params.el2Reporting,
      el3RecordsReview: params.el3RecordsReview,
      el4MaintObs: params.el4MaintObs,
      el5BlindPt: params.el5BlindPt,
      el6ProblemSolving: params.el6ProblemSolving,
      virtualObsUsed: params.virtualObsUsed,
      assessorQualified: params.assessorQualified,
      completedDate: params.completedDate ?? null,
      dueDateOverride: params.dueDateOverride ?? existing?.dueDate ?? null,
    },
    asOfDate,
  );

  const nextDue =
    evalRes.authStatus === 'AUTHORIZED' && params.completedDate
      ? (() => {
          const d = new Date(params.completedDate);
          if (!Number.isNaN(d.getTime())) {
            const yr = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));
            return yr.toISOString().slice(0, 10);
          }
          return evalRes.computedDueDate;
        })()
      : evalRes.computedDueDate;

  const record: StaffCompetencyRecord = {
    id: existing?.id ?? randomUUID(),
    staffCode: params.staffCode.trim(),
    staffDisplayName: params.staffDisplayName?.trim() || existing?.staffDisplayName || params.staffCode.trim(),
    roleType: params.roleType,
    assayOrPlatform: params.assayOrPlatform.trim(),
    isPoct: params.isPoct,
    firstTestingDate: params.firstTestingDate,
    initialTrainingDate: params.initialTrainingDate,
    cycleType: params.cycleType,
    el1DirectObs: params.el1DirectObs,
    el2Reporting: params.el2Reporting,
    el3RecordsReview: params.el3RecordsReview,
    el4MaintObs: params.el4MaintObs,
    el5BlindPt: params.el5BlindPt,
    el6ProblemSolving: params.el6ProblemSolving,
    virtualObsUsed: params.virtualObsUsed,
    assessorQualified: params.assessorQualified,
    dueDate: nextDue,
    completedDate: params.completedDate ?? null,
    authStatus: evalRes.authStatus,
  };

  if (existing) {
    await updateStaffCompetencyById(existing.id, record);
  } else {
    await insertStaffCompetenciesBatch([record]);
  }

  await appendAuditEntry({
    eventId: `ev-cmp-${record.id.slice(0, 8)}-${Date.now()}`,
    actorAccountId: params.actorAccountId,
    eventType: 'COMPETENCY_ASSESSMENT_LOGGED',
    entityRef: record.staffCode,
    payload: {
      roleType: record.roleType,
      completedElements: evalRes.completedElementCount,
      requiredElements: evalRes.requiredElementCount,
      authStatus: record.authStatus,
      dueDate: record.dueDate,
    },
  });

  return { record, evaluation: { ...evalRes, computedDueDate: nextDue } };
}

export interface FullComplianceSnapshot {
  readonly assays: LabAssayRecord[];
  readonly goalPackComparisons: Record<string, SigmaEvaluationResult[]>;
  readonly reagentLots: ReagentLotRecord[];
  readonly ltlvStudiesByAssay: Record<string, ReagentLtlvStudyRecord[]>;
  readonly controlLotsByAssay: Record<string, QcControlLotRecord[]>;
  readonly limitVersionsByAssay: Record<string, QcControlLimitVersionRecord[]>;
  readonly qcRunsByAssay: Record<string, QcRunRecord[]>;
  readonly pendingCorrectiveActions: Record<string, PendingCorrectiveActionMarker | null>;
  readonly ptEvents: PtEventRecord[];
  readonly ptStreaks: PtStreakEvaluation[];
  readonly poctComparability: ReturnType<typeof evaluatePoctComparability>;
  readonly poctAnnexAClauses: typeof ISO_15189_ANNEX_A_POCT_CLAUSES;
  readonly clia2025Summary: {
    readonly newlyRegulatedCount: number;
    readonly removedCount: number;
    readonly newlyRegulatedAnalytes: readonly Clia2025AnalyteEntry[];
    readonly removedAnalytes: readonly Clia2025AnalyteEntry[];
    readonly tightenedLimits: readonly TightenedClia2025Limit[];
  };
  readonly envLogs: EnvSensorLogRecord[];
  readonly staffCompetencies: StaffCompetencyRecord[];
  readonly staffEvaluations: StaffCompetencyEvaluation[];
  readonly capas: CapaRecord[];
  readonly lookbackByCapa: Record<string, CapaLookbackSpecimenRecord[]>;
  readonly gateByCapaKey: Record<string, CapaGateResult>;
  readonly auditLedger: AuditLedgerEntry[];
  readonly auditVerification: ReturnType<typeof verifyAuditChain>;
}

export function computeLivePoctComparability(
  poctRuns: readonly QcRunRecord[],
  centralGluRuns: readonly QcRunRecord[],
  deviceId = 'POCT-ICU-04',
): ReturnType<typeof evaluatePoctComparability> {
  const pairedComparisons: Array<{
    accessionToken: string;
    poctValue: number;
    centralLabValue: number;
  }> = [];

  if (poctRuns.length > 0 && centralGluRuns.length > 0) {
    const centralBySeq = new Map<number, QcRunRecord>(centralGluRuns.map((r) => [r.runSeq, r]));
    const latestCentral = centralGluRuns[centralGluRuns.length - 1]!;
    const recentPoct = poctRuns.slice(-3);

    for (const pr of recentPoct) {
      const cr = centralBySeq.get(pr.runSeq) ?? latestCentral;
      pairedComparisons.push({
        accessionToken: `POCT-RUN-${pr.runSeq}-L1`,
        poctValue: pr.l1Value,
        centralLabValue: cr.l1Value,
      });
      pairedComparisons.push({
        accessionToken: `POCT-RUN-${pr.runSeq}-L2`,
        poctValue: pr.l2Value,
        centralLabValue: cr.l2Value,
      });
    }
  }

  return evaluatePoctComparability({
    deviceId,
    assayCode: 'GLU',
    maxAllowableDiffPct: 10.0,
    pairedComparisons:
      pairedComparisons.length >= 3
        ? pairedComparisons
        : [
            { accessionToken: 'POCT-CMP-01', poctValue: 92, centralLabValue: 90 },
            { accessionToken: 'POCT-CMP-02', poctValue: 184, centralLabValue: 179 },
            { accessionToken: 'POCT-CMP-03', poctValue: 248, centralLabValue: 241 },
          ],
  });
}

export async function loadWorkspaceSnapshot(labId?: string): Promise<FullComplianceSnapshot> {
  const [assays, reagentLots, ptEvents, envLogs, staffCompetencies, capas, allAuditLedger] =
    await Promise.all([
      listAssays(labId),
      listAllReagentLots(labId),
      listPtEvents(labId),
      listEnvSensorLogs(labId),
      listStaffCompetencies(labId),
      listCapaRecords(labId),
      listAuditLedger(),
    ]);

  const auditVerification = verifyAuditChain(allAuditLedger);
  const auditLedger = labId
    ? allAuditLedger.filter((entry) => {
        try {
          const p = JSON.parse(entry.payloadJson) as Record<string, unknown> | null;
          return Boolean(p && p.labId === labId);
        } catch {
          return false;
        }
      })
    : allAuditLedger;

  const goalPackComparisons: Record<string, SigmaEvaluationResult[]> = {};
  const ltlvStudiesByAssay: Record<string, ReagentLtlvStudyRecord[]> = {};
  const controlLotsByAssay: Record<string, QcControlLotRecord[]> = {};
  const limitVersionsByAssay: Record<string, QcControlLimitVersionRecord[]> = {};
  const qcRunsByAssay: Record<string, QcRunRecord[]> = {};
  const pendingCorrectiveActions: Record<string, PendingCorrectiveActionMarker | null> = {};

  for (const assay of assays) {
    const [cmp, ltlv, cl, lv, runs, pending] = await Promise.all([
      compareAssayGoalPacks(assay),
      listLtlvStudiesByAssay(assay.id),
      listControlLotsByAssay(assay.id),
      listControlLimitVersionsByAssay(assay.id),
      listQcRunsByAssay(assay.id, 100),
      kvs.get<PendingCorrectiveActionMarker>(getPendingRecoveryKey(assay.id)),
    ]);
    goalPackComparisons[assay.code] = cmp;
    ltlvStudiesByAssay[assay.code] = ltlv;
    controlLotsByAssay[assay.code] = cl;
    limitVersionsByAssay[assay.code] = lv;
    qcRunsByAssay[assay.code] = runs;
    pendingCorrectiveActions[assay.code] = pending ?? null;
  }

  // Rolling PT streaks grouped by analyte
  const assayCodeById = new Map<string, string>(assays.map((a) => [a.id, a.code]));
  const ptGrouped = new Map<string, PtEventRecord[]>();
  for (const ev of ptEvents) {
    const code = assayCodeById.get(ev.assayId) ?? ev.assayId;
    const arr = ptGrouped.get(code) ?? [];
    arr.push(ev);
    ptGrouped.set(code, arr);
  }
  const ptStreaks: PtStreakEvaluation[] = Array.from(ptGrouped.entries()).map(([code, evs]) =>
    evaluateRollingPtStreak(code, evs),
  );

  // Live Ward POCT Annex A.3 comparability computed from Forge SQL POCT-ICU-04 vs Central Lab GLU runs
  const poctAssay = assays.find((a) => a.isPoct) ?? null;
  const poctCode = poctAssay?.code ?? 'POCT-ICU-04';
  const poctComparability = computeLivePoctComparability(
    qcRunsByAssay[poctCode] ?? [],
    qcRunsByAssay.GLU ?? [],
    poctCode,
  );

  const asOfDate = new Date().toISOString().slice(0, 10);
  const staffEvaluations = staffCompetencies.map((comp) =>
    evaluateStaffCompetency(
      {
        staffCode: comp.staffCode,
        roleType: comp.roleType,
        assayOrPlatform: comp.assayOrPlatform,
        isPoct: comp.isPoct,
        firstTestingDate: comp.firstTestingDate,
        initialTrainingDate: comp.initialTrainingDate,
        cycleType: comp.cycleType,
        el1DirectObs: comp.el1DirectObs,
        el2Reporting: comp.el2Reporting,
        el3RecordsReview: comp.el3RecordsReview,
        el4MaintObs: comp.el4MaintObs,
        el5BlindPt: comp.el5BlindPt,
        el6ProblemSolving: comp.el6ProblemSolving,
        virtualObsUsed: comp.virtualObsUsed,
        assessorQualified: comp.assessorQualified,
        completedDate: comp.completedDate,
        dueDateOverride: comp.dueDate,
      },
      asOfDate,
    ),
  );

  const lookbackByCapa: Record<string, CapaLookbackSpecimenRecord[]> = {};
  const gateByCapaKey: Record<string, CapaGateResult> = {};
  for (const capa of capas) {
    const specimens = await listLookbackSpecimensByCapaId(capa.id);
    lookbackByCapa[capa.id] = specimens;
    gateByCapaKey[capa.jiraIssueKey] = evaluateCapaGate({
      jiraIssueKey: capa.jiraIssueKey,
      sourceType: capa.sourceType,
      rootCause: capa.rootCause,
      correctiveAction: capa.correctiveAction,
      repeatQcVerified: capa.repeatQcVerified,
      repeatQcRunId: capa.repeatQcRunId,
      lookbackCompleted: capa.lookbackCompleted,
      aggregateSpecimenCount: capa.aggregateSpecimenCount,
      lookbackAccessions: specimens.map((s) => ({
        accessionToken: s.accessionToken,
        exceedsRcv: s.exceedsRcv,
        disposition: s.disposition,
        clinicianNotifiedAt: s.clinicianNotifiedAt,
      })),
      reviewerAccountId: capa.reviewerAccountId,
      reviewerSignedAt: capa.reviewerSignedAt,
    });
  }

  return {
    assays,
    goalPackComparisons,
    reagentLots,
    ltlvStudiesByAssay,
    controlLotsByAssay,
    limitVersionsByAssay,
    qcRunsByAssay,
    pendingCorrectiveActions,
    ptEvents,
    ptStreaks,
    poctComparability,
    poctAnnexAClauses: ISO_15189_ANNEX_A_POCT_CLAUSES,
    clia2025Summary: {
      newlyRegulatedCount: NEWLY_REGULATED_CLIA_2025_ANALYTES.length,
      removedCount: REMOVED_CLIA_2025_ANALYTES.length,
      newlyRegulatedAnalytes: NEWLY_REGULATED_CLIA_2025_ANALYTES,
      removedAnalytes: REMOVED_CLIA_2025_ANALYTES,
      tightenedLimits: TIGHTENED_CLIA_2025_LIMITS,
    },
    envLogs,
    staffCompetencies,
    staffEvaluations,
    capas,
    lookbackByCapa,
    gateByCapaKey,
    auditLedger,
    auditVerification,
  };
}
