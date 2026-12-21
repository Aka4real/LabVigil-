import { invoke, NavigationTarget, router, rovo, view } from '@forge/bridge';
import { withSessionToken } from './session';
import type {
  AuditChainVerificationResult,
  CapaEvidencePack,
  CapaGateResult,
  CapaLookbackSpecimenRecord,
  CapaPanelDataResponse,
  CapaRecord,
  CorrectiveActionCode,
  EnvSensorLogRecord,
  ForgeViewContext,
  FullComplianceSnapshot,
  HealthResponse,
  ImportCsvIqcResponse,
  LabAssayRecord,
  PendingCorrectiveActionMarker,
  PtEventRecord,
  PtStreakEvaluation,
  PublishCapaToConfluenceResponse,
  QualityGoalPackId,
  RcvMethod,
  ReagentLotRecord,
  SeedStatusRecord,
  SigmaEvaluationResult,
  SpaceOwnershipResult,
  StorageUnitType,
  SubmitQcRunResponse,
  VerifyCandidateLotResponse,
  AlternativeAccuracySchedule,
  CompetencyCycleType,
  ControlLevelNo,
  ControlStatsSource,
  QcControlLimitVersionRecord,
  QcControlLotRecord,
  RuleMode,
  StaffCompetencyEvaluation,
  StaffCompetencyRecord,
  StaffRoleType,
} from './types';

export class ResolverInvokeError extends Error {
  readonly errorCode: string;

  constructor(errorCode: string, message: string) {
    super(message);
    this.name = 'ResolverInvokeError';
    this.errorCode = errorCode;
  }
}

export function unwrapInvokeResponse<T>(response: unknown): T {
  if (typeof response === 'object' && response !== null && 'body' in response) {
    return (response as { body: T }).body;
  }
  return response as T;
}

function assertSuccessPayload<T extends object>(raw: T): T {
  const rec = raw as Record<string, unknown>;
  if (rec.ok === false && typeof rec.message === 'string') {
    throw new ResolverInvokeError(
      typeof rec.errorCode === 'string' ? rec.errorCode : 'RESOLVER_ERROR',
      rec.message,
    );
  }
  return raw;
}

async function callResolver<T extends object>(
  functionKey: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const raw = await invoke<T>(functionKey, withSessionToken(payload));
  const unwrapped = unwrapInvokeResponse<T>(raw);
  return assertSuccessPayload(unwrapped);
}

export async function getForgeContext(): Promise<ForgeViewContext> {
  try {
    const raw = (await view.getContext()) as unknown as Record<string, unknown>;
    const ext = (raw.extension as Record<string, unknown> | undefined) ?? {};
    const project = (ext.project as { key?: string } | undefined) ?? undefined;
    const issue = (ext.issue as { key?: string } | undefined) ?? undefined;
    return {
      moduleKey: typeof raw.moduleKey === 'string' ? raw.moduleKey : 'labvigil-console',
      accountId: typeof raw.accountId === 'string' ? raw.accountId : null,
      projectKey: typeof project?.key === 'string' ? project.key : null,
      issueKey: typeof issue?.key === 'string' ? issue.key : null,
      siteUrl: typeof raw.siteUrl === 'string' ? raw.siteUrl : null,
    };
  } catch {
    return {
      moduleKey: 'labvigil-console',
      accountId: null,
      projectKey: null,
      issueKey: null,
      siteUrl: null,
    };
  }
}

export async function getHealth(): Promise<HealthResponse> {
  return callResolver<HealthResponse>('getHealth');
}

export async function getSeedStatus(): Promise<{ seeded: boolean; seedStatus: SeedStatusRecord | null }> {
  return callResolver<{ seeded: boolean; seedStatus: SeedStatusRecord | null }>('getSeedStatus');
}

export async function triggerSeedDemo(options: {
  force?: boolean;
  cohort?: 'COHORT_A' | 'COHORT_B';
  projectKey?: string;
  createJiraIssue?: boolean;
} = {}): Promise<{ status: string; cohort?: 'COHORT_A' | 'COHORT_B'; queuedJobId: string }> {
  const raw = await invoke<{ status: string; cohort?: 'COHORT_A' | 'COHORT_B'; queuedJobId: string }>(
    'triggerSeedDemo',
    options,
  );
  return unwrapInvokeResponse<{ status: string; cohort?: 'COHORT_A' | 'COHORT_B'; queuedJobId: string }>(raw);
}

export async function triggerResetDemo(): Promise<{ status: string; queuedJobId: string }> {
  const raw = await invoke<{ status: string; queuedJobId: string }>(
    'triggerResetDemo',
  );
  return unwrapInvokeResponse<{ status: string; queuedJobId: string }>(raw);
}

