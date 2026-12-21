/**
 * Pure QC Summary Statistics & 20-Point Control Limit Establishment Engine.
 * Strictly zero `@forge/*`, React, DOM, or database imports.
 */

export interface StatsPoint {
  readonly value: number;
  readonly at: string; // ISO-8601 UTC
  readonly status: 'accepted' | 'warning' | 'rejected' | 'voided' | 'blocked_repeat';
  readonly excludeFromStats?: boolean;
}

export interface TargetRef {
  readonly mean: number;
  readonly sd: number;
}

export interface SummaryStatsResult {
  readonly n: number;
  readonly observedMean: number | null;
  readonly observedSd: number | null;
  readonly cvPct: number | null;
  readonly biasPct: number | null;
  readonly sigma: number | null;
  readonly qgi: number | null;
  readonly qgiDiagnosis: 'IMPRECISION' | 'IMPRECISION_AND_INACCURACY' | 'INACCURACY_BIAS' | null;
}

export interface LimitEstablishmentConfig {
  readonly minPoints?: number;
  readonly minDays?: number;
  readonly timezone?: string;
}

export interface EstablishLimitsResult {
  readonly ready: boolean;
  readonly reason: string | null;
  readonly nTotal: number;
  readonly nDistinctDays: number;
  readonly nIncluded: number;
  readonly nExcluded: number;
  readonly excludedPoints: readonly StatsPoint[];
  readonly establishedMean: number | null;
  readonly establishedSd: number | null;
  readonly cvPct: number | null;
  readonly deltaMeanPct: number | null;
  readonly deltaSdPct: number | null;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10_000) / 10_000;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Converts a package-insert control range into target SD:
 * `±2 SD` range width ÷ 4, `±3 SD` range width ÷ 6.
 */
export function convertRangeToSd(
  rangeLow: number,
  rangeHigh: number,
  basis: '2SD' | '3SD',
): { mean: number; sd: number } {
  if (!Number.isFinite(rangeLow) || !Number.isFinite(rangeHigh) || rangeHigh <= rangeLow) {
    throw new RangeError('rangeHigh must be strictly greater than rangeLow.');
  }
  const divisor = basis === '2SD' ? 4 : 6;
  return {
    mean: round4((rangeLow + rangeHigh) / 2),
    sd: round4((rangeHigh - rangeLow) / divisor),
  };
}

