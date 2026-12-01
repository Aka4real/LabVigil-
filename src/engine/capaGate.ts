import { scanPayloadForPhi } from './phiGuard';
import { EvaluatedLookbackAccession, summarizeLookbackReview } from './rcvLookback';

export type CapaSourceType =
  | 'WESTGARD_REJECT'
  | 'PT_FAIL'
  | 'LOT_DRIFT'
  | 'TEMP_EXCURSION'
  | 'COMP_LAPSE';

export interface CapaGateChecklistItem {
  readonly id: 'RCA_AND_ACTION' | 'REPEAT_QC_EFFECTIVENESS' | 'PATIENT_IMPACT_LOOKBACK' | 'SUPERVISORY_SIGNOFF' | 'ZERO_PHI_PERIMETER';
  readonly label: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly citation: string;
}

export interface CapaGateInput {
  jiraIssueKey: string;
  sourceType: CapaSourceType;
  rootCause?: string | null;
  correctiveAction?: string | null;
  repeatQcVerified: boolean;
  repeatQcRunId?: string | null;
  lookbackCompleted: boolean;
  aggregateSpecimenCount?: number | null;
  lookbackAccessions?: readonly Pick<
    EvaluatedLookbackAccession,
    'accessionToken' | 'exceedsRcv' | 'disposition' | 'clinicianNotifiedAt'
  >[];
  reviewerAccountId?: string | null;
  reviewerSignedAt?: string | null;
}

export interface CapaGateResult {
  allowed: boolean;
  jiraIssueKey: string;
  checklist: CapaGateChecklistItem[];
  missingRequirements: string[];
  errorMessage?: string;
}

const DISMISSIVE_ROOT_CAUSE_PATTERNS: readonly RegExp[] = [
  /^\s*clerical\s+error\.?\s*$/i,
  /^\s*human\s+error\.?\s*$/i,
  /^\s*user\s+error\.?\s*$/i,
  /^\s*operator\s+error\.?\s*$/i,
  /^\s*typo\.?\s*$/i,
  /^\s*mistake\.?\s*$/i,
  /^\s*n\/?a\.?\s*$/i,
  /^\s*none\.?\s*$/i,
  /^\s*unknown\.?\s*$/i,
];

const MIN_SUBSTANTIVE_LENGTH = 12;

export function isSubstantiveRootCause(rootCause: string | null | undefined): {
  valid: boolean;
  reason?: string;
} {
  if (!rootCause || !rootCause.trim()) {
    return { valid: false, reason: 'Root cause documentation is missing.' };
  }
  const trimmed = rootCause.trim();
  for (const pattern of DISMISSIVE_ROOT_CAUSE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        valid: false,
        reason: `Bare "${trimmed}" is rejected without documented root-cause investigation (ISO 15189:2022 Clause 8.7).`,
      };
    }
  }
  if (trimmed.length < MIN_SUBSTANTIVE_LENGTH) {
    return {
      valid: false,
      reason: `Root cause must provide a substantive explanation (at least ${MIN_SUBSTANTIVE_LENGTH} characters).`,
    };
  }
  return { valid: true };
}

/**
 * Shared deterministic 4-prerequisite CAPA Release Gate invoked by BOTH:
 * 1. Native `jira:workflowValidator` (`workflow-gate-fn`)
 * 2. In-App Pre-Flight Closure Gate
 *
 * Blocks premature CAPA closure until:
 * 1. Substantive root cause & corrective action documented (rejecting bare "clerical error")
 * 2. Post-intervention acceptable recovery QC verified
 * 3. Bracketed patient-impact lookback documented (aggregate count + zero PENDING_RETEST + clinician notice for RCV breaches)
 * 4. Authorized supervisory sign-off (`reviewerAccountId` + timestamp)
 * Plus Zero-PHI Safe Harbor verification on text fields.
 */
