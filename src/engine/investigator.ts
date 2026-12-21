/**
 * Pure "Why Did It Fail?" Root-Cause Investigator & 4-FK Triangulation Engine.
 * Strictly zero `@forge/*`, React, DOM, or database imports.
 *
 * Encodes the exact 17 weighted signals from `improvement.md` Section 8.3.
 * Suspects are strictly investigation leads — never automatic verdicts.
 */

export type SuspectCategory =
  | 'Reagent'
  | 'Control material'
  | 'Calibration'
  | 'Instrument'
  | 'Technique';

export type SuspectConfidence = 'High' | 'Medium' | 'Low';

export interface SuspectRuleConfig {
  readonly id: string;
  readonly category: SuspectCategory | 'SystematicCombo';
  readonly points: number;
  readonly description: string;
  readonly firstAction: string;
}

export const SUSPECT_RULES: readonly SuspectRuleConfig[] = [
  {
    id: 'REAGENT_LOT_CHANGED_5RUNS',
    category: 'Reagent',
    points: 3,
    description: 'Reagent lot changed within the last 5 runs of this assay.',
    firstAction: 'Compare against previous lot & verify EP26 lot-to-lot drift.',
  },
  {
    id: 'OTHER_ASSAYS_SAME_REAGENT_LOT',
    category: 'Reagent',
    points: 3,
    description: 'Other assays on the same reagent lot also failed or shifted the same way.',
    firstAction: 'Inspect shared reagent batch stability; consider quarantine.',
  },
  {
    id: 'EP26_CUMULATIVE_DRIFT_ALERT',
    category: 'Reagent',
    points: 3,
    description: 'Active EP26 cumulative drift alert (|Δcum| > CD) on this assay/lot.',
    firstAction: 'Review EP26 baseline drift chart & swap to verified backup lot.',
  },
  {
    id: 'COLD_CHAIN_EXCURSION',
    category: 'Reagent',
    points: 3,
    description: 'Active cold-chain temperature excursion on the reagent storage unit.',
    firstAction: 'Inspect storage log duration & quarantine affected reagent lots.',
  },
  {
    id: 'REAGENT_ONBOARD_GT_80PCT',
    category: 'Reagent',
    points: 1,
    description: 'Reagent on-board days exceeded 80% of open stability.',
    firstAction: 'Check onboard stability/volume; prepare fresh reagent bottle.',
  },
  {
    id: 'CONTROL_LOT_OR_VIAL_CHANGED_5RUNS',
    category: 'Control material',
    points: 3,
    description: 'Control lot or vial changed within the last 5 runs.',
    firstAction: 'Verify assigned lot targets & reconstitution procedure.',
  },
  {
    id: 'OTHER_ANALYTES_SAME_CONTROL_LOT',
    category: 'Control material',
    points: 3,
    description: 'Other analytes on the same control lot and level shifted the same way.',
    firstAction: 'Thaw or reconstitute a fresh control vial and re-test.',
  },
  {
    id: 'SINGLE_LEVEL_ONLY_FAILING',
    category: 'Control material',
    points: 2,
    description: 'Only one control level is failing while the other level passes.',
    firstAction: 'Inspect the failing level vial handling, volume, and expiry.',
  },
  {
    id: 'CONTROL_OPEN_PAST_STABILITY',
    category: 'Control material',
    points: 2,
    description: 'Control vial has been open longer than its open stability window.',
    firstAction: 'Discard expired open vial; open & verify fresh vial.',
  },
  {
    id: 'CALIBRATION_SINCE_LAST_ACCEPTED',
    category: 'Calibration',
    points: 3,
    description: 'A calibration was performed since the last accepted QC run.',
    firstAction: 'Review calibration factor/slope, r², and calibrator lot.',
  },
  {
    id: 'LATEST_CALIBRATION_FAILED_OR_PENDING',
    category: 'Calibration',
    points: 3,
    description: 'The latest calibration is failed or pending countersign review.',
    firstAction: 'Repeat or countersign calibration using active calibrator lot.',
  },
  {
    id: 'CALIBRATION_OVERDUE_OR_MISSING',
    category: 'Calibration',
    points: 2,
    description: 'Calibration is older than the scheduled interval or missing.',
    firstAction: 'Run fresh calibration using active calibrator lot.',
  },
  {
    id: 'CALIBRATOR_LOT_CHANGED',
    category: 'Calibration',
    points: 1,
    description: 'Calibrator lot changed at the latest calibration.',
    firstAction: 'Check calibrator lot expiry, preparation, and reconstitution.',
  },
  {
    id: 'INSTRUMENT_MULTI_ASSAY_REJECT_40PCT',
    category: 'Instrument',
    points: 4,
    description: '40% or more of assays on this instrument were rejected in the same session.',
    firstAction: 'Inspect lamp intensity, incubator temp, water quality, and fluidics.',
  },
  {
    id: 'INSTRUMENT_MAINTENANCE_3DAYS',
    category: 'Instrument',
    points: 2,
    description: 'Maintenance, service, lamp, or repair event occurred in the last 3 days.',
    firstAction: 'Verify post-maintenance checks & probe/fluidics priming.',
  },
  {
    id: 'SYSTEMATIC_BOTH_LEVELS_SAME_DIR',
    category: 'SystematicCombo',
    points: 1,
    description: 'Both control levels shifted in the same direction (systematic rule).',
    firstAction: 'Review QGI (>1.2 bias vs <0.8 imprecision) alongside clues.',
  },
  {
    id: 'RANDOM_RULE_NO_CHANGE_EVENT',
    category: 'Technique',
    points: 2,
    description: 'Random-type rule (1-3s or R-4s) fired with no change event found.',
    firstAction: 'Re-mix vial, check bubbles/pipetting tip, run fresh aliquot.',
  },
] as const;

