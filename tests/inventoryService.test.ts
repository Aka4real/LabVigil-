import { beforeEach, describe, expect, it, vi } from 'vitest';

const ledger: Array<{ lot_id: string; ref_type: string; ref_id: string; delta_units: number; kind: string }> = [];
const lots = new Map<string, Record<string, unknown>>();

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          if (/INSERT\s+(?:IGNORE\s+)?INTO\s+`stock_ledger`/i.test(query)) {
            const lotId = String(bound[2]);
            const kind = String(bound[4]);
            const delta = Number(bound[5]);
            const refType = String(bound[6]);
            const refId = String(bound[7]);
            const dup = ledger.some((l) => l.lot_id === lotId && l.ref_type === refType && l.ref_id === refId);
            if (dup) return { rows: { affectedRows: 0 } };
            ledger.push({ lot_id: lotId, kind, delta_units: delta, ref_type: refType, ref_id: refId });
            return { rows: { affectedRows: 1 } };
          }
          if (/COALESCE\(SUM\(`delta_units`\), 0\)/i.test(query)) {
            const lotId = String(bound[1]);
            const sum = ledger.filter((l) => l.lot_id === lotId).reduce((a, b) => a + b.delta_units, 0);
            return { rows: [{ bal: sum }] };
          }
          if (/INSERT INTO `inventory_lots`/i.test(query)) {
            lots.set(String(bound[0]), {
              id: bound[0],
              lab_id: bound[1],
              status: bound[18],
              expiry_date: bound[10],
              open_stability_days: bound[13],
              version: 1,
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `inventory_lots` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(query)) {
            const row = lots.get(String(bound[1]));
            return { rows: row ? [row] : [] };
          }
          if (/UPDATE `inventory_lots`/i.test(query)) {
            const id = String(bound[bound.length - 3]);
            const row = lots.get(id);
            if (row) {
              row.status = String(bound[0]);
              row.version = Number(row.version ?? 1) + 1;
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }
          if (/^\s*SELECT\b/i.test(query)) return { rows: [] };
          return { rows: { affectedRows: 1 } };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import {
  appendStockLedgerIdempotent,
  getLotRemainingUnits,
  logPatientTestTally,
  markLotOpenedInUse,
  receiveLot,
  releaseLot,
} from '../src/services/inventoryService';
import { ScopedActor } from '../src/storage/scopedRepo';

const TECH: ScopedActor = { accountId: 'acc-tech', labId: 'lab-1', role: 'technician', status: 'active' };
const SCI: ScopedActor = { accountId: 'acc-sci', labId: 'lab-1', role: 'scientist', status: 'active' };

describe('M3 Inventory Service & Append-Only Stock Ledger', () => {
  beforeEach(() => {
    ledger.length = 0;
    lots.clear();
  });

  it('starts received lots in quarantine, derives SUM balance, prevents double-debit, and tracks patient tally', async () => {
    const received = await receiveLot({
      labId: 'lab-1',
      actor: TECH,
      productId: 'prod-alt',
      lotType: 'reagent',
      lotNumber: 'LOT-R-001',
      packsReceived: 1,
      unitsPerPack: 500,
      expiryDate: '2027-12-31',
      openStabilityDays: 28,
    });
    expect(received.status).toBe('quarantine');
    expect(await getLotRemainingUnits('lab-1', received.id)).toBe(500);

    // Technician cannot release
    await expect(releaseLot({ labId: 'lab-1', actor: TECH, lotId: received.id })).rejects.toThrow(/not authorized/i);

    // Scientist releases, then opens on first use
    await releaseLot({ labId: 'lab-1', actor: SCI, lotId: received.id });
    const opened = await markLotOpenedInUse({ labId: 'lab-1', actor: SCI, lotId: received.id, openedAtIso: '2026-12-21T08:00:00Z' });
    expect(opened.status).toBe('in_use');
    expect(opened.openExpiry).toBe('2027-01-18');

    // Idempotent QC debit: running twice with same ref_id debits ONLY ONCE
    const d1 = await appendStockLedgerIdempotent({ labId: 'lab-1', lotId: received.id, kind: 'qc', deltaUnits: -2, refType: 'qc_run', refId: 'run-1', actorAccountId: 'acc-sci' });
    const d2 = await appendStockLedgerIdempotent({ labId: 'lab-1', lotId: received.id, kind: 'qc', deltaUnits: -2, refType: 'qc_run', refId: 'run-1', actorAccountId: 'acc-sci' });
    expect(d1.inserted).toBe(true);
    expect(d2.inserted).toBe(false);
    expect(await getLotRemainingUnits('lab-1', received.id)).toBe(498);

    // Scientist without override cannot adjust inventory; Senior Scientist can log end-of-shift tally
    await expect(
      logPatientTestTally({ labId: 'lab-1', actor: SCI, lotId: received.id, patientTestCount: 40 }),
    ).rejects.toThrow(/not authorized/i);
    const srSci: ScopedActor = { accountId: 'acc-sr-sci', labId: 'lab-1', role: 'senior_scientist', status: 'active' };
    const tally = await logPatientTestTally({ labId: 'lab-1', actor: srSci, lotId: received.id, patientTestCount: 40 });
    expect(tally.remainingUnits).toBe(458);
  });
});
