export type QualityGoalPackId = 'CLIA_2025' | 'CAP_NGSP' | 'CUSTOM_EFLM';

export type AssayLockStatus = 'IN_CONTROL' | 'OUT_OF_CONTROL' | 'LOT_DRIFT_HOLD';

export type ControlStatsSource = 'LAB_20PT' | 'MFR_UNVERIFIED';

export type ControlLevelNo = 1 | 2 | 3;

export type RuleMode = 'CLASSIC_MULTIRULE' | 'WESTGARD_SIGMA';

export type QcVerdict = 'ACCEPT' | 'WARNING' | 'REJECT' | 'BLOCKED_REPEAT';

export type ErrorClass = 'RANDOM' | 'SYSTEMATIC' | 'BOTH' | null;

export type CorrectiveActionCode =
  | 'NEW_QC_VIAL'
  | 'RECALIBRATED'
  | 'NEW_REAGENT_LOT'
  | 'PROBE_MAINTENANCE'
  | 'CONTROL_RECONSTITUTED';

export type WestgardRuleKey =
  | '1_2s'
  | '1_3s'
  | 'R_4s'
  | '2_2s'
  | '2of3_2s'
  | '4_1s'
  | '3_1s'
  | '6_x'
  | '8_x'
  | '9_x'
  | '10_x'
  | '12_x';

export type SigmaGrade = 'WORLD_CLASS' | 'EXCELLENT' | 'GOOD' | 'MARGINAL' | 'UNACCEPTABLE';

export type QgiDiagnosis = 'IMPRECISION' | 'IMPRECISION_AND_INACCURACY' | 'INACCURACY_BIAS';

export type ReagentLotStatus =
  | 'PENDING_VERIFICATION'
  | 'ACTIVE'
  | 'RETIRED'
  | 'QUARANTINED_DRIFT'
  | 'QUARANTINED_TEMP';

export type PtGradingStatus = 'SATISFACTORY' | 'UNSATISFACTORY' | 'UNGRADED' | 'LATE';

export type StorageUnitType = 'FRIDGE_2_8' | 'FREEZER_M20' | 'FREEZER_M70' | 'AMBIENT';

export type StaffRoleType = 'MLS' | 'MLT' | 'POCT_RN_BSN' | 'TECH_SUPERVISOR' | 'PPM_PROVIDER';

export type CompetencyCycleType = 'YEAR1_6MO' | 'YEAR1_12MO' | 'ANNUAL' | 'NEW_METHOD';

export type StaffAuthStatus = 'AUTHORIZED' | 'DUE_SOON' | 'OVERDUE_HOLD';

export type CapaSourceType =
  | 'WESTGARD_REJECT'
  | 'PT_FAIL'
  | 'LOT_DRIFT'
  | 'TEMP_EXCURSION'
  | 'COMP_LAPSE';

export type LookbackDisposition =
  | 'PENDING_RETEST'
  | 'NO_IMPACT'
  | 'CORRECTED_REPORT_REQUIRED'
  | 'CORRECTED_REPORT_ISSUED';

export type RcvMethod = 'SYMMETRIC' | 'LOG_NORMAL';

export type MainTabKey =
  | 'today'
  | 'overview'
  | 'lots'
  | 'stock'
  | 'calibrations'
  | 'tickets'
  | 'capa'
  | 'reviews'
  | 'director'
  | 'readiness'
  | 'setup'
  | 'people'
  | 'audit'
  | 'platform';

export interface ForgeViewContext {
  moduleKey: string;
  accountId: string | null;
  projectKey: string | null;
  issueKey: string | null;
  siteUrl: string | null;
}

export interface SeedStatusRecord {
  seeded: boolean;
  cohort?: 'COHORT_A' | 'COHORT_B';
  datasetVersion: string;
  seededAt: string;
  durationMs: number;
  jiraIssueKey: string;
  jiraIssueId: string;
  jiraIssueCreated: boolean;
  auditChainStatus: 'CHAIN_INTACT' | 'CHAIN_TAMPERED' | 'EMPTY';
  counts: Record<string, number>;
}

export interface HealthResponse {
  status: string;
  schemaVersion: string;
  schemaReady: boolean;
  seeded: boolean;
  seedStatus: SeedStatusRecord | null;
}

export interface WestgardRuleFinding {
  rule: WestgardRuleKey;
  severity: 'WARNING' | 'REJECT';
  errorClass: 'RANDOM' | 'SYSTEMATIC';
  scope: 'WITHIN_RUN' | 'CROSS_RUN' | 'ACROSS_LEVELS';
  affectedLevels: ControlLevelNo[];
  message: string;
}