export const INVESTIGATOR_DISCLAIMER =
  'Investigation leads only — never an automatic root cause. Select the confirmed root cause at resolution.';

export interface InvestigationInput {
  readonly assayCode: string;
  readonly instrumentId?: string | null;
  readonly reagentLotId?: string | null;
  readonly controlLotId?: string | null;
  readonly activeCalibrationId?: string | null;
  readonly firedRules: readonly string[];
  readonly levelZs: readonly { level: number; z: number }[];
  readonly qgiScore?: number | null;
  // Reagent signals
  readonly reagentLotChangedWithin5Runs?: boolean;
  readonly otherAssaysSameReagentLotAffected?: number;
  readonly ep26CumulativeDriftAlert?: boolean;
  readonly coldChainExcursionActive?: boolean;
  readonly reagentOnboardPctElapsed?: number | null;
  // Control material signals
  readonly controlLotOrVialChangedWithin5Runs?: boolean;
  readonly otherAnalytesSameControlLotAffected?: number;
  readonly controlVialOpenDays?: number | null;
  readonly controlOpenStabilityDays?: number | null;
  // Calibration signals
  readonly calibrationDoneSinceLastAccepted?: boolean;
  readonly latestCalibrationStatus?: 'valid' | 'failed' | 'pending_review' | 'expired' | 'none' | null;
  readonly calibrationDaysSinceLast?: number | null;
  readonly calibrationIntervalDays?: number | null;
  readonly calibratorLotChangedAtLatestCal?: boolean;
  // Instrument signals
  readonly instrumentSessionRejectRatio?: number | null; // 0..1
  readonly maintenanceEventLast3Days?: boolean;
  // Metadata for snapshot
  readonly whatChangedSummary?: readonly string[];
}

export interface RankedSuspect {
  readonly category: SuspectCategory;
  readonly points: number;
  readonly confidence: SuspectConfidence;
  readonly evidence: string[];
  readonly firstAction: string;
  readonly triggeredRuleIds: string[];
}

export interface InvestigationResult {
  readonly disclaimer: string;
  readonly suspects: RankedSuspect[];
  readonly snapshot: {
    readonly assayCode: string;
    readonly instrumentId: string | null;
    readonly reagentLotId: string | null;
    readonly controlLotId: string | null;
    readonly activeCalibrationId: string | null;
  };
  readonly whatChanged: string[];
  readonly crossChecks7d: {
    readonly sameInstrumentRejectRatioPct: number | null;
    readonly sameReagentLotOtherAssaysAffected: number;
    readonly sameControlLotOtherAnalytesAffected: number;
    readonly calibrationStatus: string;
    readonly ep26DriftAlert: boolean;
    readonly coldChainExcursion: boolean;
  };
  readonly errorPatternSummary: {
    readonly direction: 'high' | 'low' | 'mixed' | 'neutral';
    readonly maxAbsZ: number;
    readonly errorClass: 'random' | 'systematic' | 'both' | 'none';
    readonly levelsAffected: number[];
    readonly qgiHint: string | null;
  };
}

