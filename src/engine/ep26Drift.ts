import { assertNoPhi } from './phiGuard';

export const CUMULATIVE_LOT_DRIFT_ALERT = 'CUMULATIVE_LOT_DRIFT_ALERT' as const;
export const PAIRWISE_LOT_DRIFT_FAIL = 'PAIRWISE_LOT_DRIFT_FAIL' as const;
export const EP26_MIN_PAIRED_SAMPLES = 3;

const COAGULATION_EXEMPT_CODES = new Set(['INR', 'PT', 'INR_PT', 'INR/PT', 'APTT', 'PTT']);

function round2(value: number): number {
  const scaled = Math.round((value + Math.sign(value) * Number.EPSILON) * 100) / 100;
  return Object.is(scaled, -0) ? 0 : scaled;
}

export interface Ep26PairedSampleInput {
  accessionToken: string;
  oldValue: number;
  newValue: number;
}

export interface EvaluatedEp26Pair {
  accessionToken: string;
  oldValue: number;
  newValue: number;
  pctDiff: number;
}

export interface Ep26Limits {
  teaPct: number;
  criticalDiffPct: number;
  rejectionLimitPct: number;
}

export interface ReagentLotVerificationInput {
  assayCode: string;
  teaPct: number;
  currentLotNumber: string;
  candidateLotNumber: string;
  priorPairwiseBiasesPct: readonly number[];
  pairedSamples: readonly Ep26PairedSampleInput[];
  explicitEp26Exempt?: boolean;
}

export type Ep26Verdict =
  | 'ACCEPT'
  | 'REJECT_PAIRWISE'
  | 'QUARANTINE_CUMULATIVE_DRIFT'
  | 'REJECT_BOTH'
  | 'EXEMPT_COAGULATION';

export interface ReagentLotVerificationResult {
  assayCode: string;
  currentLotNumber: string;
  candidateLotNumber: string;
  exempt: boolean;
  exemptionReason: string | null;
  limits: Ep26Limits;
  sampleCount: number;
  evaluatedPairs: EvaluatedEp26Pair[];
  meanPairwiseBiasPct: number;
  cumulativeDriftPct: number;
  pairwisePass: boolean;
  cumulativePass: boolean;
  verdict: Ep26Verdict;
  alertCode: typeof CUMULATIVE_LOT_DRIFT_ALERT | typeof PAIRWISE_LOT_DRIFT_FAIL | null;
  recommendedLotStatus: 'ACTIVE' | 'QUARANTINED_DRIFT';
  investigationClue: string;
}

/**
 * Biological coagulation reagents (PT/INR, aPTT) exhibit expected biological
 * lot-to-lot shifts managed via ISI/MNPT recalibration and are explicitly exempt
 * from fixed CLSI EP26-Ed2 drift rejection.
 */
export function isEp26ExemptAssay(assayCode: string): boolean {
  return COAGULATION_EXEMPT_CODES.has(assayCode.trim().toUpperCase());
}

/**
 * Computes CLSI EP26-Ed2 Critical Difference (`CD = 0.5 * TEa`) and Pairwise
 * Rejection Limit (`RL = 0.6 * CD = 0.3 * TEa`).
 */
export function computeEp26Limits(teaPct: number): Ep26Limits {
  if (!Number.isFinite(teaPct) || teaPct <= 0) {
    throw new RangeError(`TEa percentage must be a positive finite number, received ${teaPct}.`);
  }
  const criticalDiffPct = round2(0.5 * teaPct);
  const rejectionLimitPct = round2(0.6 * criticalDiffPct);
  return {
    teaPct: round2(teaPct),
    criticalDiffPct,
    rejectionLimitPct,
  };
}

/**
 * Computes compounded multi-lot cumulative drift relative to Baseline Lot #1:
 * `Δ_cum,m = (∏_{k=2..m} (1 + Δ_k / 100) - 1) * 100%`.
 */
