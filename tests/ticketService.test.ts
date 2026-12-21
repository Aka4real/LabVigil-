import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = {
  labs: new Map<string, Record<string, unknown>>(),
  members: [] as Array<Record<string, unknown>>,
  tickets: new Map<string, Record<string, unknown>>(),
  events: [] as Array<Record<string, unknown>>,
  comments: [] as Array<Record<string, unknown>>,
  assays: new Map<string, Record<string, unknown>>(),
  limits: [] as Array<Record<string, unknown>>,
  qcEvents: new Map<string, Record<string, unknown>>(),
  runs: [] as Array<Record<string, unknown>>,
  values: [] as Array<Record<string, unknown>>,
};

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          const q = query.replace(/\s+/g, ' ').trim();
          if (/SELECT `settings_json` FROM `labs`/i.test(q)) {
            const l = db.labs.get(String(bound[0]));
            return { rows: l ? [l] : [] };
          }
          if (/SELECT `user_id`, `role`, `status` FROM `lab_memberships`/i.test(q)) {
            return { rows: db.members.filter((m) => m.lab_id === bound[0] && m.status === 'active') };
          }
          if (/SELECT COUNT\(\*\) AS cnt FROM `tickets`/i.test(q)) {
            return { rows: [{ cnt: Array.from(db.tickets.values()).filter((t) => t.lab_id === bound[0]).length }] };
          }
          if (/SELECT `assigned_to` FROM `tickets`/i.test(q)) {
            return { rows: Array.from(db.tickets.values()).filter((t) => t.lab_id === bound[0] && t.status !== 'closed') };
          }
          if (/INSERT INTO `tickets`/i.test(q)) {
            db.tickets.set(String(bound[0]), {
              id: bound[0], lab_id: bound[1], number: bound[2], type: bound[3], severity: bound[4],
              status: bound[5], title: bound[6], assay_id: bound[7], instrument_id: bound[8],
              qc_event_id: bound[9], lot_id: bound[10], linked_capa_key: bound[11], jira_issue_key: bound[12],
              raised_by: bound[13], assigned_to: bound[14], escalation_level: bound[15], ack_due_at: bound[16],
              checklist_json: bound[20], suspected_root_cause: bound[21], suspects_json: bound[22],
              repeat_qc_verified: 0, effectiveness_verified: 0, self_closure_warning: 0, version: 1,
              created_at: bound[35],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `tickets` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            const t = db.tickets.get(String(bound[1]));
            return { rows: t && t.lab_id === bound[0] ? [t] : [] };
          }
          if (/SELECT \* FROM `tickets` WHERE `lab_id` = \? AND `status` = 'open' AND `escalation_level` < 2/i.test(q)) {
            return {
              rows: Array.from(db.tickets.values()).filter(
                (t) => t.lab_id === bound[0] && t.status === 'open' && Number(t.escalation_level) < 2 && String(t.ack_due_at) <= String(bound[1]),
              ),
            };
          }
          if (/UPDATE `tickets` SET `escalation_level` = \?, `assigned_to` = \?/i.test(q)) {
            const t = db.tickets.get(String(bound[4]));
            if (t) {
              t.escalation_level = bound[0];
              t.assigned_to = bound[1];
              t.ack_due_at = bound[2];
            }
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/UPDATE `tickets` SET `status` = 'acknowledged'/i.test(q)) {
            const t = db.tickets.get(String(bound[2]));
            if (t) {
              t.status = 'acknowledged';
              t.acknowledged_at = bound[0];
              t.version = Number(t.version) + 1;
            }
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/UPDATE `tickets` SET `status` = \?, `checklist_json`/i.test(q)) {
            const t = db.tickets.get(String(bound[12]));
            if (t) {
              t.status = bound[0];
              t.checklist_json = bound[1];
              t.suspected_root_cause = bound[2];
              t.root_cause = bound[3];
              t.root_cause_note = bound[4];
              t.corrective_action = bound[5];
              t.preventive_action = bound[6];
              t.preventive_owner = bound[7];
              t.target_completion_date = bound[8];
              t.effectiveness_verified = bound[9];
              t.patient_impact_json = bound[10];
              t.version = Number(t.version) + 1;
            }
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/UPDATE `tickets` SET `repeat_qc_run_id` = \?, `repeat_qc_verified` = 1/i.test(q)) {
            const t = db.tickets.get(String(bound[2]));
            if (t) {
              t.repeat_qc_run_id = bound[0];
              t.repeat_qc_verified = 1;
            }
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/UPDATE `tickets` SET `status` = 'closed'/i.test(q)) {
            const t = db.tickets.get(String(bound[4]));
            if (t) {
              t.status = 'closed';
              t.self_closure_warning = bound[2];
              t.version = Number(t.version) + 1;
            }
            return { rows: { affectedRows: t ? 1 : 0 } };
          }
          if (/INSERT INTO `ticket_events`/i.test(q)) {
            db.events.push({ id: bound[0], ticket_id: bound[2], event_type: bound[3], detail: bound[5] });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `lab_assays` WHERE `id` = \? AND `lab_id` = \?/i.test(q)) {
            const a = db.assays.get(String(bound[0]));
            return { rows: a && a.lab_id === bound[1] ? [a] : [] };
          }
          if (/SELECT \* FROM `lab_assays` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            const a = db.assays.get(String(bound[1]));
            return { rows: a && a.lab_id === bound[0] ? [a] : [] };
          }
          if (/UPDATE `lab_assays` SET `lock_status` = 'IN_CONTROL'/i.test(q)) {
            const a = db.assays.get(String(bound[1]));
            if (a) { a.lock_status = 'IN_CONTROL'; a.reporting_status = 'RELEASED'; }
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `qc_control_limit_versions`/i.test(q)) {
            return { rows: db.limits.filter((l) => l.lab_id === bound[0] && l.assay_id === bound[1]) };
          }
          if (/INSERT INTO `qc_events`/i.test(q)) {
            db.qcEvents.set(String(bound[0]), { id: bound[0], lab_id: bound[1], assay_id: bound[2], event_date: bound[5], trigger_kind: bound[6], due_at: bound[7], status: bound[8] });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `qc_events` WHERE `lab_id` = \? AND `assay_id` = \?/i.test(q)) {
            return { rows: Array.from(db.qcEvents.values()) };
          }
          if (/INSERT INTO `qc_runs`/i.test(q)) {
            db.runs.push({ id: bound[0], verdict: bound[18], attempt_no: bound[27] });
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

import {
  createTicket,
  escalateOverdueTicketsForLab,
  resolveAndCloseTicket,
  submitPostEscalationQcFromTicket,
  updateTicketInvestigation,
} from '../src/services/ticketService';
import { ScopedActor } from '../src/storage/scopedRepo';

const TECH: ScopedActor = { accountId: 'acc-tech', labId: 'lab-1', role: 'technician', status: 'active' };
const SR: ScopedActor = { accountId: 'acc-sr', labId: 'lab-1', role: 'senior_scientist', status: 'active' };
const DIR: ScopedActor = { accountId: 'acc-dir', labId: 'lab-1', role: 'director', status: 'active' };

describe('M6 Unified Tickets, 60-min SLA Escalation, Post-Escalation QC & Critical Lock', () => {
  beforeEach(() => {
    db.labs.clear();
    db.members.length = 0;
    db.tickets.clear();
    db.events.length = 0;
    db.comments.length = 0;
    db.assays.clear();
    db.limits.length = 0;
    db.qcEvents.clear();
    db.runs.length = 0;
    db.values.length = 0;

    db.labs.set('lab-1', { settings_json: JSON.stringify({ ticket_ack_minutes: 60, default_max_retries: 0 }) });
    db.members.push(
      { lab_id: 'lab-1', user_id: 'acc-sr', role: 'senior_scientist', status: 'active' },
      { lab_id: 'lab-1', user_id: 'acc-dep', role: 'deputy_director', status: 'active' },
      { lab_id: 'lab-1', user_id: 'acc-dir', role: 'director', status: 'active' },
    );
    db.assays.set('assay-alt', {
      id: 'assay-alt', lab_id: 'lab-1', code: 'ALT', name: 'ALT', department: 'Chemistry',
      control_levels: 2, policy_version: 'v1', rule_mode: 'CLASSIC_MULTIRULE',
      active_rules_json: JSON.stringify(['1_3s']), lock_status: 'OUT_OF_CONTROL', reporting_status: 'HOLD_QC_FAILURE', active: 1,
    });
    db.limits.push(
      { id: 'lim-1', lab_id: 'lab-1', assay_id: 'assay-alt', control_lot_id: 'ctrl-1', level_no: 1, target_mean: 40, target_sd: 2 },
      { id: 'lim-2', lab_id: 'lab-1', assay_id: 'assay-alt', control_lot_id: 'ctrl-2', level_no: 2, target_mean: 120, target_sd: 5 },
    );
  });

  it('escalates unacknowledged tickets Sr Sci -> Dep Dir -> Dir on 60-min hops', async () => {
    const t = await createTicket({
      labId: 'lab-1', actor: TECH, type: 'qc_failure', severity: 'high', title: 'ALT L2 +3.3 SD', assayId: 'assay-alt',
    });
    expect(t.assignedTo).toBe('acc-sr');

    const future1 = new Date(Date.now() + 65 * 60_000).toISOString();
    const h1 = await escalateOverdueTicketsForLab({ labId: 'lab-1', nowIso: future1 });
    expect(h1.escalatedCount).toBe(1);
    expect(db.tickets.get(t.id)!.assigned_to).toBe('acc-dep');
    expect(db.tickets.get(t.id)!.escalation_level).toBe(1);

    const future2 = new Date(Date.now() + 140 * 60_000).toISOString();
    const h2 = await escalateOverdueTicketsForLab({ labId: 'lab-1', nowIso: future2 });
    expect(h2.escalatedCount).toBe(1);
    expect(db.tickets.get(t.id)!.assigned_to).toBe('acc-dir');
    expect(db.tickets.get(t.id)!.escalation_level).toBe(2);
  });

  it('runs post-escalation QC exempt from max_retries, enforces critical close lock, and flags self-closure', async () => {
    const t = await createTicket({
      labId: 'lab-1', actor: SR, type: 'qc_failure', severity: 'critical', title: 'ALT repeated failure', assayId: 'assay-alt',
    });

    const qcRes = await submitPostEscalationQcFromTicket({
      labId: 'lab-1',
      actor: SR,
      ticketId: t.id,
      qcInput: {
        assayId: 'assay-alt',
        reagentLotId: 'rlot-1',
        observations: [
          { levelNo: 1, value: 40, controlLotId: 'ctrl-1' },
          { levelNo: 2, value: 120, controlLotId: 'ctrl-2' },
        ],
      },
    });
    expect(qcRes.ok).toBe(true);
    expect(qcRes.tags).toContain('post-escalation');

    await updateTicketInvestigation({
      labId: 'lab-1',
      actor: SR,
      ticketId: t.id,
      rootCause: 'calibration',
      correctiveAction: 'Recalibrated assay and verified fresh QC run.',
      patientImpact: { needsReview: 'no', notes: 'No patient runs between QC runs', countReviewed: 0, countRepeated: 0 },
    });

    // Senior Scientist blocked from closing critical ticket
    await expect(resolveAndCloseTicket({ labId: 'lab-1', actor: SR, ticketId: t.id })).rejects.toThrow(/not authorized/i);

    // Director closes critical ticket cleanly and clears assay
    const closed = await resolveAndCloseTicket({ labId: 'lab-1', actor: DIR, ticketId: t.id });
    expect(closed.investigationResolved).toBe(true);
    expect(closed.qcAcceptable).toBe(true);
    expect(closed.assayClearedForRoutineUse).toBe(true);
    expect(db.assays.get('assay-alt')!.lock_status).toBe('IN_CONTROL');

    // Self-closure soft warning when raisedBy === actor without second reviewer
    const selfT = await createTicket({
      labId: 'lab-1', actor: DIR, type: 'other', severity: 'medium', title: 'Minor SOP note',
    });
    const selfClose = await resolveAndCloseTicket({ labId: 'lab-1', actor: DIR, ticketId: selfT.id });
    expect(selfClose.selfClosureWarning).toBe(true);
  });
});
