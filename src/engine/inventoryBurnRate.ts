/**
 * Pure Batch Inventory, Onboard Stability, Burn-Rate & Lot Eligibility Engine.
 * Strictly zero `@forge/*`, React, DOM, or database imports.
 */

export type LotCategory = 'reagent' | 'control' | 'calibrator' | 'consumable' | 'other';

export type LotStatus =
  | 'quarantine'
  | 'released'
  | 'in_use'
  | 'low_stock'
  | 'quarantined'
  | 'expired'
  | 'recalled'
  | 'depleted'
  | 'discarded';

export const BLOCKED_LOT_STATUSES: ReadonlySet<LotStatus> = new Set([
  'quarantine',
  'quarantined',
  'expired',
  'recalled',
  'depleted',
  'discarded',
]);

export interface BurnRateInput {
  readonly remainingUnits: number;
  readonly unitsPerQcLevel: number;
  readonly controlLevels: number;
  readonly totalConsumedLast14Days: number;
}

export interface BurnRateResult {
  readonly remainingUnits: number;
  readonly qcUnitsPerRun: number;
  readonly qcRunsRemaining: number;
  readonly dailyBurnRate: number;
  readonly estimatedDaysRemaining: number | null;
  readonly isEstimate: true;
  readonly label: 'Estimate';
}

export interface StockAlertFinding {
  readonly alertType:
    | 'low_stock_threshold'
    | 'low_stock_pct_1'
    | 'low_stock_pct_2'
    | 'low_days_remaining'
    | 'expiry_30d'
    | 'expiry_14d'
    | 'expiry_7d'
    | 'expired'
    | 'open_stability_80pct'
    | 'open_stability_48h'
    | 'open_stability_expired'
    | 'no_usable_lot';
  readonly severity: 'info' | 'warning' | 'critical';
  readonly message: string;
}

export interface StockAlertEvalInput {
  readonly lotId: string;
  readonly lotNumber: string;
  readonly totalUnits: number;
  readonly remainingUnits: number;
  readonly lowStockThresholdUnits?: number | null;
  readonly alertPct1?: number;
  readonly alertPct2?: number;
  readonly alertDays?: number;
  readonly expiryDate: string; // YYYY-MM-DD
  readonly openedAt?: string | null; // ISO-8601 UTC
  readonly openStabilityDays?: number | null;
  readonly openExpiry?: string | null; // YYYY-MM-DD or ISO
  readonly estimatedDaysRemaining: number | null;
  readonly status: LotStatus;
  readonly nowIso?: string;
}

export interface LotEligibilityResult {
  readonly eligible: boolean;
  readonly warnings: string[];
  readonly blockReason: string | null;
}

function toUtcDateOnlyMs(dateOrIso: string): number {
  const trimmed = dateOrIso.trim();
  const datePart = trimmed.slice(0, 10);
  const parsed = Date.parse(`${datePart}T00:00:00.000Z`);
  return parsed;
}

function toDateStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Computes effective open-vial expiry date capped at printed shelf expiry date:
 * `min(openedAt + openStabilityDays, shelfExpiryDate)`.
 */
export function computeOpenExpiry(
  openedAt: string | null | undefined,
  openStabilityDays: number | null | undefined,
  shelfExpiryDate: string,
): string | null {
  if (!openedAt || !openStabilityDays || openStabilityDays <= 0) {
    return null;
  }
  const openedMs = Date.parse(openedAt);
  const shelfMs = toUtcDateOnlyMs(shelfExpiryDate);
  if (Number.isNaN(openedMs) || Number.isNaN(shelfMs)) {
    return null;
  }
  const stabilityMs = openedMs + openStabilityDays * 86_400_000;
  return toDateStr(Math.min(stabilityMs, shelfMs));
}

export function computeStabilityPercentElapsed(
  openedAt: string | null | undefined,
  openStabilityDays: number | null | undefined,
  nowIso: string = new Date().toISOString(),
): number | null {
  if (!openedAt || !openStabilityDays || openStabilityDays <= 0) {
    return null;
  }
  const openedMs = Date.parse(openedAt);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(openedMs) || Number.isNaN(nowMs)) {
    return null;
  }
  const elapsedDays = Math.max(0, (nowMs - openedMs) / 86_400_000);
  return Math.round((elapsedDays / openStabilityDays) * 1000) / 10;
}

