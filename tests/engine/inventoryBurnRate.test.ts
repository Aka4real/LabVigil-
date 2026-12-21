import { describe, expect, it } from 'vitest';
import {
  checkLotQcEligibility,
  computeBurnRate,
  computeOpenExpiry,
  computeStabilityPercentElapsed,
  evaluateStockAlerts,
} from '../../src/engine/inventoryBurnRate';

describe('Inventory Burn-Rate, Dual-Expiry & Eligibility Engine', () => {
  it('caps open-vial expiry at printed shelf expiry date', () => {
    expect(computeOpenExpiry('2026-12-01T08:00:00Z', 28, '2027-06-30')).toBe('2026-12-29');
    expect(computeOpenExpiry('2026-12-01T08:00:00Z', 28, '2026-12-10')).toBe('2026-12-10');
    expect(computeOpenExpiry(null, 28, '2027-06-30')).toBeNull();
  });

  it('computes estimated QC runs remaining, daily burn rate, and days remaining labeled Estimate', () => {
    const b = computeBurnRate({
      remainingUnits: 100,
      unitsPerQcLevel: 1,
      controlLevels: 2,
      totalConsumedLast14Days: 140,
    });
    expect(b.qcRunsRemaining).toBe(50);
    expect(b.dailyBurnRate).toBe(10);
    expect(b.estimatedDaysRemaining).toBe(10);
    expect(b.isEstimate).toBe(true);
    expect(b.label).toBe('Estimate');

    const noHist = computeBurnRate({
      remainingUnits: 100,
      unitsPerQcLevel: 1,
      controlLevels: 2,
      totalConsumedLast14Days: 0,
    });
    expect(noHist.estimatedDaysRemaining).toBeNull();
  });

  it('emits proactive alerts for 25%/10%, <7d, shelf expiry, and >80% onboard stability', () => {
    const alerts = evaluateStockAlerts({
      lotId: 'l1',
      lotNumber: 'LOT-8PCT',
      totalUnits: 500,
      remainingUnits: 40,
      expiryDate: '2026-12-30',
      openedAt: '2026-11-26T00:00:00Z',
      openStabilityDays: 30,
      estimatedDaysRemaining: 3,
      status: 'in_use',
      nowIso: '2026-12-21T00:00:00Z',
    });
    const types = alerts.map((a) => a.alertType);
    expect(types).toContain('low_stock_pct_2');
    expect(types).toContain('low_days_remaining');
    expect(types).toContain('expiry_14d');
    expect(types).toContain('open_stability_80pct');
    expect(computeStabilityPercentElapsed('2026-11-26T00:00:00Z', 30, '2026-12-21T00:00:00Z')).toBeGreaterThan(80);
  });

  it('blocks quarantine, expired, depleted, open-expired, and targetless control lots while warning >80%', () => {
    expect(
      checkLotQcEligibility({ lotType: 'reagent', lotNumber: 'R1', status: 'quarantine', expiryDate: '2028-01-01' }).eligible,
    ).toBe(false);
    expect(
      checkLotQcEligibility({ lotType: 'reagent', lotNumber: 'R2', status: 'in_use', expiryDate: '2020-01-01', nowIso: '2026-12-21T00:00:00Z' }).eligible,
    ).toBe(false);
    expect(
      checkLotQcEligibility({ lotType: 'reagent', lotNumber: 'R3', status: 'in_use', expiryDate: '2028-01-01', openedAt: '2026-11-01T00:00:00Z', openStabilityDays: 28, nowIso: '2026-12-21T00:00:00Z' }).eligible,
    ).toBe(false);
    expect(
      checkLotQcEligibility({ lotType: 'control', lotNumber: 'C1', status: 'released', expiryDate: '2028-01-01', hasActiveControlTargets: false }).eligible,
    ).toBe(false);

    const warn = checkLotQcEligibility({
      lotType: 'reagent',
      lotNumber: 'R4',
      status: 'in_use',
      expiryDate: '2028-01-01',
      openedAt: '2026-11-27T00:00:00Z',
      openStabilityDays: 28,
      nowIso: '2026-12-21T00:00:00Z',
    });
    expect(warn.eligible).toBe(true);
    expect(warn.warnings.length).toBeGreaterThan(0);
  });

  it('covers all alert thresholds, expiry windows, open-stability expiry, and depleted lot eligibility', () => {
    expect(computeOpenExpiry('bad-date', 28, '2027-06-30')).toBeNull();
    expect(computeStabilityPercentElapsed(null, 28)).toBeNull();
    expect(computeStabilityPercentElapsed('bad-date', 28)).toBeNull();

    const a1 = evaluateStockAlerts({
      lotId: 'l2', lotNumber: 'LOT-WARN', totalUnits: 100, remainingUnits: 20,
      lowStockThresholdUnits: 25, alertPct1: 25, alertPct2: 10, alertDays: 7,
      expiryDate: '2026-12-25', openedAt: '2026-11-20T00:00:00Z', openStabilityDays: 30,
      estimatedDaysRemaining: 2, status: 'in_use', nowIso: '2026-12-21T00:00:00Z',
    }).map((a) => a.alertType);
    expect(a1).toEqual(expect.arrayContaining(['low_stock_pct_1', 'low_stock_threshold', 'low_days_remaining', 'expiry_7d', 'open_stability_expired']));

    const a2 = evaluateStockAlerts({
      lotId: 'l3', lotNumber: 'LOT-EXP', totalUnits: 100, remainingUnits: 50,
      expiryDate: '2026-12-10', openedAt: '2026-11-22T12:00:00Z', openStabilityDays: 30,
      estimatedDaysRemaining: null, status: 'in_use', nowIso: '2026-12-21T00:00:00Z',
    }).map((a) => a.alertType);
    expect(a2).toEqual(expect.arrayContaining(['expired', 'open_stability_expired', 'open_stability_80pct']));

    const a3 = evaluateStockAlerts({
      lotId: 'l4', lotNumber: 'LOT-30D', totalUnits: 100, remainingUnits: 80,
      expiryDate: '2027-01-15', estimatedDaysRemaining: 30, status: 'released', nowIso: '2026-12-21T00:00:00Z',
    }).map((a) => a.alertType);
    expect(a3).toContain('expiry_30d');

    const a4 = evaluateStockAlerts({
      lotId: 'l5', lotNumber: 'LOT-48H', totalUnits: 100, remainingUnits: 80,
      expiryDate: '2027-06-01', openExpiry: '2026-12-22', estimatedDaysRemaining: 30,
      status: 'in_use', nowIso: '2026-12-21T00:00:00Z',
    }).map((a) => a.alertType);
    expect(a4).toContain('open_stability_48h');

    const depleted = checkLotQcEligibility({
      lotType: 'reagent', lotNumber: 'R-DEP', status: 'in_use', expiryDate: '2028-01-01', remainingUnits: 0,
    });
    expect(depleted.eligible).toBe(false);
    expect(depleted.blockReason).toMatch(/depleted/i);

    const openIsoExpired = checkLotQcEligibility({
      lotType: 'control', lotNumber: 'C-OPEN', status: 'in_use', expiryDate: '2028-01-01',
      openExpiry: '2026-12-01T00:00:00Z', nowIso: '2026-12-21T00:00:00Z', hasActiveControlTargets: true,
    });
    expect(openIsoExpired.eligible).toBe(false);
  });
});
