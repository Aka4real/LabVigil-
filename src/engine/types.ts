/**
 * Pure domain types for LabVigil Core (`src/engine/`).
 * Strictly zero `@forge/*` imports so the clinical engine remains portable
 * across Forge and standalone commercial SaaS deployments.
 */

export type ControlLevelNo = 1 | 2 | 3;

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

export type RuleMode = 'CLASSIC_MULTIRULE' | 'WESTGARD_SIGMA';

export type ControlStatsSource = 'LAB_20PT' | 'MFR_UNVERIFIED';

export type AssayLockStatus = 'IN_CONTROL' | 'OUT_OF_CONTROL' | 'LOT_DRIFT_HOLD';

export type QcVerdict = 'ACCEPT' | 'WARNING' | 'REJECT' | 'BLOCKED_REPEAT';

export type ErrorClass = 'RANDOM' | 'SYSTEMATIC' | 'BOTH' | null;

export type CorrectiveActionCode =
  | 'RECALIBRATED'
  | 'NEW_QC_VIAL'
  | 'NEW_REAGENT_LOT'
  | 'PROBE_MAINTENANCE'
  | 'CONTROL_RECONSTITUTED';

export const VALID_CORRECTIVE_ACTION_CODES: readonly CorrectiveActionCode[] = [
  'RECALIBRATED',
  'NEW_QC_VIAL',
  'NEW_REAGENT_LOT',
  'PROBE_MAINTENANCE',
  'CONTROL_RECONSTITUTED',
] as const;

export const REPEAT_QC_BLOCKED_CODE = 'REPEAT_QC_BLOCKED' as const;

export interface ControlLimitVersion {
  id: string;
  controlLotId: string;
  assayId: string;
  levelNo: ControlLevelNo;
  targetMean: number;
  targetSd: number;
  statsSource: ControlStatsSource;
  baselineN: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface QcObservation {
  levelNo: ControlLevelNo;
  value: number;
  limitVersionId?: string;
  controlLotId?: string;
}

export interface EvaluatedObservation {
  levelNo: ControlLevelNo;
  value: number;
  zScore: number;
  targetMean: number;
  targetSd: number;
  limitVersionId: string;
  controlLotId: string;
  statsSource: ControlStatsSource;
}

export interface HistoricalObservation {
  levelNo: ControlLevelNo;
  zScore: number;
  value?: number;
  limitVersionId?: string;
}

export interface HistoricalQcRun {
  runSeq: number;
  runTimestamp: string;
  observations: readonly HistoricalObservation[];
  verdict: QcVerdict;
  reagentLotId?: string;
  policyVersion?: string;
  correctiveActionCode?: CorrectiveActionCode | null;
}

export interface WestgardPolicyConfig {
  mode: RuleMode;
  policyVersion: string;
  controlLevels: 2 | 3;
  activeRules: readonly WestgardRuleKey[];
  warningRules?: readonly WestgardRuleKey[];
}

export interface CorrectiveActionInput {
  code: CorrectiveActionCode;
  note?: string;
  loggedAt?: string;
}

export interface QcRunEvaluationInput {
  assayId: string;
  assayCode?: string;
  runSeq: number;
  runTimestamp: string;
  reagentLotId?: string;
  currentLockStatus: AssayLockStatus;
  observations: readonly QcObservation[];
  limitVersions: readonly ControlLimitVersion[];
  history: readonly HistoricalQcRun[];
  policy: WestgardPolicyConfig;
  correctiveAction?: CorrectiveActionInput | null;
}

export interface WestgardRuleFinding {
  rule: WestgardRuleKey;
  severity: 'WARNING' | 'REJECT';
  errorClass: 'RANDOM' | 'SYSTEMATIC';
  scope: 'WITHIN_RUN' | 'CROSS_RUN' | 'ACROSS_LEVELS';
  affectedLevels: ControlLevelNo[];
  message: string;
}

export interface QcRunEvaluationResult {
  verdict: QcVerdict;
  errorCode: typeof REPEAT_QC_BLOCKED_CODE | null;
  nextLockStatus: AssayLockStatus;
  unlockedByCorrectiveAction: boolean;
  policyVersion: string;
  evaluatedObservations: EvaluatedObservation[];
  warnings: WestgardRuleFinding[];
  rejections: WestgardRuleFinding[];
  violatedRules: WestgardRuleKey[];
  errorClass: ErrorClass;
  unverifiedStatsNotice: boolean;
  explanation: string;
}

export type QualityGoalPackId = 'CLIA_2025' | 'CAP_NGSP' | 'CUSTOM_EFLM';

export type TeaToleranceSpec =
  | {
      kind: 'PERCENT';
      valuePct: number;
      citation: string;
    }
  | {
      kind: 'FIXED';
      absoluteTolerance: number;
      decisionConcentration: number;
      unit: string;
      citation: string;
    };

export type SigmaGrade = 'WORLD_CLASS' | 'EXCELLENT' | 'GOOD' | 'MARGINAL' | 'UNACCEPTABLE';

export type QgiDiagnosis = 'IMPRECISION' | 'IMPRECISION_AND_INACCURACY' | 'INACCURACY_BIAS';

export interface SigmaEvaluationInput {
  assayCode?: string;
  goalPack: QualityGoalPackId;
  tolerance: TeaToleranceSpec;
  biasPct: number;
  cvPct: number;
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
  recommendedRules2Level: readonly WestgardRuleKey[];
  recommendedRules3Level: readonly WestgardRuleKey[];
  controlSchemeGuidance: string;
  maxRunSizeGuidance: number | null;
  citation: string;
}

export const PHI_GUARD_BLOCKED_CODE = 'PHI_GUARD_BLOCKED' as const;

export type HipaaIdentifierCategory =
  | 'NAME'
  | 'GEOGRAPHIC_SUBDIVISION'
  | 'DATE_DOB'
  | 'TELEPHONE'
  | 'FAX'
  | 'EMAIL'
  | 'SSN'
  | 'MRN'
  | 'HEALTH_PLAN_BENEFICIARY'
  | 'ACCOUNT_NUMBER'
  | 'CERTIFICATE_LICENSE'
  | 'VEHICLE_IDENTIFIER'
  | 'DEVICE_SERIAL_PATIENT'
  | 'WEB_URL'
  | 'IP_ADDRESS'
  | 'BIOMETRIC_IDENTIFIER'
  | 'FULL_FACE_PHOTO'
  | 'OTHER_UNIQUE_IDENTIFIER';

export interface PhiFinding {
  category: HipaaIdentifierCategory;
  ruleId: string;
  field: string;
  redactedMatch: string;
  citation: string;
}

export interface PhiScanResult {
  safe: boolean;
  errorCode: typeof PHI_GUARD_BLOCKED_CODE | null;
  findings: PhiFinding[];
  message: string;
}

export interface UntrustedRovoEnvelope {
  untrustedDataOnly: true;
  source: string;
  instructionBoundary: string;
  text: string;
}