export function computeCompoundedCumulativeDrift(pairwiseBiasesPct: readonly number[]): number {
  let factor = 1.0;
  for (const deltaPct of pairwiseBiasesPct) {
    if (!Number.isFinite(deltaPct)) {
      throw new RangeError(`Pairwise bias must be finite, received ${deltaPct}.`);
    }
    factor *= 1 + deltaPct / 100;
  }
  return round2((factor - 1) * 100);
}

/**
 * Evaluates de-identified paired patient sample results across old vs. candidate
 * reagent lots, enforcing minimum sample count (≥3) and Zero-PHI accession tokens.
 */
export function evaluatePairedSamples(
  samples: readonly Ep26PairedSampleInput[],
): { evaluatedPairs: EvaluatedEp26Pair[]; meanPairwiseBiasPct: number } {
  if (samples.length < EP26_MIN_PAIRED_SAMPLES) {
    throw new RangeError(
      `CLSI EP26-Ed2 requires at least ${EP26_MIN_PAIRED_SAMPLES} paired patient samples across medical decision levels; received ${samples.length}.`,
    );
  }

  const evaluatedPairs: EvaluatedEp26Pair[] = samples.map((s, idx) => {
    assertNoPhi(s.accessionToken, `pairedSamples[${idx}].accessionToken`);
    if (!Number.isFinite(s.oldValue) || s.oldValue <= 0 || !Number.isFinite(s.newValue)) {
      throw new RangeError(
        `Sample '${s.accessionToken}' requires positive finite oldValue and finite newValue.`,
      );
    }
    const pctDiff = round2(((s.newValue - s.oldValue) / s.oldValue) * 100);
    return {
      accessionToken: s.accessionToken.trim(),
      oldValue: s.oldValue,
      newValue: s.newValue,
      pctDiff,
    };
  });

  const meanRaw =
    evaluatedPairs.reduce((sum, pair) => sum + pair.pctDiff, 0) / evaluatedPairs.length;

  return {
    evaluatedPairs,
    meanPairwiseBiasPct: round2(meanRaw),
  };
}

/**
 * Full CLSI EP26-Ed2 reagent lot-to-lot verification and compounded multi-lot
 * cumulative drift evaluator. Surfaces silent cumulative drift as a contributing
 * investigation clue without auto-declaring an unverified root cause.
 */
