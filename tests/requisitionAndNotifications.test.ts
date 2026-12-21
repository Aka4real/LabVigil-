import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = {
  reqs: new Map<string, Record<string, unknown>>(),
  lines: [] as Array<Record<string, unknown>>,
  lots: new Map<string, Record<string, unknown>>(),
  tickets: new Map<string, Record<string, unknown>>(),
  notifs: [] as Array<Record<string, unknown>>,
  prefs: [] as Array<Record<string, unknown>>,
};

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          const q = query.replace(/\s+/g, ' ').trim();
          if (/SELECT COUNT\(\*\) AS cnt FROM `requisitions`/i.test(q)) {
            return { rows: [{ cnt: db.reqs.size }] };
          }
          if (/INSERT INTO `requisitions`/i.test(q)) {
            db.reqs.set(String(bound[0]), {
              id: bound[0], lab_id: bound[1], number: bound[2], status: bound[3],
              ticket_id: bound[4], supplier: bound[9], version: 1,
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/INSERT INTO `requisition_lines`/i.test(q)) {
            db.lines.push({
              id: bound[0], lab_id: bound[1], requisition_id: bound[2],
              product_id: bound[3], packs_requested: bound[4], packs_received: 0, units_per_pack: bound[6],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `requisitions` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            const r = db.reqs.get(String(bound[1]));
            return { rows: r ? [r] : [] };
          }
          if (/SELECT \* FROM `requisition_lines` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            return { rows: db.lines.filter((l) => l.id === bound[1]) };
          }
          if (/SELECT \* FROM `requisition_lines` WHERE `lab_id` = \? AND \(`requisition_id` = \?\)/i.test(q)) {
            return { rows: db.lines.filter((l) => l.requisition_id === bound[1]) };
          }
          if (/UPDATE `requisition_lines` SET `packs_received`/i.test(q)) {
            const l = db.lines.find((x) => x.id === bound[1]);
            if (l) l.packs_received = Number(l.packs_received) + Number(bound[0]);
            return { rows: { affectedRows: 1 } };
          }
          if (/UPDATE `requisitions` SET/i.test(q)) {
            const id = String(bound[bound.length - 3]);
            const r = db.reqs.get(id);
            if (r) { r.status = bound[0]; r.version = Number(r.version) + 1; }
            return { rows: { affectedRows: r ? 1 : 0 } };
          }
          if (/INSERT INTO `tickets`/i.test(q)) {
            db.tickets.set(String(bound[0]), { id: bound[0], lab_id: bound[1], number: bound[2], status: bound[5] });
            return { rows: { affectedRows: 1 } };
          }
          if (/UPDATE `tickets` SET `status` = 'closed'/i.test(q)) {
            const t = db.tickets.get(String(bound[3]));
            if (t) t.status = 'closed';
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/INSERT INTO `inventory_lots`/i.test(q)) {
            db.lots.set(String(bound[0]), { id: bound[0], status: bound[18] });
            return { rows: { affectedRows: 1 } };
          }
          if (/INSERT INTO `notifications`/i.test(q)) {
            db.notifs.push({ id: bound[0], recipient: bound[2], type: bound[3], priority: bound[4], title: bound[5] });
            return { rows: { affectedRows: 1 } };
          }
          if (/INSERT INTO `notification_prefs`/i.test(q)) {
            db.prefs.push({ lab_id: bound[1], account_id: bound[2], event_type: bound[3], muted: bound[4] });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT `muted` FROM `notification_prefs`/i.test(q)) {
            const p = db.prefs.find((x) => x.lab_id === bound[0] && x.account_id === bound[1] && x.event_type === bound[2]);
            return { rows: p ? [{ muted: p.muted }] : [] };
          }
          return { rows: [] };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import {
  emitNotification,
  updateNotificationPreference,
} from '../src/services/notificationService';
import {
  createRequisition,
  escalateForReorder,
  receiveFromRequisition,
  transitionRequisitionStatus,
} from '../src/services/requisitionService';
import { ScopedActor } from '../src/storage/scopedRepo';

const TECH: ScopedActor = { accountId: 'acc-tech', labId: 'lab-1', role: 'technician', status: 'active' };
const SR: ScopedActor = { accountId: 'acc-sr', labId: 'lab-1', role: 'senior_scientist', status: 'active' };
const DIR: ScopedActor = { accountId: 'acc-dir', labId: 'lab-1', role: 'director', status: 'active' };

describe('M8 Requisitions Pipeline & Unmutable Notifications', () => {
  beforeEach(() => {
    db.reqs.clear();
    db.lines.length = 0;
    db.lots.clear();
    db.tickets.clear();
    db.notifs.length = 0;
    db.prefs.length = 0;
  });

  it('Demo Step 10: low-stock reorder -> req -> tech approve blocked -> dir approve -> receive closes ticket', async () => {
    const esc = await escalateForReorder({ labId: 'lab-1', actor: SR, lotId: 'lot-8pct', note: '8% remaining' });
    expect(esc.ticket.type).toBe('stock_request');

    const req = await createRequisition({
      labId: 'lab-1',
      actor: SR,
      ticketId: esc.ticket.id,
      supplier: 'ELITech',
      currency: 'USD',
      lines: [{ productId: 'prod-alt', packsRequested: 2, unitsPerPack: 500, estimatedUnitCost: 120 }],
    });
    expect(req.totalEstimatedCost).toBe(240);

    // Technician is strictly server-blocked from approving requisitions
    await expect(
      transitionRequisitionStatus({ labId: 'lab-1', actor: TECH, requisitionId: req.id, nextStatus: 'approved' }),
    ).rejects.toThrow(/not authorized/i);

    // Director approves
    const app = await transitionRequisitionStatus({ labId: 'lab-1', actor: DIR, requisitionId: req.id, nextStatus: 'approved' });
    expect(app.status).toBe('approved');

    // Technician receives into inventory (prefilled) -> creates lot in quarantine & closes stock_request ticket
    const recv = await receiveFromRequisition({
      labId: 'lab-1',
      actor: TECH,
      requisitionId: req.id,
      lineId: req.lines[0]!.id,
      lotType: 'reagent',
      lotNumber: 'LOT-ALT-NEW',
      packsReceived: 2,
      unitsPerPack: 500,
      expiryDate: '2027-12-31',
    });
    expect(recv.requisitionStatus).toBe('received');
    expect(recv.closedTicketId).toBe(esc.ticket.id);
    expect(db.tickets.get(esc.ticket.id)!.status).toBe('closed');
  });

  it('refuses muting critical safety notifications while allowing muting non-critical ones', async () => {
    await expect(
      updateNotificationPreference({ labId: 'lab-1', actor: SR, eventType: 'qc_failed', muted: true }),
    ).rejects.toThrow(/UNMUTABLE_NOTIFICATION/i);

    await updateNotificationPreference({ labId: 'lab-1', actor: SR, eventType: 'daily_digest', muted: true });
    const mutedRes = await emitNotification({
      labId: 'lab-1', recipientAccountId: 'acc-sr', type: 'daily_digest', priority: 'info',
      title: 'Digest', body: 'Daily summary',
    });
    expect(mutedRes.muted).toBe(true);

    const critRes = await emitNotification({
      labId: 'lab-1', recipientAccountId: 'acc-sr', type: 'qc_failed', priority: 'critical',
      title: 'ALT Failed', body: 'ALT L2 exceeded 3 SD',
    });
    expect(critRes.delivered).toBe(true);
    expect(db.notifs).toHaveLength(1);
  });
});