function toLocalDayKey(iso: string, timezone = 'UTC'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Computes sample statistics (n, mean, sample SD [n-1], CV%, bias%, sigma, QGI).
 * Includes `accepted` and `warning` points; excludes `rejected`, `voided`,
 * `blocked_repeat`, and rows flagged `excludeFromStats = true`.
 */
export function summaryStats(
  points: readonly StatsPoint[],
  target: TargetRef,
  teaPct?: number | null,
): SummaryStatsResult {
  const included = points.filter(
    (p) =>
      (p.status === 'accepted' || p.status === 'warning') &&
      !p.excludeFromStats &&
      Number.isFinite(p.value),
  );
  const n = included.length;
  if (n === 0) {
    return {
      n: 0,
      observedMean: null,
      observedSd: null,
      cvPct: null,
      biasPct: null,
      sigma: null,
      qgi: null,
      qgiDiagnosis: null,
    };
  }

  const sum = included.reduce((acc, p) => acc + p.value, 0);
  const mean = sum / n;
  const sd =
    n >= 2
      ? Math.sqrt(
          included.reduce((acc, p) => acc + Math.pow(p.value - mean, 2), 0) / (n - 1),
        )
      : null;

  const cvPct = sd !== null && mean !== 0 ? (sd / Math.abs(mean)) * 100 : null;
  const biasPct =
    target.mean !== 0 ? ((mean - target.mean) / Math.abs(target.mean)) * 100 : null;

  let sigma: number | null = null;
  let qgi: number | null = null;
  let qgiDiagnosis: SummaryStatsResult['qgiDiagnosis'] = null;

  if (
    teaPct !== undefined &&
    teaPct !== null &&
    teaPct > 0 &&
    cvPct !== null &&
    cvPct > 0 &&
    biasPct !== null
  ) {
    sigma = (teaPct - Math.abs(biasPct)) / cvPct;
    if (sigma < 4.0) {
      qgi = Math.abs(biasPct) / (1.5 * cvPct);
      qgiDiagnosis =
        qgi < 0.8 ? 'IMPRECISION' : qgi > 1.2 ? 'INACCURACY_BIAS' : 'IMPRECISION_AND_INACCURACY';
    }
  }

  return {
    n,
    observedMean: round4(mean),
    observedSd: sd !== null ? round4(sd) : null,
    cvPct: cvPct !== null ? round2(cvPct) : null,
    biasPct: biasPct !== null ? round2(biasPct) : null,
    sigma: sigma !== null ? round2(sigma) : null,
    qgi: qgi !== null ? round2(qgi) : null,
    qgiDiagnosis,
  };
}

/**
 * 20-Point / 10-Day Control Lot Limit Establishment Wizard math (`improvement.md` §8.2).
 * Applies single-pass outlier exclusion (`|x - provisionalMean| > 3 * provisionalSd`).
 */
export function establishLimits(
  provisionalTarget: TargetRef,
  overlapPoints: readonly StatsPoint[],
  config: LimitEstablishmentConfig = {},
): EstablishLimitsResult {
  if (!Number.isFinite(provisionalTarget.mean) || !Number.isFinite(provisionalTarget.sd) || provisionalTarget.sd <= 0) {
    return {
      ready: false,
      reason: 'Provisional target SD must be strictly positive.',
      nTotal: 0,
      nDistinctDays: 0,
      nIncluded: 0,
      nExcluded: 0,
      excludedPoints: [],
      establishedMean: null,
      establishedSd: null,
      cvPct: null,
      deltaMeanPct: null,
      deltaSdPct: null,
    };
  }

  const minPoints = config.minPoints ?? 20;
  const minDays = config.minDays ?? 10;
  const tz = config.timezone ?? 'UTC';

  const eligible = overlapPoints.filter(
    (p) =>
      (p.status === 'accepted' || p.status === 'warning') &&
      !p.excludeFromStats &&
      Number.isFinite(p.value),
  );

  const distinctDays = new Set(eligible.map((p) => toLocalDayKey(p.at, tz)));
  const excludedPoints: StatsPoint[] = [];
  const includedPoints: StatsPoint[] = [];

  // Single-pass >3 SD outlier exclusion against provisional insert target
  for (const p of eligible) {
    if (Math.abs(p.value - provisionalTarget.mean) > 3 * provisionalTarget.sd) {
      excludedPoints.push(p);
    } else {
      includedPoints.push(p);
    }
  }

  if (eligible.length < minPoints) {
    return {
      ready: false,
      reason: `Need at least ${minPoints} accepted/warning points (currently ${eligible.length}).`,
      nTotal: eligible.length,
      nDistinctDays: distinctDays.size,
      nIncluded: includedPoints.length,
      nExcluded: excludedPoints.length,
      excludedPoints,
      establishedMean: null,
      establishedSd: null,
      cvPct: null,
      deltaMeanPct: null,
      deltaSdPct: null,
    };
  }

  if (distinctDays.size < minDays) {
    return {
      ready: false,
      reason: `Need points across at least ${minDays} distinct days (currently ${distinctDays.size}).`,
      nTotal: eligible.length,
      nDistinctDays: distinctDays.size,
      nIncluded: includedPoints.length,
      nExcluded: excludedPoints.length,
      excludedPoints,
      establishedMean: null,
      establishedSd: null,
      cvPct: null,
      deltaMeanPct: null,
      deltaSdPct: null,
    };
  }

  const n = includedPoints.length;
  if (n < 2) {
    return {
      ready: false,
      reason: 'Insufficient points remain after one-pass >3 SD outlier exclusion.',
      nTotal: eligible.length,
      nDistinctDays: distinctDays.size,
      nIncluded: n,
      nExcluded: excludedPoints.length,
      excludedPoints,
      establishedMean: null,
      establishedSd: null,
      cvPct: null,
      deltaMeanPct: null,
      deltaSdPct: null,
    };
  }

  const mean = includedPoints.reduce((acc, p) => acc + p.value, 0) / n;
  const sd = Math.sqrt(
    includedPoints.reduce((acc, p) => acc + Math.pow(p.value - mean, 2), 0) / (n - 1),
  );
  const cvPct = mean !== 0 ? (sd / Math.abs(mean)) * 100 : null;
  const deltaMeanPct =
    provisionalTarget.mean !== 0
      ? ((mean - provisionalTarget.mean) / Math.abs(provisionalTarget.mean)) * 100
      : null;
  const deltaSdPct = ((sd - provisionalTarget.sd) / provisionalTarget.sd) * 100;

  return {
    ready: true,
    reason: null,
    nTotal: eligible.length,
    nDistinctDays: distinctDays.size,
    nIncluded: n,
    nExcluded: excludedPoints.length,
    excludedPoints,
    establishedMean: round4(mean),
    establishedSd: round4(sd),
    cvPct: cvPct !== null ? round2(cvPct) : null,
    deltaMeanPct: deltaMeanPct !== null ? round2(deltaMeanPct) : null,
    deltaSdPct: round2(deltaSdPct),
  };
}