export interface LabAssayRecord {
  id: string;
  code: string;
  name: string;
  department: string;
  analyzerId: string;
  isPoct: boolean;
  deliveryPoint: string | null;
  goalPack: QualityGoalPackId;
  teaPct: number;
  biasPct: number;
  cvPct: number;
  cviPct: number | null;
  sigmaScore: number | null;
  qgiScore: number | null;
  ruleMode: RuleMode;
  activeRules: WestgardRuleKey[];
  policyVersion: string;
  controlLevels: 2 | 3;
  ep26Exempt: boolean;
  lockStatus: AssayLockStatus;
  version: number;
  updatedAt: string;
}

export interface SigmaEvaluationResult {
  goalPack: QualityGoalPackId;
  teaPct: number;
  biasPct: number;
  cvPct: number;
  sigma: number;
  grade: SigmaGrade;
  qgi: number | null;
  qgiDiagnosis: QgiDiagnosis | null;
  qgiGuidance: string | null;
  recommendedRules2Level: WestgardRuleKey[];
  recommendedRules3Level: WestgardRuleKey[];
  controlSchemeGuidance: string;
  maxRunSizeGuidance: number | null;
  citation: string;
}

export interface QcControlLotRecord {
  id: string;
  assayId: string;
  materialName: string;
  manufacturer: string;
  levelNo: ControlLevelNo;
  lotNumber: string;
  receivedDate: string;
  expiryDate: string;
  activeFrom: string;
  activeTo: string | null;
  isActive: boolean;
}

