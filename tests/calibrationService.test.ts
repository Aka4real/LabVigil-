import { beforeEach, describe, expect, it, vi } from 'vitest';

const cals = new Map<string, Record<string, unknown>>();
const qcEvents: Array<Record<string, unknown>> = [];
const ledger: Array<Record<string, unknown>> = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          const q = query.replace(/\s+/g, ' ').trim();
          if (/INSERT INTO `calibrations`/i.test(q)) {
            cals.set(String(bound[0]), {
              id: bound[0],
              lab_id: bound[1],
              assay_id: bound[2],
              instrument_id: bound[3],
              calibrator_lot_id: bound[4],
              reagent_lot_id: bound[5],
              performed_at: bound[6],
              performed_by: bound[7],
              reason: bound[8],
              calibration_type: bound[9],
              factor_or_slope: bound[10],
              r_squared: bound[11],
              values_json: bound[12],
              acceptance_criteria: bound[13],
              outcome: bound[14],
              status: bound[15],
              expires_at: bound[16],
              reviewed_by: bound[17],
              reviewed_at: bound[18],
              remarks: bound[19],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `calibrations` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            const r = cals.get(String(bound[1]));
            return { rows: r ? [r] : [] };
          }
          if (/UPDATE `calibrations` SET `status` = 'superseded'/i.test(q)) {
            for (const row of cals.values()) {
              if (row.lab_id === bound[1] && row.assay_id === bound[2] && row.status === 'valid' && row.id !== bound[3]) {
                row.status = 'superseded';
              }
            }
            return { rows: { affectedRows: 1 } };
          }
          if (/UPDATE `calibrations` SET `status` = \?, `reviewed_by` = \?/i.test(q)) {
            const r = cals.get(String(bound[5]));
            if (r) {
              r.status = bound[0];
              r.reviewed_by = bound[1];
              r.reviewed_at = bound[2];
            }
            return { rows: { affectedRows: r ? 1 : 0 } };
          }
          if (/INSERT INTO `qc_events`/i.test(q)) {
            qcEvents.push({ id: bound[0], assay_id: bound[2], trigger_kind: bound[6] });
            return { rows: { affectedRows: 1 } };
          }
          if (/INSERT\s+(?:IGNORE\s+)?INTO\s+`stock_ledger`/i.test(q)) {
            const dup = ledger.some((l) => l.lot_id === bound[2] && l.ref_type === bound[6] && l.ref_id === bound[7]);
            if (dup) return { rows: { affectedRows: 0 } };
            ledger.push({ lot_id: bound[2], kind: bound[4], delta: bound[5], ref_type: bound[6], ref_id: bound[7] });
            return { rows: { affectedRows: 1 } };
          }
          if (/^\s*SELECT\b/i.test(q)) return { rows: [] };
          return { rows: { affectedRows: 1 } };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import { countersignCalibration, recordCalibration } from '../src/services/calibrationService';
import { ScopedActor } from '../src/storage/scopedRepo';

const TECH: ScopedActor = { accountId: 'acc-tech', labId: 'lab-1', role: 'technician', status: 'active' };
const SCI: ScopedActor = { accountId: 'acc-sci', labId: 'lab-1', role: 'scientist', status: 'active' };

describe('M5 Calibration Service & Triggered QC Hooks', () => {
  beforeEach(() => {
    cals.clear();
    qcEvents.length = 0;
    ledger.length = 0;
  });

  it('places technician calibration in pending_review, countersigns as Scientist, supersedes prior valid, debits calibrator, and triggers post_calibration QC', async () => {
    const first = await recordCalibration({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-chol',
      calibratorLotId: 'cal-lot-1',
      calibrationType: 'two_point',
      factorOrSlope: 1.01,
      rSquared: 0.999,
      outcome: 'passed',
    });
    expect(first.calibration.status).toBe('valid');
    expect(first.triggeredQcEventId).toBeTruthy();
    expect(ledger).toHaveLength(1);
    expect(qcEvents[0]!.trigger_kind).toBe('post_calibration');

    const techCal = await recordCalibration({
      labId: 'lab-1',
      actor: TECH,
      assayId: 'assay-chol',
      calibratorLotId: 'cal-lot-1',
      calibrationType: 'two_point',
      outcome: 'passed',
    });
    expect(techCal.calibration.status).toBe('pending_review');

    // Technician cannot countersign
    await expect(
      countersignCalibration({ labId: 'lab-1', actor: TECH, calibrationId: techCal.calibration.id, decision: 'approve' }),
    ).rejects.toThrow(/not authorized/i);

    const signed = await countersignCalibration({
      labId: 'lab-1',
      actor: SCI,
      calibrationId: techCal.calibration.id,
      decision: 'approve',
    });
    expect(signed.calibration.status).toBe('valid');
    expect(cals.get(first.calibration.id)!.status).toBe('superseded');
  });

  it('flags failed calibration with autoTicketRecommended=true', async () => {
    const failed = await recordCalibration({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-chol',
      calibrationType: 'multi_point',
      outcome: 'failed',
      remarks: 'Slope out of range',
    });
    expect(failed.calibration.status).toBe('failed');
    expect(failed.autoTicketRecommended).toBe(true);
  });
});