export function computeBurnRate(input: BurnRateInput): BurnRateResult {
  const remaining = Math.max(0, input.remainingUnits);
  const unitsPerLevel = Math.max(0.0001, input.unitsPerQcLevel);
  const levels = Math.max(1, input.controlLevels);
  const qcUnitsPerRun = unitsPerLevel * levels;
  const qcRunsRemaining = Math.floor(remaining / qcUnitsPerRun);
  const consumed14 = Math.max(0, input.totalConsumedLast14Days);
  const dailyBurnRate = Math.round((consumed14 / 14) * 1000) / 1000;
  const estimatedDaysRemaining =
    dailyBurnRate > 0 ? Math.floor(remaining / dailyBurnRate) : null;

  return {
    remainingUnits: remaining,
    qcUnitsPerRun,
    qcRunsRemaining,
    dailyBurnRate,
    estimatedDaysRemaining,
    isEstimate: true,
    label: 'Estimate',
  };
}

export function evaluateStockAlerts(input: StockAlertEvalInput): StockAlertFinding[] {
  const findings: StockAlertFinding[] = [];
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const pct1 = input.alertPct1 ?? 25;
  const pct2 = input.alertPct2 ?? 10;
  const alertDays = input.alertDays ?? 7;

  // Quantity / threshold checks
  if (input.totalUnits > 0) {
    const pctRemaining = (Math.max(0, input.remainingUnits) / input.totalUnits) * 100;
    if (pctRemaining <= pct2) {
      findings.push({
        alertType: 'low_stock_pct_2',
        severity: 'critical',
        message: `Lot ${input.lotNumber} is critically low (${pctRemaining.toFixed(1)}% remaining, <= ${pct2}%).`,
      });
    } else if (pctRemaining <= pct1) {
      findings.push({
        alertType: 'low_stock_pct_1',
        severity: 'warning',
        message: `Lot ${input.lotNumber} is running low (${pctRemaining.toFixed(1)}% remaining, <= ${pct1}%).`,
      });
    }
  }

  if (
    input.lowStockThresholdUnits !== undefined &&
    input.lowStockThresholdUnits !== null &&
    input.remainingUnits <= input.lowStockThresholdUnits
  ) {
    findings.push({
      alertType: 'low_stock_threshold',
      severity: 'warning',
      message: `Lot ${input.lotNumber} reached minimum threshold (${input.remainingUnits} <= ${input.lowStockThresholdUnits}).`,
    });
  }

  if (
    input.estimatedDaysRemaining !== null &&
    input.estimatedDaysRemaining < alertDays
  ) {
    findings.push({
      alertType: 'low_days_remaining',
      severity: input.estimatedDaysRemaining <= 2 ? 'critical' : 'warning',
      message: `Lot ${input.lotNumber} has an estimated ${input.estimatedDaysRemaining} day(s) remaining (< ${alertDays} days).`,
    });
  }

  // Printed shelf expiry checks
  const shelfMs = toUtcDateOnlyMs(input.expiryDate);
  if (!Number.isNaN(shelfMs) && !Number.isNaN(nowMs)) {
    const daysToExpiry = Math.ceil((shelfMs - nowMs) / 86_400_000);
    if (daysToExpiry < 0) {
      findings.push({
        alertType: 'expired',
        severity: 'critical',
        message: `Lot ${input.lotNumber} expired on ${input.expiryDate}. Do not use.`,
      });
    } else if (daysToExpiry <= 7) {
      findings.push({
        alertType: 'expiry_7d',
        severity: 'critical',
        message: `Lot ${input.lotNumber} expires in ${daysToExpiry} day(s) (${input.expiryDate}).`,
      });
    } else if (daysToExpiry <= 14) {
      findings.push({
        alertType: 'expiry_14d',
        severity: 'warning',
        message: `Lot ${input.lotNumber} expires in ${daysToExpiry} day(s) (${input.expiryDate}).`,
      });
    } else if (daysToExpiry <= 30) {
      findings.push({
        alertType: 'expiry_30d',
        severity: 'info',
        message: `Lot ${input.lotNumber} expires in ${daysToExpiry} day(s) (${input.expiryDate}).`,
      });
    }
  }

  // Opened / onboard stability checks
  const openExpiry =
    input.openExpiry ??
    computeOpenExpiry(input.openedAt, input.openStabilityDays, input.expiryDate);
  if (openExpiry && !Number.isNaN(nowMs)) {
    const openExpMs =
      openExpiry.length === 10
        ? Date.parse(`${openExpiry}T23:59:59.000Z`)
        : Date.parse(openExpiry);
    const hoursLeft = (openExpMs - nowMs) / 3_600_000;
    if (hoursLeft < 0) {
      findings.push({
        alertType: 'open_stability_expired',
        severity: 'critical',
        message: `Opened stability for lot ${input.lotNumber} expired on ${openExpiry.slice(0, 10)}.`,
      });
    } else if (hoursLeft <= 48) {
      findings.push({
        alertType: 'open_stability_48h',
        severity: 'warning',
        message: `Opened stability for lot ${input.lotNumber} expires within ${Math.ceil(hoursLeft)} hour(s).`,
      });
    }
  }

  const pctElapsed = computeStabilityPercentElapsed(
    input.openedAt,
    input.openStabilityDays,
    nowIso,
  );
  if (pctElapsed !== null && pctElapsed > 80 && pctElapsed <= 100) {
    findings.push({
      alertType: 'open_stability_80pct',
      severity: 'warning',
      message: `Lot ${input.lotNumber} has used ${pctElapsed}% of its onboard stability window.`,
    });
  }

  return findings;
}