export interface QcControlLimitVersionRecord {
  id: string;
  controlLotId: string;
  assayId: string;
  levelNo: ControlLevelNo;
  targetMean: number;
  targetSd: number;
  statsSource: ControlStatsSource;
  baselineN: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface QcRunRecord {
  id: string;
  assayId: string;
  reagentLotId: string;
  controlLotL1Id: string;
  controlLotL2Id: string;
  limitVersionL1Id: string;
  limitVersionL2Id: string;
  policyVersion: string;
  runSeq: number;
  runTimestamp: string;
  operatorAccountId: string;
  l1Value: number;
  l1Z: number;
  l2Value: number;
  l2Z: number;
  l3Value: number | null;
  l3Z: number | null;
  verdict: QcVerdict;
  warnings: WestgardRuleFinding[];
  rejections: WestgardRuleFinding[];
  errorClass: ErrorClass;
  correctiveActionCode: CorrectiveActionCode | null;
  correctiveNote: string | null;
  linkedCapaKey: string | null;
}

export interface PendingCorrectiveActionMarker {
  actionCode: CorrectiveActionCode;
  note: string;
  loggedAt: string;
  loggedBy: string;
}

export interface ReagentLotRecord {
  id: string;
  assayId: string;
  lotNumber: string;
  supplier: string;
  sequenceOrder: number;
  storageUnitId: string;
  introducedAt: string;
  retiredAt: string | null;
  expiryDate: string;
  status: ReagentLotStatus;
  pairwiseBiasPct: number;
  cumulativeDriftPct: number;
}

export interface EvaluatedEp26Pair {
  accessionToken: string;
  oldValue: number;
  newValue: number;
  pctDiff: number;
}

export interface ReagentLtlvStudyRecord {
  id: string;
  assayId: string;
  currentLotId: string;
  candidateLotId: string;
  criticalDiffPct: number;
  rejectionLimitPct: number;
  sampleCount: number;
  pairedSamples: EvaluatedEp26Pair[];
  meanBiasPct: number;
  cumulativeDriftPct: number;
  pairwisePass: boolean;
  cumulativePass: boolean;
  evaluatedAt: string;
}

export interface PtEventRecord {
  id: string;
  assayId: string;
  providerName: string;
  eventCode: string;
  eventDate: string;
  scorePct: number;
  passThresholdPct: number;
  gradingStatus: PtGradingStatus;
  attestationSigned: boolean;
  unsuccessfulStreakFlag: boolean;
  linkedCapaKey: string | null;
  retentionUntil: string;
}

export interface PtStreakEvaluation {
  analyteCode: string;
  eventsEvaluated: number;
  unsatisfactoryInLast3: number;
  consecutiveUnsatisfactory: boolean;
  unsuccessfulPtEscalation: boolean;
  requiresCapa: boolean;
  citation: string;
  summary: string;
}

export interface PoctComparabilityResult {
  deviceId: string;
  assayCode: string;
  sampleCount: number;
  meanAbsDiffPct: number;
  maxObservedDiffPct: number;
  comparable: boolean;
  citation: string;
}

export interface Iso15189AnnexAClause {
  clause: 'A.2' | 'A.3' | 'A.4';
  title: string;
  mandate: string;
}

export interface EnvSensorLogRecord {
  id: string;
  storageUnitId: string;
  unitName: string;
  unitType: StorageUnitType;
  minLimitC: number;
  maxLimitC: number;
  recordedMinC: number;
  recordedMaxC: number;
  recordedCurrC: number;
  excursionFlag: boolean;
  durationMinutes: number;
  loggedAt: string;
  linkedCapaKey: string | null;
}

export interface StaffCompetencyRecord {
  id: string;
  staffCode: string;
  staffDisplayName: string;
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
  dueDate: string;
  completedDate: string | null;
  authStatus: StaffAuthStatus;
}

export interface StaffCompetencyEvaluation {
  staffCode: string;
  roleType: StaffRoleType;
  requiredElementCount: 5 | 6;
  completedElementCount: number;
  missingElements: string[];
  computedDueDate: string;
  daysUntilDue: number;
  trainingPrecedesTesting: boolean;
  bsnPoctEligible: boolean;
  virtualObsPermitted: boolean;
  iso15189AnnexAClauses: Iso15189AnnexAClause[];
  authStatus: StaffAuthStatus;
  blockingReasons: string[];
  citation: string;
}

export interface CapaRecord {
  id: string;
  jiraIssueKey: string;
  jiraIssueId: string;
  sourceType: CapaSourceType;
  assayId: string | null;
  triggeringRunId: string | null;
  isoClause: string;
  cliaCitation: string;
  bracketStartTs: string | null;
  bracketEndTs: string | null;
  aggregateSpecimenCount: number;
  suspectedFactors: string[];
  rootCause: string | null;
  correctiveAction: string | null;
  repeatQcRunId: string | null;
  repeatQcVerified: boolean;
  lookbackCompleted: boolean;
  reviewerAccountId: string | null;
  reviewerSignedAt: string | null;
  confluencePageUrl: string | null;
  gateReady: boolean;
  retentionUntil: string;
  version: number;
  createdAt: string;
}

export interface CapaLookbackSpecimenRecord {
  id: string;
  capaId: string;
  accessionToken: string;
  originalValue: number;
  retestValue: number | null;
  pctShift: number | null;
  rcvThresholdPct: number;
  exceedsRcv: boolean;
  disposition: LookbackDisposition;
  clinicianNotifiedAt: string | null;
}

export interface CapaGateChecklistItem {
  id:
    | 'RCA_AND_ACTION'
    | 'REPEAT_QC_EFFECTIVENESS'
    | 'PATIENT_IMPACT_LOOKBACK'
    | 'SUPERVISORY_SIGNOFF'
    | 'ZERO_PHI_PERIMETER';
  label: string;
  passed: boolean;
  detail: string;
  citation: string;
}

export interface CapaGateResult {
  allowed: boolean;
  jiraIssueKey: string;
  checklist: CapaGateChecklistItem[];
  missingRequirements: string[];
  errorMessage?: string;
}

export interface AuditLedgerEntry {
  seqNo: number;
  eventId: string;
  eventTs: string;
  actorAccountId: string;
  eventType: string;
  entityRef: string;
  payloadJson: string;
  prevHash: string;
  entryHash: string;
}

export interface AuditChainVerificationResult {
  intact: boolean;
  status: 'CHAIN_INTACT' | 'CHAIN_TAMPERED' | 'EMPTY';
  verifiedCount: number;
  latestSeqNo: number;
  latestHash: string;
  brokenAtSeqNo: number | null;
  reason: string;
}

export interface Clia2025AnalyteEntry {
  code: string;
  name: string;
  section: string;
  status: 'NEWLY_REGULATED' | 'REMOVED' | 'BLOOD_BANK_100_PCT';
  citation: string;
  acceptanceCriteria: string;
}

export interface TightenedClia2025Limit {
  code: string;
  name: string;
  specialty: string;
  legacyLimit: string;
  clia2025Limit: string;
  regulatoryShift: string;
  citation: string;
}

export interface AlternativeAccuracySchedule {
  analyteCode: string;
  required: boolean;
  cadenceMonths: number;
  nextDueDate: string | null;
  citation: string;
}

export interface FullComplianceSnapshot {
  assays: LabAssayRecord[];
  goalPackComparisons: Record<string, SigmaEvaluationResult[]>;
  reagentLots: ReagentLotRecord[];
  ltlvStudiesByAssay: Record<string, ReagentLtlvStudyRecord[]>;
  controlLotsByAssay: Record<string, QcControlLotRecord[]>;
  limitVersionsByAssay: Record<string, QcControlLimitVersionRecord[]>;
  qcRunsByAssay: Record<string, QcRunRecord[]>;
  pendingCorrectiveActions: Record<string, PendingCorrectiveActionMarker | null>;
  ptEvents: PtEventRecord[];
  ptStreaks: PtStreakEvaluation[];
  poctComparability: PoctComparabilityResult;
  poctAnnexAClauses: Iso15189AnnexAClause[];
  clia2025Summary: {
    newlyRegulatedCount: number;
    removedCount: number;
    newlyRegulatedAnalytes: Clia2025AnalyteEntry[];
    removedAnalytes: Clia2025AnalyteEntry[];
    tightenedLimits: TightenedClia2025Limit[];
  };
  envLogs: EnvSensorLogRecord[];
  staffCompetencies: StaffCompetencyRecord[];
  staffEvaluations: StaffCompetencyEvaluation[];
  capas: CapaRecord[];
  lookbackByCapa: Record<string, CapaLookbackSpecimenRecord[]>;
  gateByCapaKey: Record<string, CapaGateResult>;
  auditLedger: AuditLedgerEntry[];
  auditVerification: AuditChainVerificationResult;
}

export interface SubmitQcRunResponse {
  ok: boolean;
  run: QcRunRecord;
  assay: LabAssayRecord;
  verdict: QcVerdict;
  errorCode: 'REPEAT_QC_BLOCKED' | null;
  unlockedByCorrectiveAction: boolean;
  unverifiedStatsNotice?: boolean;
  explanation: string;
  createdCapa: CapaRecord | null;
  jiraIssueCreated: boolean;
  contributingClues: string[];
}

export interface ImportCsvIqcResponse {
  ok: boolean;
  imported: boolean;
  errorCode: 'PHI_GUARD_BLOCKED' | 'CSV_VALIDATION_FAILED' | null;
  errors: Array<{ rowNumber: number; code: string; message: string }>;
  results: SubmitQcRunResponse[];
}

export interface ReagentLotVerificationResult {
  assayCode: string;
  currentLotNumber: string;
  candidateLotNumber: string;
  exempt: boolean;
  exemptionReason: string | null;
  limits: {
    teaPct: number;
    criticalDiffPct: number;
    rejectionLimitPct: number;
  };
  sampleCount: number;
  evaluatedPairs: EvaluatedEp26Pair[];
  meanPairwiseBiasPct: number;
  cumulativeDriftPct: number;
  pairwisePass: boolean;
  cumulativePass: boolean;
  verdict:
    | 'ACCEPT'
    | 'REJECT_PAIRWISE'
    | 'QUARANTINE_CUMULATIVE_DRIFT'
    | 'REJECT_BOTH'
    | 'EXEMPT_COAGULATION';
  alertCode: 'CUMULATIVE_LOT_DRIFT_ALERT' | 'PAIRWISE_LOT_DRIFT_FAIL' | null;
  recommendedLotStatus: 'ACTIVE' | 'QUARANTINED_DRIFT';
  investigationClue: string;
}

export interface VerifyCandidateLotResponse {
  ok: true;
  lot: ReagentLotRecord;
  study: ReagentLtlvStudyRecord;
  evaluation: ReagentLotVerificationResult;
}

export interface CapaPanelDataResponse {
  ok: true;
  found: boolean;
  allCapas: CapaRecord[];
  capa: CapaRecord | null;
  assay: LabAssayRecord | null;
  specimens: CapaLookbackSpecimenRecord[];
  gate: CapaGateResult | null;
  runs: QcRunRecord[];
}

export interface CapaEvidencePack {
  schemaVersion: 'labvigil.evidence.v1';
  generatedAt: string;
  jiraIssueKey: string;
  assayCode: string;
  title: string;
  regulatoryBoundaryNotice: string;
  retention: {
    category: string;
    yearsMinimum: number;
    retainUntilDate: string;
    lifetimeOfSystemRequired: boolean;
    citation: string;
  };
  gateResult: CapaGateResult;
  auditChain: AuditChainVerificationResult;
  markdown: string;
  storageXhtml: string;
  jsonPayload: Record<string, unknown>;
}

export interface PublishCapaToConfluenceResponse {
  ok: true;
  published: boolean;
  fallbackUsed: boolean;
  reason: string | null;
  pageId: string | null;
  pageUrl: string | null;
  spaceId: string | null;
  spaceKey: string | null;
  pack: CapaEvidencePack;
}

export interface TeamworkGraphTeam {
  id: string;
  displayName: string;
  description: string | null;
  profileUrl: string | null;
}

export interface TeamworkGraphWorkItem {
  id: string;
  title: string;
  statusName: string | null;
}

export interface FallbackOwnerSummary {
  accountId: string;
  displayName: string;
  role: 'PROJECT_LEAD' | 'CAPA_ASSIGNEE';
}

export interface SpaceOwnershipResult {
  ok: true;
  source: 'TEAMWORK_GRAPH' | 'JIRA_REST_FALLBACK';
  projectKey: string | null;
  spaceAri: string | null;
  teams: TeamworkGraphTeam[];
  spaceWorkItems?: TeamworkGraphWorkItem[];
  graphQueriesExecuted?: string[];
  fallbackOwners: FallbackOwnerSummary[];
  activeCapaIssueKeys: string[];
  fallbackReason: string | null;
}
