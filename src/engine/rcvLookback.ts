import { assertNoPhi } from './phiGuard';

export const CORRECTED_REPORT_REQUIRED = 'CORRECTED_REPORT_REQUIRED' as const;

export type LookbackDisposition =
  | 'PENDING_RETEST'
  | 'NO_IMPACT'
  | 'CORRECTED_REPORT_REQUIRED'
  | 'CORRECTED_REPORT_ISSUED';

export type RcvMethod = 'SYMMETRIC' | 'LOG_NORMAL';

function round2(value: number): number {
  const scaled = Math.round((value + Math.sign(value) * Number.EPSILON) * 100) / 100;
  return Object.is(scaled, -0) ? 0 : scaled;
}

export interface LogNormalRcvResult {
  cvTotalPct: number;
  sigmaT: number;
  positivePct: number;
  negativePct: number;
}

export interface BracketWindowResult {
  bracketStartTs: string;
  bracketEndTs: string;
  durationMinutes: number;
  citation: string;
}

export interface LookbackAccessionInput {
  accessionToken: string;
  originalValue: number;
  retestValue?: number | null;
  cvAPct: number;
  cvIPct: number;
  method?: RcvMethod;
  clinicianNotifiedAt?: string | null;
}

export interface EvaluatedLookbackAccession {
  accessionToken: string;
  originalValue: number;
  retestValue: number | null;
  pctShift: number | null;
  method: RcvMethod;
  rcvThresholdPct: number;
  rcvPositivePct: number;
  rcvNegativePct: number;
  exceedsRcv: boolean;
  disposition: LookbackDisposition;
  clinicianNotifiedAt: string | null;
  citation: string;
}

export interface LookbackReviewSummary {
  aggregateSpecimenCount: number;
  accessionPairsEvaluated: number;
  pendingRetestCount: number;
  exceedsRcvCount: number;
  unnotifiedCorrectedReportsCount: number;
  lookbackComplete: boolean;
  blockingReasons: string[];
}

/**
 * Computes two-sided 95% symmetric Reference Change Value:
 * `RCV_95% = sqrt(2) * 1.96 * sqrt(CV_A^2 + CV_I^2)`.
 */
export function calculateSymmetricRcv95(cvAPct: number, cvIPct: number, zScore = 1.96): number {
  if (
    !Number.isFinite(cvAPct) ||
    cvAPct < 0 ||
    !Number.isFinite(cvIPct) ||
    cvIPct < 0 ||
    (cvAPct === 0 && cvIPct === 0)
  ) {
    throw new RangeError('cvAPct and cvIPct must be non-negative finite numbers with at least one > 0.');
  }
  if (!Number.isFinite(zScore) || zScore <= 0) {
    throw new RangeError(`zScore must be a positive finite number, received ${zScore}.`);
  }
  const cvTotal = Math.sqrt(cvAPct * cvAPct + cvIPct * cvIPct);
  return round2(Math.SQRT2 * zScore * cvTotal);
}

/**
 * Computes asymmetric log-normal 95% Reference Change Value for skewed analytes
 * (e.g., enzymes, triglycerides):
 * `sigma_T = sqrt(ln((CV_T / 100)^2 + 1))`
 * `RCV_pos/neg = (exp(±1.96 * sqrt(2) * sigma_T) - 1) * 100%`.
 */
export function calculateLogNormalRcv95(
  cvAPct: number,
  cvIPct: number,
  zScore = 1.96,
): LogNormalRcvResult {
  if (
    !Number.isFinite(cvAPct) ||
    cvAPct < 0 ||
    !Number.isFinite(cvIPct) ||
    cvIPct < 0 ||
    (cvAPct === 0 && cvIPct === 0)
  ) {
    throw new RangeError('cvAPct and cvIPct must be non-negative finite numbers with at least one > 0.');
  }
  if (!Number.isFinite(zScore) || zScore <= 0) {
    throw new RangeError(`zScore must be a positive finite number, received ${zScore}.`);
  }

  const cvTotalPct = Math.sqrt(cvAPct * cvAPct + cvIPct * cvIPct);
  const ratio = cvTotalPct / 100;
  const sigmaT = Math.sqrt(Math.log(ratio * ratio + 1));
  const positivePct = round2((Math.exp(zScore * Math.SQRT2 * sigmaT) - 1) * 100);
  const negativePct = round2((Math.exp(-zScore * Math.SQRT2 * sigmaT) - 1) * 100);

  return {
    cvTotalPct: round2(cvTotalPct),
    sigmaT: Math.round(sigmaT * 1e6) / 1e6,
    positivePct,
    negativePct,
  };
}

/**
 * Computes the patient-impact QC failure bracket `[t_last_acceptable_QC, t_failed_QC]`
 * required by 42 CFR 493.1282(b)(2), ISO 15189:2022 Clause 7.3.7.2, and CLSI C24-Ed4.
 */
export function computeBracketWindow(
  lastAcceptableQcTs: string,
  failedQcTs: string,
): BracketWindowResult {
  const startMs = Date.parse(lastAcceptableQcTs);
  const endMs = Date.parse(failedQcTs);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new RangeError('Both lastAcceptableQcTs and failedQcTs must be valid ISO timestamps.');
  }
  if (endMs < startMs) {
    throw new RangeError('failedQcTs must not precede lastAcceptableQcTs.');
  }
  return {
    bracketStartTs: new Date(startMs).toISOString(),
    bracketEndTs: new Date(endMs).toISOString(),
    durationMinutes: Math.round((endMs - startMs) / 60000),
    citation: '42 CFR 493.1282(b)(2) & ISO 15189:2022 Clause 7.3.7.2',
  };
}