export function evaluateCapaGate(input: CapaGateInput): CapaGateResult {
  const checklist: CapaGateChecklistItem[] = [];
  const missingRequirements: string[] = [];

  // 0. Zero-PHI perimeter guard
  const phiCheck = scanPayloadForPhi(
    { rootCause: input.rootCause ?? '', correctiveAction: input.correctiveAction ?? '' },
    `capa.${input.jiraIssueKey}`,
  );
  if (!phiCheck.safe) {
    checklist.push({
      id: 'ZERO_PHI_PERIMETER',
      label: 'Zero-PHI Safe Harbor Compliance',
      passed: false,
      detail: phiCheck.message,
      citation: '45 CFR 164.514(b)(2) Zero-PHI Perimeter',
    });
    missingRequirements.push(phiCheck.message);
  }

  // 1. Substantive Root Cause & Corrective Action
  const rcaCheck = isSubstantiveRootCause(input.rootCause);
  const actionTrimmed = (input.correctiveAction ?? '').trim();
  const actionValid = actionTrimmed.length >= MIN_SUBSTANTIVE_LENGTH;
  const rcaAndActionPassed = rcaCheck.valid && actionValid;
  const rcaDetail = rcaAndActionPassed
    ? 'Substantive root cause and corrective action documented.'
    : !rcaCheck.valid
      ? rcaCheck.reason!
      : `Corrective action must be documented (at least ${MIN_SUBSTANTIVE_LENGTH} characters).`;

  checklist.push({
    id: 'RCA_AND_ACTION',
    label: 'Documented Root Cause & Corrective Action',
    passed: rcaAndActionPassed,
    detail: rcaDetail,
    citation: 'ISO 15189:2022 Clause 8.7 & 42 CFR 493.1282',
  });
  if (!rcaAndActionPassed) {
    missingRequirements.push(rcaDetail);
  }

  // 2. Post-Intervention Repeat QC Effectiveness Check
  const requiresRunId = input.sourceType === 'WESTGARD_REJECT';
  const hasRunId = typeof input.repeatQcRunId === 'string' && input.repeatQcRunId.trim().length > 0;
  const repeatQcPassed = input.repeatQcVerified && (!requiresRunId || hasRunId);
  const repeatQcDetail = repeatQcPassed
    ? 'Post-intervention acceptable recovery QC verified.'
    : !input.repeatQcVerified
      ? 'Post-intervention acceptable repeat QC effectiveness check has not been verified.'
      : 'Verified recovery QC run ID (`repeatQcRunId`) must be linked for Westgard CAPAs.';

  checklist.push({
    id: 'REPEAT_QC_EFFECTIVENESS',
    label: 'Post-Action Recovery QC Effectiveness',
    passed: repeatQcPassed,
    detail: repeatQcDetail,
    citation: '42 CFR 493.1256(d) & ISO 15189:2022 Clause 7.3.7.2',
  });
  if (!repeatQcPassed) {
    missingRequirements.push(repeatQcDetail);
  }

  // 3. Bracketed Patient-Impact Lookback Review
  const lookbackSummary = summarizeLookbackReview(
    input.aggregateSpecimenCount,
    input.lookbackAccessions ?? [],
  );
  const lookbackPassed = input.lookbackCompleted && lookbackSummary.lookbackComplete;
  const lookbackDetail = lookbackPassed
    ? `Bracketed patient-impact lookback documented (${lookbackSummary.aggregateSpecimenCount} specimens in bracket; ${lookbackSummary.accessionPairsEvaluated} accession pairs adjudicated).`
    : !input.lookbackCompleted
      ? 'Bracketed patient-impact lookback review is not marked complete.'
      : lookbackSummary.blockingReasons.join(' ');

  checklist.push({
    id: 'PATIENT_IMPACT_LOOKBACK',
    label: 'Bracketed Patient-Impact Lookback Review',
    passed: lookbackPassed,
    detail: lookbackDetail,
    citation: '42 CFR 493.1282(b)(2) & 42 CFR 493.1291(k)',
  });
  if (!lookbackPassed) {
    missingRequirements.push(lookbackDetail);
  }

  // 4. Authorized Supervisory Sign-Off
  const hasReviewer =
    typeof input.reviewerAccountId === 'string' && input.reviewerAccountId.trim().length > 0;
  const hasValidSignTs =
    typeof input.reviewerSignedAt === 'string' &&
    input.reviewerSignedAt.trim().length > 0 &&
    !Number.isNaN(Date.parse(input.reviewerSignedAt));
  const signoffPassed = hasReviewer && hasValidSignTs;
  const signoffDetail = signoffPassed
    ? `Supervisory sign-off recorded by ${input.reviewerAccountId} at ${input.reviewerSignedAt}.`
    : 'Authorized supervisory sign-off (reviewer account ID and valid timestamp) is required.';

  checklist.push({
    id: 'SUPERVISORY_SIGNOFF',
    label: 'Authorized Supervisory Sign-Off',
    passed: signoffPassed,
    detail: signoffDetail,
    citation: '42 CFR 493.1451 & ISO 15189:2022 Clause 7.5',
  });
  if (!signoffPassed) {
    missingRequirements.push(signoffDetail);
  }

  const allowed = missingRequirements.length === 0;
  return {
    allowed,
    jiraIssueKey: input.jiraIssueKey,
    checklist,
    missingRequirements,
    errorMessage: allowed
      ? undefined
      : `LabVigil CAPA Release Gate blocked closure of ${input.jiraIssueKey}: ${missingRequirements.join(' | ')}`,
  };
}
