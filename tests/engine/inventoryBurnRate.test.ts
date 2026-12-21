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
});