export async function waitForSeedOrReset(options: {
  targetSeeded: boolean;
  previousSeededAt?: string | null;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<{ completed: boolean; seedStatus: SeedStatusRecord | null }> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const intervalMs = options.intervalMs ?? 700;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    const status = await getSeedStatus();
    if (options.targetSeeded) {
      const updated =
        !options.previousSeededAt ||
        (status.seedStatus?.seededAt && status.seedStatus.seededAt !== options.previousSeededAt);
      if (status.seeded && updated) {
        return { completed: true, seedStatus: status.seedStatus };
      }
    } else if (!status.seeded) {
      return { completed: true, seedStatus: status.seedStatus };
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  const finalStatus = await getSeedStatus();
  return {
    completed: options.targetSeeded ? finalStatus.seeded : !finalStatus.seeded,
    seedStatus: finalStatus.seedStatus,
  };
}

export async function getWorkspaceSnapshot(): Promise<{
  ok: true;
  seeded: boolean;
  seedStatus: SeedStatusRecord | null;
  snapshot: FullComplianceSnapshot;
}> {
  return callResolver('getWorkspaceSnapshot');
}

export async function submitQcRun(payload: {
  assayCode: string;
  l1Value: number;
  l2Value: number;
  l3Value?: number | null;
  runTimestamp?: string;
  reagentLotId?: string;
  correctiveActionCode?: CorrectiveActionCode | null;
  correctiveNote?: string | null;
}): Promise<SubmitQcRunResponse> {
  const raw = await invoke<SubmitQcRunResponse>('submitQcRun', withSessionToken(payload));
  const res = unwrapInvokeResponse<SubmitQcRunResponse>(raw) as SubmitQcRunResponse & {
    message?: string;
  };
  if (res.ok === false && !res.run && typeof res.message === 'string') {
    throw new ResolverInvokeError(res.errorCode ?? 'RESOLVER_ERROR', res.message);
  }
  return res;
}

export async function logCorrectiveAction(payload: {
  assayCode: string;
  actionCode: CorrectiveActionCode;
  note: string;
}): Promise<{ ok: true; assay: LabAssayRecord; marker: PendingCorrectiveActionMarker }> {
  return callResolver('logCorrectiveAction', payload);
}

export async function switchGoalPack(payload: {
  assayCode: string;
  goalPack: QualityGoalPackId;
}): Promise<{ ok: true; assay: LabAssayRecord; sigmaEvaluation: SigmaEvaluationResult }> {
  return callResolver('switchGoalPack', payload);
}

export async function switchRuleMode(payload: {
  assayCode: string;
  ruleMode: RuleMode;
}): Promise<{ ok: true; assay: LabAssayRecord }> {
  return callResolver('switchRuleMode', payload);
}

export async function createControlLimitVersion(payload: {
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
}): Promise<{
  ok: true;
  limitVersion: QcControlLimitVersionRecord;
  controlLot: QcControlLotRecord;
}> {
  return callResolver('createControlLimitVersion', payload);
}

export async function downloadCsvTemplate(): Promise<{
  ok: true;
  filename: string;
  content: string;
}> {
  return callResolver('downloadCsvTemplate');
}

export async function importCsvIqc(payload: {
  assayCode: string;
  csvText: string;
}): Promise<ImportCsvIqcResponse> {
  const raw = await invoke<ImportCsvIqcResponse>('importCsvIqc', withSessionToken(payload));
  const res = unwrapInvokeResponse<ImportCsvIqcResponse>(raw);
  const resRec = res as unknown as Record<string, unknown>;
  if (resRec.ok === false && !('imported' in resRec) && typeof resRec.message === 'string') {
    throw new ResolverInvokeError(
      typeof resRec.errorCode === 'string' ? resRec.errorCode : 'RESOLVER_ERROR',
      resRec.message,
    );
  }
  return res;
}

export async function verifyCandidateLot(payload: {
  assayCode: string;
  candidateLotNumber: string;
  supplier?: string;
  storageUnitId?: string;
  expiryDate?: string;
  pairedSamples: Array<{ accessionToken: string; oldValue: number; newValue: number }>;
}): Promise<VerifyCandidateLotResponse> {
  return callResolver('verifyCandidateLot', payload);
}

export async function quarantineReagentLot(payload: {
  lotId: string;
  reason?: string;
}): Promise<{ ok: true; lot: ReagentLotRecord; capa: CapaRecord; jiraIssueCreated: boolean }> {
  return callResolver('quarantineReagentLot', payload);
}

export async function getCapaPanelData(payload: { issueKey?: string } = {}): Promise<CapaPanelDataResponse> {
  return callResolver('getCapaPanelData', payload);
}

export async function updateCapaInvestigation(payload: {
  jiraIssueKey: string;
  rootCause?: string | null;
  correctiveAction?: string | null;
  aggregateSpecimenCount?: number;
  lookbackCompleted?: boolean;
  signOff?: boolean;
}): Promise<{ ok: true; capa: CapaRecord; gate: CapaGateResult }> {
  return callResolver('updateCapaInvestigation', payload);
}

export async function adjudicateLookback(payload: {
  jiraIssueKey: string;
  accessionToken: string;
  originalValue?: number;
  retestValue: number;
  method?: RcvMethod;
  markClinicianNotified?: boolean;
}): Promise<{
  ok: true;
  specimen: CapaLookbackSpecimenRecord;
  capa: CapaRecord;
  gate: CapaGateResult;
}> {
  return callResolver('adjudicateLookback', payload);
}

export async function recordPtEvent(payload: {
  assayCode: string;
  providerName: string;
  eventCode: string;
  eventDate: string;
  scorePct: number;
  attestationSigned?: boolean;
}): Promise<{
  ok: true;
  event: PtEventRecord;
  streak: PtStreakEvaluation;
  requiresBiannualAlternativeCheck: boolean;
  alternativeSchedule: AlternativeAccuracySchedule;
  createdCapa: CapaRecord | null;
}> {
  return callResolver('recordPtEvent', payload);
}

export async function recordEnvReading(payload: {
  storageUnitId: string;
  unitName: string;
  unitType: StorageUnitType;
  minLimitC: number;
  maxLimitC: number;
  recordedMinC: number;
  recordedMaxC: number;
  recordedCurrC: number;
  durationMinutes?: number;
}): Promise<{
  ok: true;
  log: EnvSensorLogRecord;
  quarantinedCount: number;
  createdCapa: CapaRecord | null;
}> {
  return callResolver('recordEnvReading', payload);
}

export async function recordStaffCompetency(payload: {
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
}): Promise<{
  ok: true;
  record: StaffCompetencyRecord;
  evaluation: StaffCompetencyEvaluation;
}> {
  return callResolver('recordStaffCompetency', payload);
}

export async function verifyAuditChainNow(): Promise<{
  ok: true;
  verification: AuditChainVerificationResult;
  count: number;
}> {
  return callResolver('verifyAuditChainNow');
}

export async function getEvidencePack(payload: {
  jiraIssueKey?: string;
} = {}): Promise<{ ok: true; pack: CapaEvidencePack }> {
  return callResolver('getEvidencePack', payload);
}

export async function publishCapaToConfluence(payload: {
  jiraIssueKey: string;
  spaceKey?: string;
}): Promise<PublishCapaToConfluenceResponse> {
  return callResolver('publishCapaToConfluence', payload);
}

export async function getTeamOwnership(payload: {
  projectKey?: string;
  forceFallback?: boolean;
} = {}): Promise<SpaceOwnershipResult> {
  return callResolver('getTeamOwnership', payload);
}

export async function launchRovoDirector(prompt: string): Promise<{ opened: boolean; reason?: string }> {
  try {
    if (typeof rovo?.isEnabled !== 'function' || typeof rovo?.open !== 'function') {
      return { opened: false, reason: 'Rovo bridge is unavailable in this host surface.' };
    }
    const enabled = await rovo.isEnabled();
    if (!enabled) {
      return { opened: false, reason: 'Rovo Chat is not enabled on this site or workspace.' };
    }
    await rovo.open({
      type: 'forge',
      agentKey: 'labvigil-qa-director',
      agentName: 'LabVigil QA Director',
      prompt,
    });
    return { opened: true };
  } catch (error) {
    return {
      opened: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function isSyntheticCapaIssue(jiraIssueId?: string | null): boolean {
  return !jiraIssueId || jiraIssueId.startsWith('synthetic-');
}

export async function openJiraIssue(
  issueKey: string,
  siteUrl?: string | null,
): Promise<boolean> {
  const safeKey = issueKey.trim();
  if (!safeKey) {
    return false;
  }

  try {
    if (typeof router?.open === 'function') {
      await router.open({ target: NavigationTarget.Issue, issueKey: safeKey });
      return true;
    }
  } catch {
    // Fall through to relative Jira browse route
  }

  const browsePath = `/browse/${encodeURIComponent(safeKey)}`;
  try {
    if (typeof router?.open === 'function') {
      await router.open(browsePath);
      return true;
    }
  } catch {
    // Fall through to direct window.open if siteUrl is available
  }

  const globalOpen = (
    globalThis as {
      open?: (url?: string, target?: string, features?: string) => unknown;
    }
  ).open;
  if (siteUrl && typeof globalOpen === 'function') {
    globalOpen(
      `${siteUrl.replace(/\/$/, '')}${browsePath}`,
      '_blank',
      'noopener,noreferrer',
    );
    return true;
  }

  return false;
}