/**
 * Evaluates a single Zero-PHI opaque accession retest pair (`ACC-2026-0412`)
 * against 95% symmetric or log-normal RCV and determines disposition under 42 CFR 493.1291(k).
 */
export function evaluateLookbackAccession(
  input: LookbackAccessionInput,
): EvaluatedLookbackAccession {
  const token = input.accessionToken.trim();
  if (!token) {
    throw new RangeError('accessionToken is required.');
  }
  assertNoPhi(token, 'accessionToken');

  if (!Number.isFinite(input.originalValue) || input.originalValue <= 0) {
    throw new RangeError(`originalValue must be a positive finite number, received ${input.originalValue}.`);
  }

  const method: RcvMethod = input.method ?? 'SYMMETRIC';
  let rcvThresholdPct: number;
  let rcvPositivePct: number;
  let rcvNegativePct: number;

  if (method === 'LOG_NORMAL') {
    const ln = calculateLogNormalRcv95(input.cvAPct, input.cvIPct);
    rcvPositivePct = ln.positivePct;
    rcvNegativePct = ln.negativePct;
    rcvThresholdPct = ln.positivePct;
  } else {
    const sym = calculateSymmetricRcv95(input.cvAPct, input.cvIPct);
    rcvThresholdPct = sym;
    rcvPositivePct = sym;
    rcvNegativePct = -sym;
  }

  if (input.retestValue === undefined || input.retestValue === null) {
    return {
      accessionToken: token,
      originalValue: input.originalValue,
      retestValue: null,
      pctShift: null,
      method,
      rcvThresholdPct,
      rcvPositivePct,
      rcvNegativePct,
      exceedsRcv: false,
      disposition: 'PENDING_RETEST',
      clinicianNotifiedAt: null,
      citation: '42 CFR 493.1282(b)(2) — Awaiting bracketed retest',
    };
  }

  if (!Number.isFinite(input.retestValue)) {
    throw new RangeError(`retestValue must be a finite number, received ${input.retestValue}.`);
  }

  const pctShift = round2(((input.retestValue - input.originalValue) / input.originalValue) * 100);
  const exceedsRcv =
    method === 'LOG_NORMAL'
      ? pctShift > rcvPositivePct || pctShift < rcvNegativePct
      : Math.abs(pctShift) > rcvThresholdPct;

  const hasClinicianNotice =
    typeof input.clinicianNotifiedAt === 'string' &&
    input.clinicianNotifiedAt.trim().length > 0 &&
    !Number.isNaN(Date.parse(input.clinicianNotifiedAt));

  let disposition: LookbackDisposition;
  let citation: string;
  if (!exceedsRcv) {
    disposition = 'NO_IMPACT';
    citation = 'Shift within 95% RCV — No clinically significant patient impact';
  } else if (hasClinicianNotice) {
    disposition = 'CORRECTED_REPORT_ISSUED';
    citation = '42 CFR 493.1291(k) — Corrected report issued & clinician notified';
  } else {
    disposition = CORRECTED_REPORT_REQUIRED;
    citation = '42 CFR 493.1291(k) — Exceeds 95% RCV; corrected report & clinician notification required';
  }

  return {
    accessionToken: token,
    originalValue: input.originalValue,
    retestValue: input.retestValue,
    pctShift,
    method,
    rcvThresholdPct,
    rcvPositivePct,
    rcvNegativePct,
    exceedsRcv,
    disposition,
    clinicianNotifiedAt: hasClinicianNotice ? input.clinicianNotifiedAt!.trim() : null,
    citation,
  };
}

/**
 * Evaluates whether the documented bracketed patient-impact review is complete.
 * Supports BOTH aggregate specimen count review (without LIS integration) AND
 * optional de-identified opaque accession retest adjudication.
 */
export function summarizeLookbackReview(
  aggregateSpecimenCount: number | null | undefined,
  accessions: readonly Pick<
    EvaluatedLookbackAccession,
    'accessionToken' | 'exceedsRcv' | 'disposition' | 'clinicianNotifiedAt'
  >[],
): LookbackReviewSummary {
  const blockingReasons: string[] = [];

  if (
    aggregateSpecimenCount === null ||
    aggregateSpecimenCount === undefined ||
    !Number.isInteger(aggregateSpecimenCount) ||
    aggregateSpecimenCount < 0
  ) {
    blockingReasons.push('Aggregate count of specimens tested inside the QC failure bracket must be recorded (integer >= 0).');
  }

  const pendingRetestCount = accessions.filter((a) => a.disposition === 'PENDING_RETEST').length;
  if (pendingRetestCount > 0) {
    blockingReasons.push(`${pendingRetestCount} bracketed accession(s) remain in PENDING_RETEST status.`);
  }

  const exceedsRcv = accessions.filter((a) => a.exceedsRcv);
  const unnotified = exceedsRcv.filter(
    (a) =>
      a.disposition !== 'CORRECTED_REPORT_ISSUED' ||
      !a.clinicianNotifiedAt ||
      Number.isNaN(Date.parse(a.clinicianNotifiedAt)),
  );
  if (unnotified.length > 0) {
    blockingReasons.push(
      `${unnotified.length} accession(s) exceeding 95% RCV require CORRECTED_REPORT_ISSUED with clinician notification timestamp (42 CFR 493.1291(k)).`,
    );
  }

  return {
    aggregateSpecimenCount: typeof aggregateSpecimenCount === 'number' ? aggregateSpecimenCount : 0,
    accessionPairsEvaluated: accessions.length,
    pendingRetestCount,
    exceedsRcvCount: exceedsRcv.length,
    unnotifiedCorrectedReportsCount: unnotified.length,
    lookbackComplete: blockingReasons.length === 0,
    blockingReasons,
  };
}
