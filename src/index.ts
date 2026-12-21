import { randomUUID } from 'node:crypto';
import Resolver from '@forge/resolver';
import { AsyncEvent, InvocationError, InvocationErrorCode, Queue } from '@forge/events';
import { verifyAuditChain } from './engine/auditChain';
import { evaluateCapaGate } from './engine/capaGate';
import { generateIqcCsvTemplate } from './engine/csvParser';
import { Ep26PairedSampleInput } from './engine/ep26Drift';
import { PhiGuardBlockedError } from './engine/phiGuard';
import { RcvMethod } from './engine/rcvLookback';
import {
  CompetencyCycleType,
  StaffRoleType,
} from './engine/competency';
import {
  ControlLevelNo,
  ControlStatsSource,
  CorrectiveActionCode,
  PHI_GUARD_BLOCKED_CODE,
  QualityGoalPackId,
  RuleMode,
} from './engine/types';
import {
  applySchemaMigrations,
  ensureSchemaReady,
  isSchemaReady,
  SCHEMA_VERSION,
} from './storage/migrations';
import {
  appendAuditEntry,
  getAssayById,
  getCapaByJiraKey,
  listAuditLedger,
  listCapaRecords,
  listLookbackSpecimensByCapaId,
  listLtlvStudiesByAssay,
  listQcRunsByAssay,
  listReagentLotsByAssay,
  OptimisticLockConflictError,
} from './storage/repo';
import { publishCapaEvidencePage } from './services/confluenceClient';
import { buildCapaEvidencePack } from './services/evidencePack';
import {
  adjudicateLookbackSpecimenWorkflow,
  createControlLimitVersionWorkflow,
  importCsvIqcWorkflow,
  loadWorkspaceSnapshot,
  logCorrectiveActionWorkflow,
  quarantineLotAndOpenCapaWorkflow,
  recordEnvReadingWorkflow,
  recordPtEventWorkflow,
  recordStaffCompetencyWorkflow,
  submitQcRunWorkflow,
  switchAssayGoalPackWorkflow,
  switchAssayRuleModeWorkflow,
  updateCapaInvestigationWorkflow,
  verifyCandidateReagentLotWorkflow,
} from './services/qcWorkflow';
import { handleRovoAction } from './services/rovoRouter';
import { findDefaultProjectKey } from './services/jiraClient';
import {
  createSeedDemoCapaIssue,
  getSeedStatus,
  resetDemoData,
  seedDemoData,
} from './services/seeder';
import { getSpaceTeamOwnership } from './services/twgClient';

export const ASYNC_QUEUE_KEY = 'labvigil-async-queue';

export interface LabVigilAsyncJobBody extends Record<string, unknown> {
  type: 'RUN_MIGRATIONS' | 'SEED_DEMO_DATA' | 'RESET_DEMO_DATA' | 'RUN_SCHEDULED_JOBS';
  cadence?: 'fiveMinute' | 'hour' | 'day';
  cohort?: 'COHORT_A' | 'COHORT_B';
  triggerSource?: string;
  force?: boolean;
  projectKey?: string;
  actorAccountId?: string;
  createJiraIssue?: boolean;
  preCreatedJiraIssue?: { issueKey: string; issueId: string };
}

const asyncQueue = new Queue<LabVigilAsyncJobBody>({ key: ASYNC_QUEUE_KEY });

function formatResolverError(error: unknown): {
  ok: false;
  errorCode: string;
  message: string;
} {
  if (error instanceof PhiGuardBlockedError) {
    return {
      ok: false,
      errorCode: PHI_GUARD_BLOCKED_CODE,
      message: error.message,
    };
  }
  if (error instanceof OptimisticLockConflictError) {
    return {
      ok: false,
      errorCode: error.code,
      message: error.message,
    };
  }
  return {
    ok: false,
    errorCode: 'RESOLVER_ERROR',
    message: error instanceof Error ? error.message : String(error),
  };
}

function getActorAccountId(req?: { context?: { accountId?: string } }): string {
  return typeof req?.context?.accountId === 'string' && req.context.accountId
    ? req.context.accountId
    : 'labvigil-ui-user';
}

function getContextProjectKey(req?: {
  payload?: Record<string, unknown>;
  context?: { extension?: { project?: { key?: string }; issue?: { key?: string } } };
}): string | undefined {
  const fromPayload = req?.payload?.projectKey;
  if (typeof fromPayload === 'string' && fromPayload.trim()) {
    return fromPayload.trim();
  }
  const fromProject = req?.context?.extension?.project?.key;
  if (typeof fromProject === 'string' && fromProject.trim()) {
    return fromProject.trim();
  }
  const issueKey = req?.context?.extension?.issue?.key;
  if (typeof issueKey === 'string' && issueKey.includes('-')) {
    return issueKey.split('-')[0];
  }
  return undefined;
}

/**
 * Custom UI resolver entrypoint (`ui-resolver`).
 */
const resolver = new Resolver();

const importAuthService = () => import('./services/authService');
const importDemoProvisioner = () => import('./services/demoLabProvisioner');

function formatAuthError(error: unknown): { ok: false; errorCode: string; message: string } {
  const errObj = error as { code?: string; message?: string } | null;
  if (errObj?.code === 'UNAUTHENTICATED') {
    return {
      ok: false,
      errorCode: 'UNAUTHENTICATED',
      message: errObj.message ?? 'Please sign in to access your laboratory workspace.',
    };
  }
  return formatResolverError(error);
}

const PUBLIC_UI_RESOLVERS = new Set([
  'getHealth',
  'getSeedStatus',
  'listStarterPresets',
  'downloadCsvTemplate',
  'authGetSession',
  'authSignIn',
  'authSignOut',
  'authRegisterLab',
  'authRequestStaffJoin',
  'authPreviewInvite',
  'authAcceptInvite',
]);

const DISABLED_UI_RESOLVERS = new Set([
  'triggerSeedDemo',
  'triggerResetDemo',
]);