function ruleById(id: string): SuspectRuleConfig {
  return SUSPECT_RULES.find((r) => r.id === id)!;
}

function toConfidence(points: number): SuspectConfidence {
  if (points >= 6) return 'High';
  if (points >= 3) return 'Medium';
  return 'Low';
}

function normalizeRule(rule: string): string {
  return rule.replace(/_/g, '-');
}

export function investigateFailure(input: InvestigationInput): InvestigationResult {
  const scores: Record<
    SuspectCategory,
    { points: number; evidence: string[]; actions: string[]; ruleIds: string[] }
  > = {
    Reagent: { points: 0, evidence: [], actions: [], ruleIds: [] },
    'Control material': { points: 0, evidence: [], actions: [], ruleIds: [] },
    Calibration: { points: 0, evidence: [], actions: [], ruleIds: [] },
    Instrument: { points: 0, evidence: [], actions: [], ruleIds: [] },
    Technique: { points: 0, evidence: [], actions: [], ruleIds: [] },
  };

  const addSignal = (cat: SuspectCategory, ruleId: string, customEvidence?: string) => {
    const cfg = ruleById(ruleId);
    scores[cat].points += cfg.points;
    scores[cat].evidence.push(customEvidence ?? cfg.description);
    if (!scores[cat].actions.includes(cfg.firstAction)) {
      scores[cat].actions.push(cfg.firstAction);
    }
    scores[cat].ruleIds.push(ruleId);
  };

  const whatChanged: string[] = [...(input.whatChangedSummary ?? [])];

  // --- Reagent signals ---
  if (input.reagentLotChangedWithin5Runs) {
    addSignal('Reagent', 'REAGENT_LOT_CHANGED_5RUNS');
    whatChanged.push('Reagent lot changed within last 5 runs');
  }
  if ((input.otherAssaysSameReagentLotAffected ?? 0) > 0) {
    addSignal(
      'Reagent',
      'OTHER_ASSAYS_SAME_REAGENT_LOT',
      `${input.otherAssaysSameReagentLotAffected} other assay(s) on the same reagent lot also shifted or failed.`,
    );
  }
  if (input.ep26CumulativeDriftAlert) {
    addSignal('Reagent', 'EP26_CUMULATIVE_DRIFT_ALERT');
  }
  if (input.coldChainExcursionActive) {
    addSignal('Reagent', 'COLD_CHAIN_EXCURSION');
  }
  if ((input.reagentOnboardPctElapsed ?? 0) > 80) {
    addSignal(
      'Reagent',
      'REAGENT_ONBOARD_GT_80PCT',
      `Reagent is at ${Math.round(input.reagentOnboardPctElapsed!)}% of its onboard stability window.`,
    );
  }

  // --- Control material signals ---
  if (input.controlLotOrVialChangedWithin5Runs) {
    addSignal('Control material', 'CONTROL_LOT_OR_VIAL_CHANGED_5RUNS');
    whatChanged.push('Control lot or vial changed within last 5 runs');
  }
  if ((input.otherAnalytesSameControlLotAffected ?? 0) > 0) {
    addSignal(
      'Control material',
      'OTHER_ANALYTES_SAME_CONTROL_LOT',
      `${input.otherAnalytesSameControlLotAffected} other analyte(s) on the same control lot and level shifted the same way.`,
    );
  }

  const failingLevels = input.levelZs.filter((l) => Math.abs(l.z) > 2.0);
  const passingLevels = input.levelZs.filter((l) => Math.abs(l.z) <= 2.0);
  if (failingLevels.length === 1 && passingLevels.length >= 1) {
    addSignal(
      'Control material',
      'SINGLE_LEVEL_ONLY_FAILING',
      `Only Level ${failingLevels[0]!.level} exceeded ±2 SD while the other level stayed within range.`,
    );
  }

  if (
    input.controlVialOpenDays !== null &&
    input.controlVialOpenDays !== undefined &&
    input.controlOpenStabilityDays !== null &&
    input.controlOpenStabilityDays !== undefined &&
    input.controlOpenStabilityDays > 0 &&
    input.controlVialOpenDays > input.controlOpenStabilityDays
  ) {
    addSignal(
      'Control material',
      'CONTROL_OPEN_PAST_STABILITY',
      `Control vial has been open ${input.controlVialOpenDays} day(s) (limit: ${input.controlOpenStabilityDays} day(s)).`,
    );
    whatChanged.push(`Control vial exceeded ${input.controlOpenStabilityDays}d open stability`);
  }

  // --- Calibration signals ---
  if (input.calibrationDoneSinceLastAccepted) {
    addSignal('Calibration', 'CALIBRATION_SINCE_LAST_ACCEPTED');
    whatChanged.push('Calibration run performed since last accepted QC');
  }
  if (
    input.latestCalibrationStatus === 'failed' ||
    input.latestCalibrationStatus === 'pending_review'
  ) {
    addSignal(
      'Calibration',
      'LATEST_CALIBRATION_FAILED_OR_PENDING',
      `Latest calibration status is '${input.latestCalibrationStatus}'.`,
    );
  }
  const calInterval = input.calibrationIntervalDays ?? 30;
  if (
    input.latestCalibrationStatus === 'none' ||
    input.latestCalibrationStatus === 'expired' ||
    (input.calibrationDaysSinceLast !== null &&
      input.calibrationDaysSinceLast !== undefined &&
      input.calibrationDaysSinceLast > calInterval)
  ) {
    addSignal(
      'Calibration',
      'CALIBRATION_OVERDUE_OR_MISSING',
      input.latestCalibrationStatus === 'none'
        ? 'No valid calibration is on record for this assay.'
        : `Calibration is past its ${calInterval}-day interval.`,
    );
  }
  if (input.calibratorLotChangedAtLatestCal) {
    addSignal('Calibration', 'CALIBRATOR_LOT_CHANGED');
    whatChanged.push('Calibrator lot changed at latest calibration');
  }

  // --- Instrument signals ---
  if ((input.instrumentSessionRejectRatio ?? 0) >= 0.4) {
    addSignal(
      'Instrument',
      'INSTRUMENT_MULTI_ASSAY_REJECT_40PCT',
      `${Math.round(input.instrumentSessionRejectRatio! * 100)}% of assays on this instrument rejected in the same session.`,
    );
  }
  if (input.maintenanceEventLast3Days) {
    addSignal('Instrument', 'INSTRUMENT_MAINTENANCE_3DAYS');
    whatChanged.push('Instrument maintenance or repair recorded in last 3 days');
  }

  // --- Rule classification & combined signals ---
  const normRules = input.firedRules.map(normalizeRule);
  const hasSystematicRule = normRules.some((r) =>
    ['2-2s', '4-1s', '10x', '6x', '8x', '9x', '12x', '3-1s', '2of3-2s'].includes(r),
  );
  const hasRandomRule = normRules.some((r) => r === '1-3s' || r === 'R-4s');

  const bothLevelsSameDir =
    input.levelZs.length >= 2 &&
    (input.levelZs.every((l) => l.z > 0.5) || input.levelZs.every((l) => l.z < -0.5));

  if (hasSystematicRule && bothLevelsSameDir) {
    const cfg = ruleById('SYSTEMATIC_BOTH_LEVELS_SAME_DIR');
    for (const cat of ['Calibration', 'Reagent', 'Instrument'] as const) {
      scores[cat].points += cfg.points;
      scores[cat].evidence.push(cfg.description);
      if (!scores[cat].actions.includes(cfg.firstAction)) {
        scores[cat].actions.push(cfg.firstAction);
      }
      scores[cat].ruleIds.push(cfg.id);
    }
  }

  const anyChangeEvent =
    Boolean(input.reagentLotChangedWithin5Runs) ||
    Boolean(input.controlLotOrVialChangedWithin5Runs) ||
    Boolean(input.calibrationDoneSinceLastAccepted) ||
    Boolean(input.calibratorLotChangedAtLatestCal) ||
    Boolean(input.maintenanceEventLast3Days) ||
    Boolean(input.ep26CumulativeDriftAlert) ||
    Boolean(input.coldChainExcursionActive) ||
    input.latestCalibrationStatus === 'failed' ||
    input.latestCalibrationStatus === 'pending_review';

  if (hasRandomRule && !anyChangeEvent) {
    addSignal('Technique', 'RANDOM_RULE_NO_CHANGE_EVENT');
  }

  // Rank Top 3 suspects (only include categories with points > 0; fallback Technique if none)
  let ranked: RankedSuspect[] = (Object.keys(scores) as SuspectCategory[])
    .filter((cat) => scores[cat].points > 0)
    .map((cat) => ({
      category: cat,
      points: scores[cat].points,
      confidence: toConfidence(scores[cat].points),
      evidence: scores[cat].evidence.slice(0, 3),
      firstAction: scores[cat].actions[0] ?? 'Inspect recent run logs and rerun after corrective action.',
      triggeredRuleIds: scores[cat].ruleIds,
    }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 3);

  if (ranked.length === 0) {
    ranked = [
      {
        category: 'Technique',
        points: 1,
        confidence: 'Low',
        evidence: ['No specific lot, calibration, or instrument change events were detected.'],
        firstAction: 'Check sample mixing, pipetting, bubbles, and vial integrity before re-running.',
        triggeredRuleIds: [],
      },
    ];
  }

  const maxAbsZ = input.levelZs.reduce((m, l) => Math.max(m, Math.abs(l.z)), 0);
  const allPos = input.levelZs.length > 0 && input.levelZs.every((l) => l.z > 0);
  const allNeg = input.levelZs.length > 0 && input.levelZs.every((l) => l.z < 0);
  const direction =
    input.levelZs.length === 0 ? 'neutral' : allPos ? 'high' : allNeg ? 'low' : 'mixed';
  const errorClass =
    hasRandomRule && hasSystematicRule
      ? 'both'
      : hasSystematicRule
        ? 'systematic'
        : hasRandomRule
          ? 'random'
          : 'none';

  let qgiHint: string | null = null;
  if (input.qgiScore !== null && input.qgiScore !== undefined) {
    if (input.qgiScore > 1.2) qgiHint = `QGI ${input.qgiScore.toFixed(2)} (> 1.2): bias-dominated shift`;
    else if (input.qgiScore < 0.8) qgiHint = `QGI ${input.qgiScore.toFixed(2)} (< 0.8): imprecision / random scatter`;
    else qgiHint = `QGI ${input.qgiScore.toFixed(2)} (0.8–1.2): mixed bias & imprecision`;
  }

  return {
    disclaimer: INVESTIGATOR_DISCLAIMER,
    suspects: ranked,
    snapshot: {
      assayCode: input.assayCode,
      instrumentId: input.instrumentId ?? null,
      reagentLotId: input.reagentLotId ?? null,
      controlLotId: input.controlLotId ?? null,
      activeCalibrationId: input.activeCalibrationId ?? null,
    },
    whatChanged: Array.from(new Set(whatChanged)),
    crossChecks7d: {
      sameInstrumentRejectRatioPct:
        input.instrumentSessionRejectRatio !== null && input.instrumentSessionRejectRatio !== undefined
          ? Math.round(input.instrumentSessionRejectRatio * 100)
          : null,
      sameReagentLotOtherAssaysAffected: input.otherAssaysSameReagentLotAffected ?? 0,
      sameControlLotOtherAnalytesAffected: input.otherAnalytesSameControlLotAffected ?? 0,
      calibrationStatus: input.latestCalibrationStatus ?? 'unknown',
      ep26DriftAlert: Boolean(input.ep26CumulativeDriftAlert),
      coldChainExcursion: Boolean(input.coldChainExcursionActive),
    },
    errorPatternSummary: {
      direction,
      maxAbsZ: Math.round(maxAbsZ * 100) / 100,
      errorClass,
      levelsAffected: failingLevels.map((l) => l.level),
      qgiHint,
    },
  };
}