/**
 * Checks whether a reagent, QC control, or calibrator lot may be selected in
 * daily QC or calibration workflows. Blocks quarantine/expired/depleted lots
 * and control lots lacking active Mean/SD targets; warns above 80% onboard stability.
 */
export function checkLotQcEligibility(params: {
  lotType: LotCategory;
  lotNumber: string;
  status: LotStatus;
  expiryDate: string;
  openedAt?: string | null;
  openStabilityDays?: number | null;
  openExpiry?: string | null;
  remainingUnits?: number;
  hasActiveControlTargets?: boolean;
  nowIso?: string;
}): LotEligibilityResult {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const warnings: string[] = [];

  if (BLOCKED_LOT_STATUSES.has(params.status)) {
    return {
      eligible: false,
      warnings,
      blockReason: `Lot ${params.lotNumber} cannot be used because its status is '${params.status}'.`,
    };
  }

  if (params.remainingUnits !== undefined && params.remainingUnits <= 0) {
    return {
      eligible: false,
      warnings,
      blockReason: `Lot ${params.lotNumber} has no remaining units (depleted).`,
    };
  }

  const shelfMs = Date.parse(`${params.expiryDate.slice(0, 10)}T23:59:59.000Z`);
  if (!Number.isNaN(shelfMs) && !Number.isNaN(nowMs) && nowMs > shelfMs) {
    return {
      eligible: false,
      warnings,
      blockReason: `Lot ${params.lotNumber} is past its printed expiry date (${params.expiryDate}).`,
    };
  }

  const effOpenExpiry =
    params.openExpiry ??
    computeOpenExpiry(params.openedAt, params.openStabilityDays, params.expiryDate);
  if (effOpenExpiry && !Number.isNaN(nowMs)) {
    const openExpMs =
      effOpenExpiry.length === 10
        ? Date.parse(`${effOpenExpiry}T23:59:59.000Z`)
        : Date.parse(effOpenExpiry);
    if (!Number.isNaN(openExpMs) && nowMs > openExpMs) {
      return {
        eligible: false,
        warnings,
        blockReason: `Lot ${params.lotNumber} is past its open-vial stability expiry (${effOpenExpiry.slice(0, 10)}).`,
      };
    }
  }

  if (params.lotType === 'control' && params.hasActiveControlTargets === false) {
    return {
      eligible: false,
      warnings,
      blockReason: `Control lot ${params.lotNumber} needs active Mean and SD targets before it can be used for QC.`,
    };
  }

  const pctElapsed = computeStabilityPercentElapsed(
    params.openedAt,
    params.openStabilityDays,
    nowIso,
  );
  if (pctElapsed !== null && pctElapsed > 80) {
    warnings.push(
      `Lot ${params.lotNumber} is at ${pctElapsed}% of its onboard stability — plan a fresh vial soon.`,
    );
  }

  return {
    eligible: true,
    warnings,
    blockReason: null,
  };
}