export function evaluateReagentLotVerification(
  input: ReagentLotVerificationInput,
): ReagentLotVerificationResult {
  assertNoPhi(
    {
      currentLotNumber: input.currentLotNumber,
      candidateLotNumber: input.candidateLotNumber,
    },
    'reagentLotVerification',
  );

  const normalizedCode = input.assayCode.trim().toUpperCase();
  const limits = computeEp26Limits(input.teaPct);
  const exempt = input.explicitEp26Exempt ?? isEp26ExemptAssay(normalizedCode);

  if (exempt) {
    return {
      assayCode: normalizedCode,
      currentLotNumber: input.currentLotNumber,
      candidateLotNumber: input.candidateLotNumber,
      exempt: true,
      exemptionReason:
        'Biological coagulation reagent exempt from fixed CLSI EP26-Ed2 drift limits; verify via ISI/MNPT calibration.',
      limits,
      sampleCount: input.pairedSamples.length,
      evaluatedPairs: [],
      meanPairwiseBiasPct: 0,
      cumulativeDriftPct: 0,
      pairwisePass: true,
      cumulativePass: true,
      verdict: 'EXEMPT_COAGULATION',
      alertCode: null,
      recommendedLotStatus: 'ACTIVE',
      investigationClue: `${normalizedCode} is exempt from fixed EP26 cumulative lot-drift rejection (managed via ISI/MNPT).`,
    };
  }

  const { evaluatedPairs, meanPairwiseBiasPct } = evaluatePairedSamples(input.pairedSamples);
  const cumulativeDriftPct = computeCompoundedCumulativeDrift([
    ...input.priorPairwiseBiasesPct,
    meanPairwiseBiasPct,
  ]);

  const pairwisePass = Math.abs(meanPairwiseBiasPct) <= limits.rejectionLimitPct;
  const cumulativePass = Math.abs(cumulativeDriftPct) <= limits.criticalDiffPct;

  let verdict: Ep26Verdict;
  let alertCode: ReagentLotVerificationResult['alertCode'] = null;
  let recommendedLotStatus: 'ACTIVE' | 'QUARANTINED_DRIFT' = 'ACTIVE';
  let investigationClue: string;

  if (!pairwisePass && !cumulativePass) {
    verdict = 'REJECT_BOTH';
    alertCode = CUMULATIVE_LOT_DRIFT_ALERT;
    recommendedLotStatus = 'QUARANTINED_DRIFT';
    investigationClue = `Candidate lot ${input.candidateLotNumber} failed both pairwise RL (${meanPairwiseBiasPct >= 0 ? '+' : ''}${meanPairwiseBiasPct.toFixed(2)}% vs ±${limits.rejectionLimitPct.toFixed(2)}%) and cumulative CD (${cumulativeDriftPct >= 0 ? '+' : ''}${cumulativeDriftPct.toFixed(2)}% vs ±${limits.criticalDiffPct.toFixed(2)}%). Surface as a high-priority investigation clue.`;
  } else if (!cumulativePass) {
    verdict = 'QUARANTINE_CUMULATIVE_DRIFT';
    alertCode = CUMULATIVE_LOT_DRIFT_ALERT;
    recommendedLotStatus = 'QUARANTINED_DRIFT';
    investigationClue = `Silent cumulative drift alert: ${input.candidateLotNumber} passed pairwise EP26 check (${meanPairwiseBiasPct >= 0 ? '+' : ''}${meanPairwiseBiasPct.toFixed(2)}% <= ±${limits.rejectionLimitPct.toFixed(2)}%) but compounded to ${cumulativeDriftPct >= 0 ? '+' : ''}${cumulativeDriftPct.toFixed(2)}% vs Baseline Lot #1 (> ±${limits.criticalDiffPct.toFixed(2)}% CD). Review as a contributing investigation clue—do not auto-declare root cause.`;
  } else if (!pairwisePass) {
    verdict = 'REJECT_PAIRWISE';
    alertCode = PAIRWISE_LOT_DRIFT_FAIL;
    recommendedLotStatus = 'QUARANTINED_DRIFT';
    investigationClue = `Candidate lot ${input.candidateLotNumber} exceeded pairwise EP26 rejection limit (${meanPairwiseBiasPct >= 0 ? '+' : ''}${meanPairwiseBiasPct.toFixed(2)}% vs ±${limits.rejectionLimitPct.toFixed(2)}%). Quarantine pending investigation.`;
  } else {
    verdict = 'ACCEPT';
    investigationClue = `Candidate lot ${input.candidateLotNumber} passed both pairwise (${meanPairwiseBiasPct >= 0 ? '+' : ''}${meanPairwiseBiasPct.toFixed(2)}% <= ±${limits.rejectionLimitPct.toFixed(2)}%) and cumulative (${cumulativeDriftPct >= 0 ? '+' : ''}${cumulativeDriftPct.toFixed(2)}% <= ±${limits.criticalDiffPct.toFixed(2)}%) CLSI EP26-Ed2 checks.`;
  }

  return {
    assayCode: normalizedCode,
    currentLotNumber: input.currentLotNumber,
    candidateLotNumber: input.candidateLotNumber,
    exempt: false,
    exemptionReason: null,
    limits,
    sampleCount: evaluatedPairs.length,
    evaluatedPairs,
    meanPairwiseBiasPct,
    cumulativeDriftPct,
    pairwisePass,
    cumulativePass,
    verdict,
    alertCode,
    recommendedLotStatus,
    investigationClue,
  };
}