const rawDefine = resolver.define.bind(resolver);
resolver.define = ((functionKey: string, cb: (req: any) => Promise<any>) => {
  if (DISABLED_UI_RESOLVERS.has(functionKey)) {
    return rawDefine(functionKey, async () => ({
      ok: false,
      errorCode: 'FORBIDDEN',
      message: 'Practice cohort seeding and workspace resets are disabled in the application UI.',
    }));
  }
  if (PUBLIC_UI_RESOLVERS.has(functionKey)) {
    return rawDefine(functionKey, cb);
  }
  return rawDefine(functionKey, async (req) => {
    const r = (req ?? {}) as { payload?: Record<string, unknown>; context?: Record<string, unknown> };
    const token = typeof r.payload?.sessionToken === 'string' ? r.payload.sessionToken : null;
    try {
      await ensureSchemaReady();
      const auth = await importAuthService();
      const verified = await auth.verifySession(token);
      // Strictly bind actor identity and tenant scope server-side — never trust client payload.
      return await cb({
        ...r,
        context: { ...(r.context ?? {}), accountId: verified.session.userId },
        payload: { ...(r.payload ?? {}), labId: verified.session.labId },
      });
    } catch (error) {
      return formatAuthError(error);
    }
  });
}) as typeof resolver.define;

resolver.define('getHealth', async () => {
  const schemaReady = await ensureSchemaReady();
  const seedStatus = await getSeedStatus();
  return {
    status: 'OK',
    schemaVersion: SCHEMA_VERSION,
    schemaReady,
    seeded: Boolean(seedStatus?.seeded),
    seedStatus,
  };
});

resolver.define('getSeedStatus', async () => {
  await ensureSchemaReady();
  const seedStatus = await getSeedStatus();
  return {
    seeded: Boolean(seedStatus?.seeded),
    seedStatus,
  };
});

resolver.define('triggerSeedDemo', async (req) => {
  await ensureSchemaReady();
  const payload = (req?.payload ?? {}) as {
    force?: boolean;
    cohort?: 'COHORT_A' | 'COHORT_B';
    projectKey?: string;
    createJiraIssue?: boolean;
  };
  const cohort = payload.cohort === 'COHORT_B' ? 'COHORT_B' : 'COHORT_A';
  const accountId = getActorAccountId(req as { context?: { accountId?: string } });
  const resolvedProjectKey =
    getContextProjectKey(req as never) ??
    (await findDefaultProjectKey({ authMode: 'asUser' })) ??
    (await findDefaultProjectKey({ authMode: 'asApp' })) ??
    undefined;

  let preCreatedJiraIssue: { issueKey: string; issueId: string } | undefined;
  const shouldCreateJira = cohort === 'COHORT_A' && payload.createJiraIssue !== false;
  if (shouldCreateJira) {
    const existingSeed = payload.force ? null : await getSeedStatus();
    if (!existingSeed?.seeded) {
      const created =
        (await createSeedDemoCapaIssue({ projectKey: resolvedProjectKey, authMode: 'asUser' })) ??
        (await createSeedDemoCapaIssue({ projectKey: resolvedProjectKey, authMode: 'asApp' }));
      if (created) {
        preCreatedJiraIssue = created;
      }
    }
  }

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'SEED_DEMO_DATA',
      cohort,
      triggerSource: 'ui-resolver',
      force: Boolean(payload.force),
      projectKey: resolvedProjectKey,
      actorAccountId: accountId,
      createJiraIssue: shouldCreateJira,
      preCreatedJiraIssue,
    },
  });

  if (payload.cohort === 'COHORT_B') {
    return {
      status: 'SEED_QUEUED',
      cohort,
      queuedJobId: jobId,
    };
  }
  return {
    status: 'SEED_QUEUED',
    queuedJobId: jobId,
  };
});

resolver.define('triggerResetDemo', async (req) => {
  await ensureSchemaReady();
  const accountId = getActorAccountId(req as { context?: { accountId?: string } });

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'RESET_DEMO_DATA',
      triggerSource: 'ui-resolver',
      actorAccountId: accountId,
    },
  });

  return {
    status: 'RESET_QUEUED',
    queuedJobId: jobId,
  };
});

