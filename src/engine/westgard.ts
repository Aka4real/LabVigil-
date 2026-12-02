import {
  AssayLockStatus,
  ControlLevelNo,
  ControlLimitVersion,
  CorrectiveActionCode,
  ErrorClass,
  EvaluatedObservation,
  HistoricalObservation,
  HistoricalQcRun,
  QcObservation,
  QcRunEvaluationInput,
  QcRunEvaluationResult,
  REPEAT_QC_BLOCKED_CODE,
  VALID_CORRECTIVE_ACTION_CODES,
  WestgardRuleFinding,
  WestgardRuleKey,
} from './types';

const RANDOM_RULES = new Set<WestgardRuleKey>(['1_3s', 'R_4s']);

const X_RULE_LENGTHS: Readonly<Partial<Record<WestgardRuleKey, number>>> = {
  '6_x': 6,
  '8_x': 8,
  '9_x': 9,
  '10_x': 10,
  '12_x': 12,
};

/**
 * Deterministic 6-decimal rounding to eliminate IEEE-754 binary floating-point
 * drift at exact Westgard boundaries (e.g., (6.20 - 6.00) / 0.10 === 2.0000000000000018).
 */
export function roundTo6Decimals(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected finite number for rounding, received ${value}`);
  }
  const scaled = Math.round((value + Math.sign(value) * Number.EPSILON) * 1e6) / 1e6;
  return Object.is(scaled, -0) ? 0 : scaled;
}

/**
 * Computes the standardized Z-score `(value - targetMean) / targetSd`
 * rounded to 6 decimal places for strict-inequality (`>`) Westgard bounds.
 */
export function calculateZScore(value: number, targetMean: number, targetSd: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(targetMean) || !Number.isFinite(targetSd)) {
    throw new RangeError('QC observation value, targetMean, and targetSd must be finite numbers.');
  }
  if (targetSd <= 0) {
    throw new RangeError(`targetSd must be strictly positive, received ${targetSd}.`);
  }
  return roundTo6Decimals((value - targetMean) / targetSd);
}

/**
 * Resolves the immutable control-limit version applicable to a given control
 * observation at `runTimestamp`. If `observation.limitVersionId` is pinned,
 * that exact version is selected; otherwise the version covering `runTimestamp`
 * (`effectiveFrom <= runTimestamp < effectiveTo`) with the latest `effectiveFrom` wins.
 */
export function resolveControlLimitVersion(
  observation: QcObservation,
  runTimestamp: string,
  limitVersions: readonly ControlLimitVersion[],
): ControlLimitVersion {
  if (observation.limitVersionId) {
    const pinned = limitVersions.find(
      (v) => v.id === observation.limitVersionId && v.levelNo === observation.levelNo,
    );
    if (!pinned) {
      throw new Error(
        `Pinned control limit version '${observation.limitVersionId}' not found for Level ${observation.levelNo}.`,
      );
    }
    return pinned;
  }

  const runMs = Date.parse(runTimestamp);
  if (Number.isNaN(runMs)) {
    throw new RangeError(`Invalid ISO runTimestamp '${runTimestamp}'.`);
  }

  const getEffectiveFrom = (v: ControlLimitVersion): string =>
    v.effectiveFrom ?? v.effectiveFromIso ?? '';

  const matching = limitVersions
    .filter((v) => {
      if (v.levelNo !== observation.levelNo) return false;
      if (observation.controlLotId && v.controlLotId !== observation.controlLotId) return false;
      const fromMs = Date.parse(getEffectiveFrom(v));
      if (Number.isNaN(fromMs) || runMs < fromMs) return false;
      if (v.effectiveTo !== undefined && v.effectiveTo !== null && v.effectiveTo !== '') {
        const toMs = Date.parse(v.effectiveTo);
        if (Number.isNaN(toMs) || runMs >= toMs) return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(getEffectiveFrom(b)) - Date.parse(getEffectiveFrom(a)));

  const resolved = matching[0];
  if (!resolved) {
    throw new Error(
      `No active control limit version found for Level ${observation.levelNo} at timestamp '${runTimestamp}'.`,
    );
  }
  return resolved;
}

export function isValidCorrectiveActionCode(code: unknown): code is CorrectiveActionCode {
  return (
    typeof code === 'string' &&
    (VALID_CORRECTIVE_ACTION_CODES as readonly string[]).includes(code)
  );
}

function getChronologicalSeries(
  history: readonly HistoricalQcRun[],
  resetWindow: boolean,
): HistoricalQcRun[] {
  if (resetWindow) {
    return [];
  }

  // Filter out blocked blind-repeat attempts; sort chronologically by runSeq then runTimestamp
  const validHistory = history
    .filter((run) => run.verdict !== 'BLOCKED_REPEAT')
    .slice()
    .sort((a, b) => {
      if (a.runSeq !== b.runSeq) return a.runSeq - b.runSeq;
      return Date.parse(a.runTimestamp) - Date.parse(b.runTimestamp);
    });

  // If a prior run in history began a fresh post-intervention recovery window,
  // cross-run shift/trend counts start from that recovery run onward.
  let windowStartIndex = 0;
  for (let i = validHistory.length - 1; i >= 0; i -= 1) {
    const run = validHistory[i];
    if (run?.correctiveActionCode) {
      windowStartIndex = i;
      break;
    }
  }

  return validHistory.slice(windowStartIndex);
}

function getLevelZ(
  observations: readonly HistoricalObservation[],
  levelNo: ControlLevelNo,
): number | undefined {
  const found = observations.find((obs) => obs.levelNo === levelNo);
  return found ? roundTo6Decimals(found.zScore) : undefined;
}

function sameSideExceeding(values: readonly number[], threshold: number): 'HIGH' | 'LOW' | null {
  if (values.length === 0) return null;
  if (values.every((z) => z > threshold)) return 'HIGH';
  if (values.every((z) => z < -threshold)) return 'LOW';
  return null;
}

function makeFinding(
  rule: WestgardRuleKey,
  severity: 'WARNING' | 'REJECT',
  scope: 'WITHIN_RUN' | 'CROSS_RUN' | 'ACROSS_LEVELS',
  affectedLevels: ControlLevelNo[],
  message: string,
): WestgardRuleFinding {
  return {
    rule,
    severity,
    errorClass: RANDOM_RULES.has(rule) ? 'RANDOM' : 'SYSTEMATIC',
    scope,
    affectedLevels,
    message,
  };
}

function evaluateRule(
  rule: WestgardRuleKey,
  severity: 'WARNING' | 'REJECT',
  currentObs: readonly EvaluatedObservation[],
  series: readonly HistoricalQcRun[],
  controlLevels: 2 | 3,
): WestgardRuleFinding | null {
  const sortedCurrent = currentObs.slice().sort((a, b) => a.levelNo - b.levelNo);

  if (rule === '1_2s') {
    const breached = sortedCurrent.filter((obs) => Math.abs(obs.zScore) > 2.0);
    if (breached.length > 0) {
      const levels = breached.map((b) => b.levelNo);
      const detail = breached
        .map((b) => `L${b.levelNo}=${b.zScore > 0 ? '+' : ''}${b.zScore.toFixed(2)}s`)
        .join(', ');
      return makeFinding(
        '1_2s',
        'WARNING',
        'WITHIN_RUN',
        levels,
        `1-2s warning: observation exceeded ±2.0 SD (${detail}).`,
      );
    }
    return null;
  }

  if (rule === '1_3s') {
    const breached = sortedCurrent.filter((obs) => Math.abs(obs.zScore) > 3.0);
    if (breached.length > 0) {
      const levels = breached.map((b) => b.levelNo);
      const detail = breached
        .map((b) => `L${b.levelNo}=${b.zScore > 0 ? '+' : ''}${b.zScore.toFixed(2)}s`)
        .join(', ');
      return makeFinding(
        '1_3s',
        severity,
        'WITHIN_RUN',
        levels,
        `1-3s rejection: random error exceeding ±3.0 SD (${detail}).`,
      );
    }
    return null;
  }

  if (rule === 'R_4s') {
    // Strictly WITHIN-RUN ONLY across distinct levels with opposite signs and spread > 4.0 SD.
    for (let i = 0; i < sortedCurrent.length; i += 1) {
      for (let j = i + 1; j < sortedCurrent.length; j += 1) {
        const a = sortedCurrent[i]!;
        const b = sortedCurrent[j]!;
        const spread = roundTo6Decimals(Math.abs(a.zScore - b.zScore));
        if (a.zScore * b.zScore < 0 && spread > 4.0) {
          return makeFinding(
            'R_4s',
            severity,
            'WITHIN_RUN',
            [a.levelNo, b.levelNo],
            `R-4s rejection: within-run opposite-sign spread ${spread.toFixed(2)} SD > 4.0 SD between L${a.levelNo} (${a.zScore.toFixed(2)}s) and L${b.levelNo} (${b.zScore.toFixed(2)}s).`,
          );
        }
      }
    }
    return null;
  }

  if (rule === '2_2s') {
    // 1) Within-run across levels
    const highWithin = sortedCurrent.filter((o) => o.zScore > 2.0);
    if (highWithin.length >= 2) {
      return makeFinding(
        '2_2s',
        severity,
        'ACROSS_LEVELS',
        highWithin.map((o) => o.levelNo),
        `2-2s rejection: ${highWithin.length} control levels in the same run exceeded +2.0 SD.`,
      );
    }
    const lowWithin = sortedCurrent.filter((o) => o.zScore < -2.0);
    if (lowWithin.length >= 2) {
      return makeFinding(
        '2_2s',
        severity,
        'ACROSS_LEVELS',
        lowWithin.map((o) => o.levelNo),
        `2-2s rejection: ${lowWithin.length} control levels in the same run fell below -2.0 SD.`,
      );
    }

    // 2) Cross-run within the same level (previous run + current run)
    const prevRun = series[series.length - 1];
    if (prevRun) {
      for (const obs of sortedCurrent) {
        const prevZ = getLevelZ(prevRun.observations, obs.levelNo);
        if (prevZ === undefined) continue;
        const side = sameSideExceeding([prevZ, obs.zScore], 2.0);
        if (side) {
          return makeFinding(
            '2_2s',
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `2-2s rejection: Level ${obs.levelNo} exceeded ${side === 'HIGH' ? '+2.0' : '-2.0'} SD on 2 consecutive runs (${prevZ.toFixed(2)}s, ${obs.zScore.toFixed(2)}s).`,
          );
        }
      }
    }
    return null;
  }

  if (rule === '2of3_2s') {
    // 1) Within-run across 3 control levels
    if (sortedCurrent.length >= 3) {
      const high = sortedCurrent.filter((o) => o.zScore > 2.0);
      if (high.length >= 2) {
        return makeFinding(
          '2of3_2s',
          severity,
          'ACROSS_LEVELS',
          high.map((o) => o.levelNo),
          `2of3-2s rejection: ${high.length} of ${sortedCurrent.length} levels exceeded +2.0 SD in the same run.`,
        );
      }
      const low = sortedCurrent.filter((o) => o.zScore < -2.0);
      if (low.length >= 2) {
        return makeFinding(
          '2of3_2s',
          severity,
          'ACROSS_LEVELS',
          low.map((o) => o.levelNo),
          `2of3-2s rejection: ${low.length} of ${sortedCurrent.length} levels fell below -2.0 SD in the same run.`,
        );
      }
    }

    // 2) Cross-run: 2 of last 3 consecutive runs within a level (current run must be one of the exceeding values)
    const lastTwo = series.slice(-2);
    if (lastTwo.length >= 2) {
      for (const obs of sortedCurrent) {
        const z0 = getLevelZ(lastTwo[0]!.observations, obs.levelNo);
        const z1 = getLevelZ(lastTwo[1]!.observations, obs.levelNo);
        if (z0 === undefined || z1 === undefined) continue;
        const triplet = [z0, z1, obs.zScore];
        if (obs.zScore > 2.0 && triplet.filter((z) => z > 2.0).length >= 2) {
          return makeFinding(
            '2of3_2s',
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `2of3-2s rejection: Level ${obs.levelNo} exceeded +2.0 SD in at least 2 of 3 consecutive runs.`,
          );
        }
        if (obs.zScore < -2.0 && triplet.filter((z) => z < -2.0).length >= 2) {
          return makeFinding(
            '2of3_2s',
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `2of3-2s rejection: Level ${obs.levelNo} fell below -2.0 SD in at least 2 of 3 consecutive runs.`,
          );
        }
      }
    }
    return null;
  }

  if (rule === '3_1s') {
    // 1) Within-run across 3 control levels
    if (sortedCurrent.length >= 3) {
      const side = sameSideExceeding(
        sortedCurrent.slice(0, 3).map((o) => o.zScore),
        1.0,
      );
      if (side) {
        return makeFinding(
          '3_1s',
          severity,
          'ACROSS_LEVELS',
          sortedCurrent.slice(0, 3).map((o) => o.levelNo),
          `3-1s rejection: all 3 control levels exceeded ${side === 'HIGH' ? '+1.0' : '-1.0'} SD in the same run.`,
        );
      }
    }

    // 2) Within single level over 3 consecutive runs
    const prevTwo = series.slice(-2);
    if (prevTwo.length === 2) {
      for (const obs of sortedCurrent) {
        const z0 = getLevelZ(prevTwo[0]!.observations, obs.levelNo);
        const z1 = getLevelZ(prevTwo[1]!.observations, obs.levelNo);
        if (z0 === undefined || z1 === undefined) continue;
        const side = sameSideExceeding([z0, z1, obs.zScore], 1.0);
        if (side) {
          return makeFinding(
            '3_1s',
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `3-1s rejection: Level ${obs.levelNo} exceeded ${side === 'HIGH' ? '+1.0' : '-1.0'} SD on 3 consecutive runs.`,
          );
        }
      }
    }
    return null;
  }

  if (rule === '4_1s') {
    // 1) Within single level over 4 consecutive runs
    const prevThree = series.slice(-3);
    if (prevThree.length === 3) {
      for (const obs of sortedCurrent) {
        const histZs = prevThree.map((r) => getLevelZ(r.observations, obs.levelNo));
        if (histZs.some((z) => z === undefined)) continue;
        const vals = [...(histZs as number[]), obs.zScore];
        const side = sameSideExceeding(vals, 1.0);
        if (side) {
          return makeFinding(
            '4_1s',
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `4-1s rejection: Level ${obs.levelNo} exceeded ${side === 'HIGH' ? '+1.0' : '-1.0'} SD on 4 consecutive runs.`,
          );
        }
      }
    }

    // 2) Across 2 levels over 2 consecutive runs (previous run + current run)
    const prevRun = series[series.length - 1];
    if (prevRun && sortedCurrent.length >= 2) {
      const levelsToCheck = sortedCurrent.slice(0, 2).map((o) => o.levelNo);
      const prevVals = levelsToCheck.map((lvl) => getLevelZ(prevRun.observations, lvl));
      if (prevVals.every((z) => z !== undefined)) {
        const currVals = sortedCurrent.slice(0, 2).map((o) => o.zScore);
        const allFour = [...(prevVals as number[]), ...currVals];
        const side = sameSideExceeding(allFour, 1.0);
        if (side) {
          return makeFinding(
            '4_1s',
            severity,
            'ACROSS_LEVELS',
            levelsToCheck,
            `4-1s rejection: 4 consecutive observations across Levels ${levelsToCheck.join(' & ')} exceeded ${side === 'HIGH' ? '+1.0' : '-1.0'} SD over 2 runs.`,
          );
        }
      }
    }
    return null;
  }

  const xLength = X_RULE_LENGTHS[rule];
  if (xLength !== undefined) {
    // 1) Within a single level across `xLength` consecutive runs
    if (series.length >= xLength - 1) {
      const tail = series.slice(-(xLength - 1));
      for (const obs of sortedCurrent) {
        const histZs = tail.map((r) => getLevelZ(r.observations, obs.levelNo));
        if (histZs.some((z) => z === undefined)) continue;
        const vals = [...(histZs as number[]), obs.zScore];
        const side = sameSideExceeding(vals, 0);
        if (side) {
          return makeFinding(
            rule,
            severity,
            'CROSS_RUN',
            [obs.levelNo],
            `${rule.replace('_', '')} rejection: Level ${obs.levelNo} fell strictly ${side === 'HIGH' ? 'above' : 'below'} the mean on ${xLength} consecutive runs.`,
          );
        }
      }
    }

    // 2) Across `k` control levels over `xLength / k` consecutive runs
    const k = Math.min(controlLevels, sortedCurrent.length);
    if (k >= 2 && xLength % k === 0) {
      const runsNeeded = xLength / k;
      if (series.length >= runsNeeded - 1) {
        const tail = series.slice(-(runsNeeded - 1));
        const activeLevels = sortedCurrent.slice(0, k).map((o) => o.levelNo);
        const allVals: number[] = [];
        let complete = true;

        for (const run of tail) {
          for (const lvl of activeLevels) {
            const z = getLevelZ(run.observations, lvl);
            if (z === undefined) {
              complete = false;
              break;
            }
            allVals.push(z);
          }
          if (!complete) break;
        }

        if (complete) {
          for (const obs of sortedCurrent.slice(0, k)) {
            allVals.push(obs.zScore);
          }
          const side = sameSideExceeding(allVals, 0);
          if (side) {
            return makeFinding(
              rule,
              severity,
              'ACROSS_LEVELS',
              activeLevels,
              `${rule.replace('_', '')} rejection: ${xLength} consecutive observations across Levels ${activeLevels.join(', ')} fell strictly ${side === 'HIGH' ? 'above' : 'below'} the mean over ${runsNeeded} runs.`,
            );
          }
        }
      }
    }
    return null;
  }

  return null;
}

function classifyError(findings: readonly WestgardRuleFinding[]): ErrorClass {
  let hasRandom = false;
  let hasSystematic = false;
  for (const f of findings) {
    if (f.errorClass === 'RANDOM') hasRandom = true;
    if (f.errorClass === 'SYSTEMATIC') hasSystematic = true;
  }
  if (hasRandom && hasSystematic) return 'BOTH';
  if (hasRandom) return 'RANDOM';
  if (hasSystematic) return 'SYSTEMATIC';
  return null;
}

/**
 * Deterministic Westgard Multirule & Westgard Sigma Evaluator with:
 * - Versioned control-limit resolution (immutable historical snapshots)
 * - IEEE-754 6-decimal Z-score rounding and strict-inequality (`>`) bounds
 * - Anti-"Repeat-Until-It-Passes" Hard Lock (`BLOCKED_REPEAT` / `REPEAT_QC_BLOCKED`)
 */
export function evaluateQcRun(input: QcRunEvaluationInput): QcRunEvaluationResult {
  if (!input.observations || input.observations.length === 0) {
    throw new RangeError('At least one QC control observation is required.');
  }

  // Ensure no duplicate control levels in a single run
  const seenLevels = new Set<ControlLevelNo>();
  for (const obs of input.observations) {
    if (seenLevels.has(obs.levelNo)) {
      throw new RangeError(`Duplicate observation for Control Level ${obs.levelNo} in run ${input.runSeq}.`);
    }
    seenLevels.add(obs.levelNo);
  }

  // Resolve active/pinned versioned limits and compute 6-decimal Z-scores
  let unverifiedStatsNotice = false;
  const evaluatedObservations: EvaluatedObservation[] = input.observations
    .slice()
    .sort((a, b) => a.levelNo - b.levelNo)
    .map((obs) => {
      const limit = resolveControlLimitVersion(obs, input.runTimestamp, input.limitVersions);
      if (limit.statsSource === 'MFR_UNVERIFIED' || limit.baselineN < 20) {
        unverifiedStatsNotice = true;
      }
      const zScore = calculateZScore(obs.value, limit.targetMean, limit.targetSd);
      return {
        levelNo: obs.levelNo,
        value: obs.value,
        zScore,
        targetMean: limit.targetMean,
        targetSd: limit.targetSd,
        limitVersionId: limit.id,
        controlLotId: limit.controlLotId,
        statsSource: limit.statsSource,
      };
    });

  // Anti-"Repeat-Until-It-Passes" Hard Lock:
  // While OUT_OF_CONTROL, blind repeat runs without a documented troubleshooting intervention
  // are deterministically blocked regardless of whether the repeat value falls inside limits.
  const hasValidCorrectiveAction =
    input.correctiveAction !== undefined &&
    input.correctiveAction !== null &&
    isValidCorrectiveActionCode(input.correctiveAction.code);

  if (input.currentLockStatus === 'OUT_OF_CONTROL' && !hasValidCorrectiveAction) {
    return {
      verdict: 'BLOCKED_REPEAT',
      errorCode: REPEAT_QC_BLOCKED_CODE,
      nextLockStatus: 'OUT_OF_CONTROL',
      unlockedByCorrectiveAction: false,
      policyVersion: input.policy.policyVersion,
      evaluatedObservations,
      warnings: [],
      rejections: [],
      violatedRules: [],
      errorClass: null,
      unverifiedStatsNotice,
      explanation:
        'REPEAT_QC_BLOCKED: Assay is OUT_OF_CONTROL. Document a valid troubleshooting intervention (RECALIBRATED, NEW_QC_VIAL, NEW_REAGENT_LOT, PROBE_MAINTENANCE, or CONTROL_RECONSTITUTED) before submitting recovery QC.',
    };
  }

  // If the assay was OUT_OF_CONTROL (or LOT_DRIFT_HOLD) and a valid corrective action was logged,
  // start a fresh post-intervention recovery window for cross-run rules while enforcing all within-run rules.
  const unlockedByCorrectiveAction =
    input.currentLockStatus !== 'IN_CONTROL' && hasValidCorrectiveAction;
  const series = getChronologicalSeries(input.history, unlockedByCorrectiveAction);

  const warningRuleSet = new Set<WestgardRuleKey>(
    input.policy.warningRules ?? (input.policy.mode === 'CLASSIC_MULTIRULE' ? ['1_2s'] : []),
  );

  // In WESTGARD_SIGMA mode, `1_2s` is strictly disabled to eliminate 9% false-rejection alarms.
  const rulesToEvaluate: WestgardRuleKey[] = [];
  const added = new Set<WestgardRuleKey>();
  for (const r of input.policy.activeRules) {
    if (r === '1_2s' && input.policy.mode === 'WESTGARD_SIGMA') continue;
    if (!added.has(r)) {
      added.add(r);
      rulesToEvaluate.push(r);
    }
  }
  if (input.policy.mode === 'CLASSIC_MULTIRULE' && warningRuleSet.has('1_2s') && !added.has('1_2s')) {
    rulesToEvaluate.unshift('1_2s');
  }

  const warnings: WestgardRuleFinding[] = [];
  const rejections: WestgardRuleFinding[] = [];

  for (const rule of rulesToEvaluate) {
    const severity: 'WARNING' | 'REJECT' =
      rule === '1_2s' || warningRuleSet.has(rule) ? 'WARNING' : 'REJECT';
    const finding = evaluateRule(
      rule,
      severity,
      evaluatedObservations,
      series,
      input.policy.controlLevels,
    );
    if (!finding) continue;
    if (finding.severity === 'WARNING') {
      warnings.push(finding);
    } else {
      rejections.push(finding);
    }
  }

  const violatedRules: WestgardRuleKey[] = [
    ...rejections.map((r) => r.rule),
    ...warnings.map((w) => w.rule),
  ];

  let verdict: QcRunEvaluationResult['verdict'];
  let nextLockStatus: AssayLockStatus;
  let errorClass: ErrorClass;
  let explanation: string;

  if (rejections.length > 0) {
    verdict = 'REJECT';
    nextLockStatus = 'OUT_OF_CONTROL';
    errorClass = classifyError(rejections);
    explanation = rejections.map((r) => r.message).join(' ');
  } else if (warnings.length > 0) {
    verdict = 'WARNING';
    nextLockStatus = unlockedByCorrectiveAction ? 'IN_CONTROL' : input.currentLockStatus;
    errorClass = null;
    explanation = warnings.map((w) => w.message).join(' ');
  } else {
    verdict = 'ACCEPT';
    nextLockStatus = 'IN_CONTROL';
    errorClass = null;
    explanation = unlockedByCorrectiveAction
      ? `Post-intervention recovery QC accepted after ${input.correctiveAction!.code}; assay returned to IN_CONTROL.`
      : 'All control observations are within active Westgard control limits.';
  }

  return {
    verdict,
    errorCode: null,
    nextLockStatus,
    unlockedByCorrectiveAction,
    policyVersion: input.policy.policyVersion,
    evaluatedObservations,
    warnings,
    rejections,
    violatedRules,
    errorClass,
    unverifiedStatsNotice,
    explanation,
  };
}