resolver.define('getWorkspaceSnapshot', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const labId = typeof p.labId === 'string' && p.labId.trim() ? p.labId.trim() : undefined;
    const snapshot = await loadWorkspaceSnapshot(labId);
    return {
      ok: true,
      seeded: snapshot.assays.length > 0,
      seedStatus: null,
      snapshot,
    };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('submitQcRun', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      assayCode: string;
      l1Value: number;
      l2Value: number;
      l3Value?: number | null;
      runTimestamp?: string;
      reagentLotId?: string;
      correctiveActionCode?: CorrectiveActionCode | null;
      correctiveNote?: string | null;
    };
    const result = await submitQcRunWorkflow({
      assayCode: String(p.assayCode ?? ''),
      l1Value: Number(p.l1Value),
      l2Value: Number(p.l2Value),
      l3Value: p.l3Value !== undefined && p.l3Value !== null ? Number(p.l3Value) : null,
      runTimestamp: p.runTimestamp,
      reagentLotId: p.reagentLotId,
      correctiveActionCode: p.correctiveActionCode,
      correctiveNote: p.correctiveNote,
      projectKey: getContextProjectKey(req as never),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      authMode: 'asUser',
    });
    return {
      ok: result.errorCode === null,
      ...result,
    };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('logCorrectiveAction', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      assayCode: string;
      actionCode: string;
      note: string;
    };
    const res = await logCorrectiveActionWorkflow({
      assayCode: String(p.assayCode ?? ''),
      actionCode: String(p.actionCode ?? ''),
      note: String(p.note ?? ''),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('switchGoalPack', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { assayCode: string; goalPack: QualityGoalPackId };
    const res = await switchAssayGoalPackWorkflow({
      assayCode: String(p.assayCode ?? ''),
      goalPack: p.goalPack,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('switchRuleMode', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { assayCode: string; ruleMode: RuleMode };
    const res = await switchAssayRuleModeWorkflow({
      assayCode: String(p.assayCode ?? ''),
      ruleMode: p.ruleMode,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createControlLimitVersion', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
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
    };
    const res = await createControlLimitVersionWorkflow({
      assayCode: String(p.assayCode ?? ''),
      levelNo: Number(p.levelNo) as ControlLevelNo,
      targetMean: Number(p.targetMean),
      targetSd: Number(p.targetSd),
      statsSource: p.statsSource,
      baselineN: Number(p.baselineN),
      newControlLotNumber: p.newControlLotNumber,
      materialName: p.materialName,
      manufacturer: p.manufacturer,
      expiryDate: p.expiryDate,
      effectiveFromIso: p.effectiveFromIso,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('downloadCsvTemplate', async () => {
  return {
    ok: true,
    filename: 'labvigil-iqc-template.csv',
    content: generateIqcCsvTemplate(),
  };
});

resolver.define('importCsvIqc', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { assayCode: string; csvText: string };
    const res = await importCsvIqcWorkflow({
      assayCode: String(p.assayCode ?? ''),
      csvText: String(p.csvText ?? ''),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      projectKey: getContextProjectKey(req as never),
      authMode: 'asUser',
    });
    return {
      ok: res.imported,
      ...res,
    };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('verifyCandidateLot', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      assayCode: string;
      candidateLotNumber: string;
      supplier?: string;
      storageUnitId?: string;
      expiryDate?: string;
      pairedSamples: Ep26PairedSampleInput[];
    };
    const res = await verifyCandidateReagentLotWorkflow({
      assayCode: String(p.assayCode ?? ''),
      candidateLotNumber: String(p.candidateLotNumber ?? ''),
      supplier: p.supplier,
      storageUnitId: p.storageUnitId,
      expiryDate: p.expiryDate,
      pairedSamples: p.pairedSamples ?? [],
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('quarantineReagentLot', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { lotId: string; reason?: string };
    const res = await quarantineLotAndOpenCapaWorkflow({
      lotId: String(p.lotId ?? ''),
      reason: p.reason,
      projectKey: getContextProjectKey(req as never),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      authMode: 'asUser',
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getCapaPanelData', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { issueKey?: string };
    const requestedKey =
      p.issueKey ??
      (req?.context?.extension as { issue?: { key?: string } } | undefined)?.issue?.key;

    const allCapas = await listCapaRecords();
    const capa =
      (requestedKey ? await getCapaByJiraKey(requestedKey) : null) ?? allCapas[0] ?? null;

    if (!capa) {
      return {
        ok: true,
        found: false,
        allCapas,
        capa: null,
        assay: null,
        specimens: [],
        gate: null,
        runs: [],
      };
    }

    const [specimens, assay] = await Promise.all([
      listLookbackSpecimensByCapaId(capa.id),
      capa.assayId ? getAssayById(capa.assayId) : Promise.resolve(null),
    ]);
    const runs = assay ? await listQcRunsByAssay(assay.id, 100) : [];

    const gate = evaluateCapaGate({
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

    return {
      ok: true,
      found: true,
      allCapas,
      capa,
      assay,
      specimens,
      gate,
      runs,
    };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateCapaInvestigation', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      jiraIssueKey: string;
      rootCause?: string | null;
      correctiveAction?: string | null;
      aggregateSpecimenCount?: number;
      lookbackCompleted?: boolean;
      signOff?: boolean;
    };
    const res = await updateCapaInvestigationWorkflow({
      jiraIssueKey: String(p.jiraIssueKey ?? ''),
      rootCause: p.rootCause,
      correctiveAction: p.correctiveAction,
      aggregateSpecimenCount: p.aggregateSpecimenCount,
      lookbackCompleted: p.lookbackCompleted,
      signOff: p.signOff,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('adjudicateLookback', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      jiraIssueKey: string;
      accessionToken: string;
      originalValue?: number;
      retestValue: number;
      method?: RcvMethod;
      markClinicianNotified?: boolean;
    };
    const res = await adjudicateLookbackSpecimenWorkflow({
      jiraIssueKey: String(p.jiraIssueKey ?? ''),
      accessionToken: String(p.accessionToken ?? ''),
      originalValue: p.originalValue !== undefined ? Number(p.originalValue) : undefined,
      retestValue: Number(p.retestValue),
      method: p.method,
      markClinicianNotified: Boolean(p.markClinicianNotified),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('recordPtEvent', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      assayCode: string;
      providerName: string;
      eventCode: string;
      eventDate: string;
      scorePct: number;
      attestationSigned?: boolean;
    };
    const res = await recordPtEventWorkflow({
      assayCode: String(p.assayCode ?? ''),
      providerName: String(p.providerName ?? ''),
      eventCode: String(p.eventCode ?? ''),
      eventDate: String(p.eventDate ?? ''),
      scorePct: Number(p.scorePct),
      attestationSigned: Boolean(p.attestationSigned),
      projectKey: getContextProjectKey(req as never),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      authMode: 'asUser',
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('recordEnvReading', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
      storageUnitId: string;
      unitName: string;
      unitType: 'FRIDGE_2_8' | 'FREEZER_M20' | 'FREEZER_M70' | 'AMBIENT';
      minLimitC: number;
      maxLimitC: number;
      recordedMinC: number;
      recordedMaxC: number;
      recordedCurrC: number;
      durationMinutes?: number;
    };
    const res = await recordEnvReadingWorkflow({
      ...p,
      minLimitC: Number(p.minLimitC),
      maxLimitC: Number(p.maxLimitC),
      recordedMinC: Number(p.recordedMinC),
      recordedMaxC: Number(p.recordedMaxC),
      recordedCurrC: Number(p.recordedCurrC),
      projectKey: getContextProjectKey(req as never),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      authMode: 'asUser',
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('recordStaffCompetency', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as {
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
    };
    const res = await recordStaffCompetencyWorkflow({
      ...p,
      staffCode: String(p.staffCode ?? ''),
      assayOrPlatform: String(p.assayOrPlatform ?? ''),
      isPoct: Boolean(p.isPoct),
      el1DirectObs: Boolean(p.el1DirectObs),
      el2Reporting: Boolean(p.el2Reporting),
      el3RecordsReview: Boolean(p.el3RecordsReview),
      el4MaintObs: Boolean(p.el4MaintObs),
      el5BlindPt: Boolean(p.el5BlindPt),
      el6ProblemSolving: Boolean(p.el6ProblemSolving),
      virtualObsUsed: Boolean(p.virtualObsUsed),
      assessorQualified: Boolean(p.assessorQualified),
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('verifyAuditChainNow', async () => {
  try {
    await ensureSchemaReady();
    const entries = await listAuditLedger();
    const verification = verifyAuditChain(entries);
    return { ok: true, verification, count: entries.length };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getEvidencePack', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { jiraIssueKey?: string };
    const allCapas = await listCapaRecords();
    const capa =
      (p.jiraIssueKey ? await getCapaByJiraKey(p.jiraIssueKey) : null) ?? allCapas[0];
    if (!capa) {
      throw new Error('No CAPA record found to generate Evidence Pack.');
    }
    const [assay, specimens, auditEntries] = await Promise.all([
      capa.assayId ? getAssayById(capa.assayId) : Promise.resolve(null),
      listLookbackSpecimensByCapaId(capa.id),
      listAuditLedger(),
    ]);
    const [runs, lots, ltlvStudies] = assay
      ? await Promise.all([
          listQcRunsByAssay(assay.id, 100),
          listReagentLotsByAssay(assay.id),
          listLtlvStudiesByAssay(assay.id),
        ])
      : [[], [], []];

    const triggeringRun = capa.triggeringRunId
      ? runs.find((r) => r.id === capa.triggeringRunId) ?? null
      : null;
    const recoveryRun = capa.repeatQcRunId
      ? runs.find((r) => r.id === capa.repeatQcRunId) ?? null
      : null;

    const pack = buildCapaEvidencePack({
      capa,
      assay,
      triggeringRun,
      recoveryRun,
      reagentLots: lots,
      ltlvStudies,
      lookbackSpecimens: specimens,
      auditEntries,
    });
    return { ok: true, pack };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('publishCapaToConfluence', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as { jiraIssueKey: string; spaceKey?: string };
    const capa = await getCapaByJiraKey(String(p.jiraIssueKey ?? ''));
    if (!capa) {
      throw new Error(`CAPA '${p.jiraIssueKey}' not found.`);
    }
    const [assay, specimens, auditEntries] = await Promise.all([
      capa.assayId ? getAssayById(capa.assayId) : Promise.resolve(null),
      listLookbackSpecimensByCapaId(capa.id),
      listAuditLedger(),
    ]);
    const [runs, lots, ltlvStudies] = assay
      ? await Promise.all([
          listQcRunsByAssay(assay.id, 100),
          listReagentLotsByAssay(assay.id),
          listLtlvStudiesByAssay(assay.id),
        ])
      : [[], [], []];

    const triggeringRun = capa.triggeringRunId
      ? runs.find((r) => r.id === capa.triggeringRunId) ?? null
      : null;
    const recoveryRun = capa.repeatQcRunId
      ? runs.find((r) => r.id === capa.repeatQcRunId) ?? null
      : null;

    const result = await publishCapaEvidencePage(
      {
        capa,
        assay,
        triggeringRun,
        recoveryRun,
        reagentLots: lots,
        ltlvStudies,
        lookbackSpecimens: specimens,
        auditEntries,
      },
      {
        spaceKey: p.spaceKey,
        authMode: 'asUser',
        userAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      },
    );
    return { ok: true, ...result };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getTeamOwnership', async (req) => {
  try {
    const p = (req?.payload ?? {}) as { projectKey?: string; forceFallback?: boolean };
    const res = await getSpaceTeamOwnership({
      projectKey: p.projectKey ?? getContextProjectKey(req as never),
      accountId: getActorAccountId(req as { context?: { accountId?: string } }),
      forceFallback: Boolean(p.forceFallback),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M1: Multi-Tenancy, Onboarding Wizard, Personnel, Delegations & Sign-Off PIN
// ============================================================================

async function importOnboarding() {
  return import('./services/onboardingService');
}

resolver.define('listLabs', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const labs = await svc.listLabsForPlatformAdmin(
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    return { ok: true, labs };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createLab', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as Parameters<typeof svc.createLabTenant>[0];
    const res = await svc.createLabTenant({
      ...p,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateLabStatus', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; status: 'invited' | 'onboarding' | 'live' | 'suspended' | 'archived'; reason?: string };
    const lab = await svc.updateLabStatus({
      ...p,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('toggleSupportAccess', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; enabled: boolean; durationHours?: number };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.toggleSupportAccess({
      labId: p.labId,
      actor,
      enabled: Boolean(p.enabled),
      durationHours: p.durationHours,
    });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getLabProfile', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string };
    await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.getLabByIdRaw(String(p.labId ?? ''));
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateLabProfile', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; patch: Parameters<typeof svc.updateLabProfile>[0]['patch'] };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.updateLabProfile({ labId: p.labId, actor, patch: p.patch ?? {} });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateLabSettings', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; settings: Parameters<typeof svc.updateLabSettings>[0]['settings'] };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.updateLabSettings({ labId: p.labId, actor, settings: p.settings ?? {} });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('saveOnboardingStep', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; step: number; completed: boolean };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.saveOnboardingStep({
      labId: p.labId,
      actor,
      step: Number(p.step),
      completed: Boolean(p.completed),
    });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('goLiveLab', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lab = await svc.goLiveLab({ labId: p.labId, actor });
    return { ok: true, lab };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('listPersonnel', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const members = await svc.listPersonnel(p.labId, actor);
    return { ok: true, members };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('invitePersonnel', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof svc.invitePersonnel>[0], 'actor'>;
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const member = await svc.invitePersonnel({ ...p, actor });
    return { ok: true, member };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateMembership', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof svc.updateMembership>[0], 'actor'>;
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const member = await svc.updateMembership({ ...p, actor });
    return { ok: true, member };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createDelegation', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof svc.createDelegation>[0], 'actor'>;
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const delegation = await svc.createDelegation({ ...p, actor });
    return { ok: true, delegation };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('revokeDelegation', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; delegationId: string };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    await svc.revokeDelegation({ labId: p.labId, actor, delegationId: p.delegationId });
    return { ok: true };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('setSignoffPin', async (req) => {
  try {
    await ensureSchemaReady();
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { labId: string; pin: string };
    const actor = await svc.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await svc.setSignoffPin({ labId: p.labId, actor, pin: String(p.pin ?? '') });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('searchJiraUsers', async (req) => {
  try {
    const svc = await importOnboarding();
    const p = (req?.payload ?? {}) as { query?: string };
    const users = await svc.searchJiraUsers(String(p.query ?? ''));
    return { ok: true, users };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M2: Departments, Equipment, Slots, Events, Panels, Presets & Bulk CSV Import
// ============================================================================

async function importCatalog() {
  return import('./services/catalogService');
}

resolver.define('listStarterPresets', async () => {
  const cat = await importCatalog();
  return { ok: true, presets: cat.STARTER_CATALOG_PRESETS };
});

resolver.define('listCatalogOverview', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    await cat.ensureDefaultDepartments(p.labId, actor);
    const [departments, instruments, panels, analytes, events] = await Promise.all([
      cat.listDepartments(p.labId, actor),
      cat.listInstruments(p.labId, actor),
      cat.listPanels(p.labId, actor),
      cat.listAnalytes(p.labId, actor),
      cat.listInstrumentEvents(p.labId, actor),
    ]);
    return { ok: true, departments, instruments, panels, analytes, events };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('registerInstrument', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof cat.registerInstrument>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const instrument = await cat.registerInstrument({ ...p, actor });
    return { ok: true, instrument };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateInstrumentStatus', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof cat.updateInstrumentStatus>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await cat.updateInstrumentStatus({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('logInstrumentEvent', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof cat.logInstrumentEvent>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const event = await cat.logInstrumentEvent({ ...p, actor });
    return { ok: true, event };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('cloneStarterPreset', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as { labId: string; presetKey: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await cat.cloneStarterPreset({ labId: p.labId, actor, presetKey: p.presetKey });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getBulkCsvTemplate', async (req) => {
  const cat = await importCatalog();
  const p = (req?.payload ?? {}) as { entity: Parameters<typeof cat.getBulkCsvTemplate>[0] };
  return { ok: true, ...cat.getBulkCsvTemplate(p.entity) };
});

resolver.define('previewBulkCsvImport', async (req) => {
  const cat = await importCatalog();
  const p = (req?.payload ?? {}) as { entity: Parameters<typeof cat.previewBulkCsvImport>[0]; csvText: string };
  return { ok: true, preview: cat.previewBulkCsvImport(p.entity, String(p.csvText ?? '')) };
});

resolver.define('confirmBulkCsvImport', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cat = await importCatalog();
    const p = (req?.payload ?? {}) as { labId: string; entity: Parameters<typeof cat.confirmBulkCsvImport>[0]['entity']; csvText: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await cat.confirmBulkCsvImport({ labId: p.labId, actor, entity: p.entity, csvText: String(p.csvText ?? '') });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M3: Batch Inventory, Append-Only Stock Ledger, Patient Tally & Limit Wizard
// ============================================================================

async function importInventory() {
  return import('./services/inventoryService');
}

resolver.define('listInventoryOverview', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const [products, lots] = await Promise.all([
      inv.listInventoryProducts(p.labId, actor),
      inv.listInventoryLotsWithBalances(p.labId, actor),
    ]);
    return { ok: true, products, lots };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createInventoryProduct', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof inv.createInventoryProduct>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const product = await inv.createInventoryProduct({ ...p, actor });
    return { ok: true, product };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('receiveInventoryLot', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof inv.receiveLot>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const lot = await inv.receiveLot({ ...p, actor });
    return { ok: true, lot };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('releaseInventoryLot', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as { labId: string; lotId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await inv.releaseLot({ labId: p.labId, actor, lotId: p.lotId });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('quarantineInventoryLot', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as { labId: string; lotId: string; reason: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    await inv.quarantineInventoryLot({ labId: p.labId, actor, lotId: p.lotId, reason: p.reason });
    return { ok: true };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('logPatientTestTally', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof inv.logPatientTestTally>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await inv.logPatientTestTally({
      ...p,
      patientTestCount: Number(p.patientTestCount),
      actor,
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('previewEstablishedLimits', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof inv.proposeAndPreviewControlLimits>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const result = await inv.proposeAndPreviewControlLimits({ ...p, actor });
    return { ok: true, result };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('approveEstablishedLimit', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const inv = await importInventory();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof inv.approveEstablishedControlLimit>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await inv.approveEstablishedControlLimit({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M4: Daily QC, Unified Retry-to-Lock, Void Governance & Chart History
// ============================================================================

async function importDailyQc() {
  return import('./services/dailyQcService');
}

resolver.define('listTodayBenchBoard', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const dqc = await importDailyQc();
    const p = (req?.payload ?? {}) as { labId: string; department?: string; instrumentId?: string; eventDate?: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await dqc.listTodayBenchBoard({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('submitDailyQcRun', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const dqc = await importDailyQc();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof dqc.submitDailyQcRun>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await dqc.submitDailyQcRun({ ...p, actor });
    return { ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('voidQcValue', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const dqc = await importDailyQc();
    const p = (req?.payload ?? {}) as { labId: string; qcValueId: string; voidReason: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await dqc.voidQcValue({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('listQcHistoryForChart', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const dqc = await importDailyQc();
    const p = (req?.payload ?? {}) as { labId: string; assayId: string; limit?: number };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await dqc.listQcHistoryForChart({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M5: Calibration Management, Countersign & Root-Cause Investigator
// ============================================================================

async function importCalibration() {
  return import('./services/calibrationService');
}

resolver.define('listCalibrations', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cal = await importCalibration();
    const p = (req?.payload ?? {}) as { labId: string; assayId?: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const calibrations = await cal.listCalibrationsForLab(p.labId, actor, p.assayId);
    return { ok: true, calibrations };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('recordCalibration', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cal = await importCalibration();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof cal.recordCalibration>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await cal.recordCalibration({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('countersignCalibration', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cal = await importCalibration();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof cal.countersignCalibration>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await cal.countersignCalibration({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('runFailureInvestigation', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const cal = await importCalibration();
    const p = (req?.payload ?? {}) as { labId: string; assayId: string; runId?: string | null };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const investigation = await cal.runFailureInvestigationForAssay({ ...p, actor });
    return { ok: true, investigation };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M6: Unified Tickets, Escalation SLA, Checklist & Post-Escalation QC
// ============================================================================

async function importTickets() {
  return import('./services/ticketService');
}

resolver.define('listTickets', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as { labId: string; status?: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const tickets = await tkt.listTicketsForLab(p.labId, actor, p.status);
    return { ok: true, tickets };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getTicketDetail', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as { labId: string; ticketId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const detail = await tkt.getTicketDetail(p.labId, actor, p.ticketId);
    return { ok: true, ...detail };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createTicket', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof tkt.createTicket>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const ticket = await tkt.createTicket({ ...p, actor });
    return { ok: true, ticket };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('acknowledgeTicket', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as { labId: string; ticketId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const ticket = await tkt.acknowledgeTicket({ ...p, actor });
    return { ok: true, ticket };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('addTicketComment', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as { labId: string; ticketId: string; body: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const comment = await tkt.addTicketComment({ ...p, actor });
    return { ok: true, comment };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateTicketInvestigation', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof tkt.updateTicketInvestigation>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const ticket = await tkt.updateTicketInvestigation({ ...p, actor });
    return { ok: true, ticket };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('submitPostEscalationQc', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof tkt.submitPostEscalationQcFromTicket>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await tkt.submitPostEscalationQcFromTicket({ ...p, actor });
    return { ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('resolveAndCloseTicket', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const tkt = await importTickets();
    const p = (req?.payload ?? {}) as { labId: string; ticketId: string; secondReviewerId?: string | null };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await tkt.resolveAndCloseTicket({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M7: Weekly Director Review, Sign-Off, Dashboard & 12 Reports
// ============================================================================

async function importWeeklyReview() {
  return import('./services/weeklyReviewService');
}

resolver.define('listWeeklyReviews', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const reviews = await wr.listWeeklyReviews(p.labId, actor);
    return { ok: true, reviews };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('generateWeeklyReview', async (req) => {
  try {
    await ensureSchemaReady();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as { labId: string; refDateIso?: string };
    const review = await wr.generateWeeklyReviewPacket({
      labId: p.labId,
      actorAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
      refDateIso: p.refDateIso,
    });
    return { ok: true, review };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('recordSectionOpened', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as { labId: string; reviewId: string; instrumentId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const res = await wr.recordSectionOpened({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('signWeeklyReview', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof wr.signWeeklyReview>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const review = await wr.signWeeklyReview({ ...p, actor });
    return { ok: true, review };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('returnWeeklyReview', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof wr.returnWeeklyReview>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const review = await wr.returnWeeklyReview({ ...p, actor });
    return { ok: true, review };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('amendWeeklyReview', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof wr.createWeeklyReviewAmendment>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const amendment = await wr.createWeeklyReviewAmendment({ ...p, actor });
    return { ok: true, amendment };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getDirectorDashboard', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const metrics = await wr.getDirectorDashboardMetrics(p.labId, actor);
    return { ok: true, metrics };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('getReportDataset', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const wr = await importWeeklyReview();
    const p = (req?.payload ?? {}) as { labId: string; reportType: string; periodStart: string; periodEnd: string };
    const actor = await onb.resolveActorForLab(
      String(p.labId ?? ''),
      getActorAccountId(req as { context?: { accountId?: string } }),
    );
    const report = await wr.getReportDataset({ ...p, actor });
    return { ok: true, report };
  } catch (error) {
    return formatResolverError(error);
  }
});

// ============================================================================
// M8: Requisitions Pipeline, Notification Center & Scheduled Job Health
// ============================================================================

async function importRequisitions() {
  return import('./services/requisitionService');
}
async function importNotifications() {
  return import('./services/notificationService');
}
async function importJobRunner() {
  return import('./services/jobRunner');
}

resolver.define('listRequisitions', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const rq = await importRequisitions();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const requisitions = await rq.listRequisitionsForLab(p.labId, actor);
    return { ok: true, requisitions };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('escalateForReorder', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const rq = await importRequisitions();
    const p = (req?.payload ?? {}) as { labId: string; lotId: string; note?: string };
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const res = await rq.escalateForReorder({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('createRequisition', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const rq = await importRequisitions();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof rq.createRequisition>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const requisition = await rq.createRequisition({ ...p, actor });
    return { ok: true, requisition };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('transitionRequisitionStatus', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const rq = await importRequisitions();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof rq.transitionRequisitionStatus>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const res = await rq.transitionRequisitionStatus({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('receiveFromRequisition', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const rq = await importRequisitions();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof rq.receiveFromRequisition>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const res = await rq.receiveFromRequisition({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('listNotifications', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const ns = await importNotifications();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const res = await ns.listNotificationsForUser(p.labId, actor);
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('markNotificationRead', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const ns = await importNotifications();
    const p = (req?.payload ?? {}) as { labId: string; notificationId: string };
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    await ns.markNotificationRead({ ...p, actor });
    return { ok: true };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('updateNotificationPreference', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const ns = await importNotifications();
    const p = (req?.payload ?? {}) as Omit<Parameters<typeof ns.updateNotificationPreference>[0], 'actor'>;
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const res = await ns.updateNotificationPreference({ ...p, actor });
    return { ok: true, ...res };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('listRecentJobRuns', async (req) => {
  try {
    await ensureSchemaReady();
    const onb = await importOnboarding();
    const jr = await importJobRunner();
    const p = (req?.payload ?? {}) as { labId: string };
    const actor = await onb.resolveActorForLab(String(p.labId ?? ''), getActorAccountId(req as { context?: { accountId?: string } }));
    const jobs = await jr.listRecentJobRuns(p.labId, actor);
    return { ok: true, jobs };
  } catch (error) {
    return formatResolverError(error);
  }
});

resolver.define('authGetSession', async (req) => {
  try {
    await ensureSchemaReady();
    const demo = await importDemoProvisioner();
    await demo.ensureJudgeDemoLabProvisioned();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const token = typeof p.sessionToken === 'string' ? p.sessionToken : null;
    if (!token) {
      return { ok: true, authenticated: false, session: null };
    }
    const auth = await importAuthService();
    const verified = await auth.verifySession(token);
    return { ok: true, authenticated: true, session: verified.session };
  } catch {
    return { ok: true, authenticated: false, session: null };
  }
});

resolver.define('authSignIn', async (req) => {
  try {
    await ensureSchemaReady();
    const demo = await importDemoProvisioner();
    await demo.ensureJudgeDemoLabProvisioned();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const res = await auth.signInWithPassword({
      email: String(p.email ?? ''),
      password: String(p.password ?? ''),
      forgeAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authSignOut', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    await auth.signOutSession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    return { ok: true };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authRegisterLab', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const res = await auth.registerNewLabAccount({
      labName: String(p.labName ?? ''),
      country: String(p.country ?? 'NG'),
      timezone: String(p.timezone ?? 'Africa/Lagos'),
      accreditationNo: typeof p.accreditationNo === 'string' ? p.accreditationNo : null,
      accreditationStandard:
        typeof p.accreditationStandard === 'string' ? p.accreditationStandard : undefined,
      labType: typeof p.labType === 'string' ? p.labType : undefined,
      departments: Array.isArray(p.departments) ? (p.departments as string[]) : undefined,
      adminName: String(p.adminName ?? ''),
      adminEmail: String(p.adminEmail ?? ''),
      adminPassword: String(p.adminPassword ?? ''),
      forgeAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authRequestStaffJoin', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const res = await auth.requestStaffJoinByLabCode({
      labCode: String(p.labCode ?? ''),
      fullName: String(p.fullName ?? ''),
      email: String(p.email ?? ''),
      password: String(p.password ?? ''),
      department: typeof p.department === 'string' ? p.department : undefined,
      designation: typeof p.designation === 'string' ? p.designation : undefined,
    });
    return res;
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authPreviewInvite', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const invite = await auth.previewInviteToken(String(p.tokenOrUrl ?? ''));
    return { ok: true, invite };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authAcceptInvite', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const res = await auth.acceptInviteLink({
      tokenOrUrl: String(p.tokenOrUrl ?? ''),
      displayName: typeof p.displayName === 'string' ? p.displayName : undefined,
      password: String(p.password ?? ''),
      forgeAccountId: getActorAccountId(req as { context?: { accountId?: string } }),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authListPendingApprovals', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const pending = await auth.listPendingApprovals(verified);
    return { ok: true, pending };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authApproveStaff', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const res = await auth.approveStaffMembership({
      verified,
      membershipId: String(p.membershipId ?? ''),
      assignedRole: String(p.assignedRole ?? '') as import('./engine/rbac').PresetRole,
      department: typeof p.department === 'string' ? p.department : undefined,
      assignedBenches: Array.isArray(p.assignedBenches) ? (p.assignedBenches as string[]) : undefined,
      assignedInstrumentIds: Array.isArray(p.assignedInstrumentIds)
        ? (p.assignedInstrumentIds as string[])
        : undefined,
      issueActivationLink: Boolean(p.issueActivationLink),
    });
    return res;
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authRejectOrSuspendStaff', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    return await auth.rejectOrSuspendStaffMembership({
      verified,
      membershipId: String(p.membershipId ?? ''),
    });
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authCreateInviteLink', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const res = await auth.createStaffInviteLink({
      verified,
      email: String(p.email ?? ''),
      displayName: String(p.displayName ?? ''),
      role: String(p.role ?? 'scientist') as import('./engine/rbac').PresetRole,
      department: typeof p.department === 'string' ? p.department : undefined,
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authIssueLoginLink', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const res = await auth.issuePasswordSetupLink({
      verified,
      targetUserId: String(p.targetUserId ?? ''),
    });
    return { ok: true, ...res };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authListInvites', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const invites = await auth.listLabInvites(verified);
    return { ok: true, invites };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('authRevokeInvite', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    return await auth.revokeLabInvite({
      verified,
      inviteId: String(p.inviteId ?? ''),
    });
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('listQcTelemetryHistory', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const labId = String(p.labId ?? '');
    const limit = Math.max(1, Math.min(250, Number(p.limit ?? 80)));
    const { queryRows } = await import('./storage/repo');
    const auth = await importAuthService();

    const [rows, assays, profiles] = await Promise.all([
      queryRows<Record<string, unknown>>(
        `SELECT r.id, r.assay_id, r.run_seq, r.run_timestamp, r.operator_account_id, r.l1_value, r.l1_z, r.l2_value, r.l2_z, r.verdict, r.warnings_json, r.rejections_json, r.attempt_no
         FROM \`qc_runs\` r
         WHERE r.\`lab_id\` = ?
         ORDER BY r.\`run_timestamp\` DESC, r.\`run_seq\` DESC
         LIMIT ${limit}`,
        [labId],
      ),
      queryRows<{ id: string; code: string; name: string; analyzer_id: string }>(
        'SELECT `id`, `code`, `name`, `analyzer_id` FROM `lab_assays` WHERE `lab_id` = ?',
        [labId],
      ),
      auth.getOperatorProfileMap(labId),
    ]);

    const assayMap = new Map(assays.map((a) => [a.id, a]));
    const parseArr = (v: unknown): Array<{ rule?: string; message?: string }> => {
      if (typeof v !== 'string' || !v) return [];
      try {
        const parsed = JSON.parse(v);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const records = rows.map((r) => {
      const assay = assayMap.get(String(r.assay_id));
      const opId = String(r.operator_account_id ?? '');
      const op = profiles[opId];
      return {
        runId: String(r.id),
        assayId: String(r.assay_id),
        assayCode: assay?.code ?? String(r.assay_id),
        assayName: assay?.name ?? '',
        analyzerId: assay?.analyzer_id ?? '',
        runSeq: Number(r.run_seq ?? 0),
        runTimestamp: String(r.run_timestamp ?? ''),
        attemptNo: Number(r.attempt_no ?? 1),
        operatorId: opId,
        operatorName: op?.displayName ?? opId,
        operatorRole: op?.role ?? 'unknown',
        operatorRoleLabel: op?.roleLabel ?? 'Staff',
        l1Value: r.l1_value !== null && r.l1_value !== undefined ? Number(r.l1_value) : null,
        l1Z: r.l1_z !== null && r.l1_z !== undefined ? Number(r.l1_z) : null,
        l2Value: r.l2_value !== null && r.l2_value !== undefined ? Number(r.l2_value) : null,
        l2Z: r.l2_z !== null && r.l2_z !== undefined ? Number(r.l2_z) : null,
        verdict: String(r.verdict ?? 'ACCEPT'),
        warnings: parseArr(r.warnings_json),
        rejections: parseArr(r.rejections_json),
      };
    });

    return { ok: true, records, operatorProfiles: profiles };
  } catch (error) {
    return formatAuthError(error);
  }
});

resolver.define('getCurrentLabContext', async (req) => {
  try {
    await ensureSchemaReady();
    const p = (req?.payload ?? {}) as Record<string, unknown>;
    const auth = await importAuthService();
    const verified = await auth.verifySession(typeof p.sessionToken === 'string' ? p.sessionToken : null);
    const { session } = verified;
    return {
      ok: true,
      activeLabId: session.labId,
      labs: [{ id: session.labId, name: session.labName, status: session.labStatus, timezone: 'UTC' }],
      role: session.role,
      isPlatformAdmin: session.isPlatformAdmin,
      capabilities: session.capabilities,
      user: session,
    };
  } catch (error) {
    return formatAuthError(error);
  }
});

export const uiResolver = resolver.getDefinitions();

/**
 * Shared Rovo / MCP action router (`rovo-action-router`).
 * Branches on `payload.context?.moduleKey` / `context?.moduleKey`.
 */
export async function rovoActionRouter(
  payload: Record<string, unknown>,
  context?: { moduleKey?: string; accountId?: string },
): Promise<Record<string, unknown>> {
  return handleRovoAction(payload, context);
}

/**
 * Native Jira Workflow Validator release gate (`workflow-gate-fn`).
 * Enforces the 4-prerequisite deterministic CAPA gate for LabVigil CAPA tickets
 * while passing non-LabVigil Jira issues transparently.
 */
export async function workflowGateHandler(
  event: { issue?: { key?: string; id?: string } },
): Promise<{ result: boolean; errorMessage?: string }> {
  const issueKey = event?.issue?.key?.trim();
  if (!issueKey) {
    return { result: true };
  }

  if (!(await isSchemaReady())) {
    return { result: true };
  }

  const capa = await getCapaByJiraKey(issueKey);
  if (!capa) {
    return { result: true };
  }

  const lookbackSpecimens = await listLookbackSpecimensByCapaId(capa.id);
  const gate = evaluateCapaGate({
    jiraIssueKey: capa.jiraIssueKey,
    sourceType: capa.sourceType,
    rootCause: capa.rootCause,
    correctiveAction: capa.correctiveAction,
    repeatQcVerified: capa.repeatQcVerified,
    repeatQcRunId: capa.repeatQcRunId,
    lookbackCompleted: capa.lookbackCompleted,
    aggregateSpecimenCount: capa.aggregateSpecimenCount,
    lookbackAccessions: lookbackSpecimens.map((s) => ({
      accessionToken: s.accessionToken,
      exceedsRcv: s.exceedsRcv,
      disposition: s.disposition,
      clinicianNotifiedAt: s.clinicianNotifiedAt,
    })),
    reviewerAccountId: capa.reviewerAccountId,
    reviewerSignedAt: capa.reviewerSignedAt,
  });

  return gate.allowed
    ? { result: true }
    : { result: false, errorMessage: gate.errorMessage };
}

/**
 * Lifecycle & hourly schema watchdog handler (`lifecycle-fn`).
 */
export async function lifecycleHandler(
  event: {
    eventType?: string;
    triggerKey?: string;
    context?: { moduleKey?: string };
    issue?: {
      key?: string;
      fields?: { status?: { name?: string } };
    };
    atlassianId?: string;
    changelog?: {
      items?: Array<{ field?: string }>;
    };
  },
  context?: { moduleKey?: string },
): Promise<{ status: string; queuedJobId?: string }> {
  const eventType = event?.eventType ?? '';
  const moduleKey = event?.context?.moduleKey ?? context?.moduleKey ?? '';

  if (eventType === 'avi:jira:updated:issue') {
    const issueKey = event?.issue?.key?.trim();
    if (!issueKey || !(await isSchemaReady())) {
      return { status: 'ISSUE_EVENT_IGNORED' };
    }
    const capa = await getCapaByJiraKey(issueKey);
    if (!capa) {
      return { status: 'ISSUE_EVENT_IGNORED_NON_CAPA' };
    }
    const changedFields = (event?.changelog?.items ?? [])
      .map((item) => item?.field)
      .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      .slice(0, 12);
    const statusName = event?.issue?.fields?.status?.name ?? null;
    await appendAuditEntry({
      eventId: randomUUID(),
      actorAccountId: event?.atlassianId ?? 'jira-issue-trigger',
      eventType: 'JIRA_CAPA_ISSUE_UPDATED',
      entityRef: capa.jiraIssueKey,
      payload: {
        jiraIssueKey: capa.jiraIssueKey,
        statusName,
        changedFields,
        gateReady: capa.gateReady,
      },
    }).catch(() => undefined);
    return { status: 'CAPA_ISSUE_AUDIT_RECORDED' };
  }

  const isInstallOrUpgrade =
    eventType === 'avi:forge:installed:app' || eventType === 'avi:forge:upgraded:app';

  if (!isInstallOrUpgrade && (await isSchemaReady())) {
    const cadenceMap: Record<string, 'fiveMinute' | 'hour' | 'day'> = {
      'labvigil-five-minute-jobs': 'fiveMinute',
      'labvigil-hourly-jobs': 'hour',
      'labvigil-daily-jobs': 'day',
    };
    const cadence = cadenceMap[moduleKey];
    if (cadence) {
      const { jobId } = await asyncQueue.push({
        body: {
          type: 'RUN_SCHEDULED_JOBS',
          cadence,
          triggerSource: moduleKey,
        },
      });
      return { status: 'SCHEDULED_JOBS_QUEUED', queuedJobId: jobId };
    }
    return { status: 'SCHEMA_ALREADY_READY' };
  }

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'RUN_MIGRATIONS',
      triggerSource: eventType || moduleKey || 'labvigil-schema-watchdog',
      force: false,
    },
  });

  return {
    status: 'MIGRATION_QUEUED',
    queuedJobId: jobId,
  };
}

/**
 * Long-running `@forge/events` v2+ async consumer (`async-worker-fn`, `timeoutSeconds: 900`).
 * Reads pushed data strictly from `event.body` (not legacy v1 `event.payload`).
 */
export async function asyncWorkerHandler(
  event: AsyncEvent<LabVigilAsyncJobBody>,
): Promise<InvocationError | Record<string, unknown>> {
  const body = event.body;

  if (!body || typeof body !== 'object') {
    console.warn('[LabVigil][AsyncWorker] Received event with empty body', {
      jobId: event.jobId,
      eventId: event.eventId,
    });
    return { status: 'IGNORED_EMPTY_BODY' };
  }

  if (body.type === 'RUN_MIGRATIONS') {
    try {
      const result = await applySchemaMigrations(Boolean(body.force));
      return {
        status: result.skipped ? 'SCHEMA_ALREADY_READY' : 'MIGRATIONS_APPLIED',
        version: result.version,
        appliedCount: result.appliedCount,
      };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(900, 60 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Schema migration failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'RUN_MIGRATIONS' },
      });
    }
  }

  if (body.type === 'RUN_SCHEDULED_JOBS') {
    const jr = await importJobRunner();
    const cadence = body.cadence === 'fiveMinute' || body.cadence === 'day' ? body.cadence : 'hour';
    const runs = await jr.runScheduledJobsForCadence(cadence);
    return { status: 'SCHEDULED_JOBS_DONE', cadence, count: runs.length };
  }

  if (body.type === 'SEED_DEMO_DATA') {
    try {
      const preCreated =
        body.preCreatedJiraIssue &&
        typeof body.preCreatedJiraIssue === 'object' &&
        typeof body.preCreatedJiraIssue.issueKey === 'string' &&
        typeof body.preCreatedJiraIssue.issueId === 'string'
          ? body.preCreatedJiraIssue
          : undefined;
      const result = await seedDemoData({
        force: Boolean(body.force),
        cohort: body.cohort === 'COHORT_B' ? 'COHORT_B' : 'COHORT_A',
        projectKey: typeof body.projectKey === 'string' ? body.projectKey : undefined,
        actorAccountId: typeof body.actorAccountId === 'string' ? body.actorAccountId : undefined,
        createJiraIssue: body.createJiraIssue !== false,
        preCreatedJiraIssue: preCreated,
      });
      return { ...result };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(300, 30 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Demo seeding failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'SEED_DEMO_DATA' },
      });
    }
  }

  if (body.type === 'RESET_DEMO_DATA') {
    try {
      const result = await resetDemoData();
      return { ...result };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(300, 30 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Demo reset failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'RESET_DEMO_DATA' },
      });
    }
  }

  return { status: `UNHANDLED_JOB_TYPE:${String(body.type)}` };
}
