import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
  labs: new Map<string, Record<string, unknown>>(),
  assays: new Map<string, Record<string, unknown>>(),
  limits: [] as Array<Record<string, unknown>>,
  events: new Map<string, Record<string, unknown>>(),
  runs: [] as Array<Record<string, unknown>>,
  values: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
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
            const lab = state.labs.get(String(bound[0]));
            return { rows: lab ? [lab] : [] };
          }
          if (/SELECT \* FROM `lab_assays` WHERE `id` = \? AND `lab_id` = \?/i.test(q)) {
            const row = state.assays.get(String(bound[0]));
            return { rows: row && row.lab_id === bound[1] ? [row] : [] };
          }
          if (/SELECT \* FROM `lab_assays` WHERE `lab_id` = \?/i.test(q)) {
            return { rows: Array.from(state.assays.values()).filter((a) => a.lab_id === bound[0]) };
          }
          if (/UPDATE `lab_assays` SET `lock_status` = \?, `reporting_status` = \?/i.test(q)) {
            const row = state.assays.get(String(bound[3]));
            if (row && row.lab_id === bound[4]) {
              row.lock_status = bound[0];
              row.reporting_status = bound[1];
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }
          if (/SELECT \* FROM `qc_control_limit_versions`/i.test(q)) {
            return { rows: state.limits.filter((l) => l.lab_id === bound[0] && l.assay_id === bound[1]) };
          }
          if (/SELECT \* FROM `qc_events` WHERE `id` = \? AND `lab_id` = \?/i.test(q)) {
            const row = state.events.get(String(bound[0]));
            return { rows: row && row.lab_id === bound[1] ? [row] : [] };
          }
          if (/SELECT \* FROM `qc_events` WHERE `lab_id` = \? AND `assay_id` = \? AND `event_date` = \?/i.test(q)) {
            const rows = Array.from(state.events.values()).filter(
              (e) => e.lab_id === bound[0] && e.assay_id === bound[1] && e.event_date === bound[2],
            );
            return { rows };
          }
          if (/INSERT INTO `qc_events`/i.test(q)) {
            state.events.set(String(bound[0]), {
              id: bound[0],
              lab_id: bound[1],
              assay_id: bound[2],
              instrument_id: bound[3],
              slot_id: bound[4],
              event_date: bound[5],
              trigger_kind: bound[6],
              due_at: bound[7],
              status: bound[8],
              attempts_count: bound[9],
              cleared_at: bound[10],
              cleared_by: bound[11],
              created_at: bound[12],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/UPDATE `qc_events` SET `status` = \?, `attempts_count` = \?, `cleared_at` = \?/i.test(q)) {
            const row = state.events.get(String(bound[5]));
            if (row) {
              row.status = bound[0];
              row.attempts_count = bound[1];
              row.cleared_at = bound[2];
              row.cleared_by = bound[3];
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }
          if (/UPDATE `qc_events` SET `status` = \?, `attempts_count` = \?/i.test(q)) {
            const row = state.events.get(String(bound[3]));
            if (row) {
              row.status = bound[0];
              row.attempts_count = bound[1];
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }
          if (/SELECT \* FROM `qc_runs` WHERE `lab_id` = \? AND `client_request_id` = \?/i.test(q)) {
            return { rows: state.runs.filter((r) => r.lab_id === bound[0] && r.client_request_id === bound[1]) };
          }
          if (/SELECT `id`, `attempt_no`, `verdict` FROM `qc_runs` WHERE `lab_id` = \? AND `qc_event_id` = \?/i.test(q)) {
            return {
              rows: state.runs
                .filter((r) => r.lab_id === bound[0] && r.qc_event_id === bound[1] && r.verdict !== 'BLOCKED_REPEAT')
                .sort((a, b) => Number(b.attempt_no) - Number(a.attempt_no)),
            };
          }
          if (/SELECT COALESCE\(MAX\(`run_seq`\), 0\)/i.test(q)) {
            const maxSeq = state.runs
              .filter((r) => r.lab_id === bound[0] && r.assay_id === bound[1])
              .reduce((m, r) => Math.max(m, Number(r.run_seq)), 0);
            return { rows: [{ max_seq: maxSeq }] };
          }
          if (/SELECT `id`, `operator_account_id`, `verdict`, `assay_id` FROM `qc_runs` WHERE `id` = \? AND `lab_id` = \?/i.test(q)) {
            return { rows: state.runs.filter((r) => r.id === bound[0] && r.lab_id === bound[1]) };
          }
          if (/INSERT INTO `qc_runs`/i.test(q)) {
            state.runs.push({
              id: bound[0],
              lab_id: bound[1],
              assay_id: bound[2],
              reagent_lot_id: bound[3],
              control_lot_l1_id: bound[4],
              control_lot_l2_id: bound[5],
              limit_version_l1_id: bound[6],
              limit_version_l2_id: bound[7],
              policy_version: bound[8],
              run_seq: bound[9],
              run_timestamp: bound[10],
              operator_account_id: bound[11],
              l1_value: bound[12],
              l1_z: bound[13],
              l2_value: bound[14],
              l2_z: bound[15],
              verdict: bound[18],
              warnings_json: bound[19],
              rejections_json: bound[20],
              corrective_action_code: bound[22],
              corrective_note: bound[23],
              qc_event_id: bound[25],
              attempt_no: bound[27],
              parent_run_id: bound[28],
              calibration_id: bound[29],
              client_request_id: bound[30],
              trigger_kind: bound[31],
              post_escalation_run: bound[32],
              comment: bound[33],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT `level_no`, `measured_value`, `z_score`, `control_lot_id`, `voided_at`, `created_at` FROM `qc_values`/i.test(q)) {
            return {
              rows: state.values.filter(
                (v) => v.lab_id === bound[0] && v.assay_id === bound[1] && !v.voided_at && !v.exclude_from_stats,
              ),
            };
          }
          if (/SELECT \* FROM `qc_values` WHERE `id` = \? AND `lab_id` = \?/i.test(q)) {
            return { rows: state.values.filter((v) => v.id === bound[0] && v.lab_id === bound[1]) };
          }
          if (/INSERT INTO `qc_values`/i.test(q)) {
            state.values.push({
              id: bound[0],
              lab_id: bound[1],
              run_id: bound[2],
              assay_id: bound[3],
              level_no: bound[4],
              control_lot_id: bound[5],
              target_id: bound[6],
              measured_value: bound[7],
              z_score: bound[8],
              exclude_from_stats: bound[9],
              void_reason: bound[11],
              voided_by: bound[12],
              voided_at: bound[13],
              created_at: bound[14],
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/UPDATE `qc_values` SET `void_reason`/i.test(q)) {
            const v = state.values.find((x) => x.id === bound[4] && x.lab_id === bound[5]);
            if (v) {
              v.void_reason = bound[0];
              v.voided_by = bound[1];
              v.voided_at = bound[2];
              v.exclude_from_stats = 1;
              v.exclude_reason = bound[3];
            }
            return { rows: { affectedRows: v ? 1 : 0 } };
          }
          if (/INSERT INTO `audit_ledger`/i.test(q)) {
            state.audits.push({ raw: bound });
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

import { submitDailyQcRun, voidQcValue } from '../src/services/dailyQcService';
import { ScopedActor } from '../src/storage/scopedRepo';

const SCI: ScopedActor = { accountId: 'acc-sci', labId: 'lab-1', role: 'scientist', status: 'active' };
const SENIOR: ScopedActor = { accountId: 'acc-sr', labId: 'lab-1', role: 'senior_scientist', status: 'active' };

function seedAssay(maxRetriesOverride: number | null = null) {
  state.labs.set('lab-1', {
    settings_json: JSON.stringify({ default_max_retries: 2, backdate_gate_hours: 12 }),
  });
  state.assays.set('assay-glu', {
    id: 'assay-glu',
    lab_id: 'lab-1',
    code: 'GLU',
    name: 'Glucose',
    department: 'Chemistry',
    analyzer_id: 'Selectra ProM',
    instrument_id: 'inst-1',
    control_levels: 2,
    policy_version: 'v1',
    rule_mode: 'CLASSIC_MULTIRULE',
    active_rules_json: JSON.stringify(['1_2s', '1_3s', '2_2s', 'R_4s', '4_1s', '10_x']),
    lock_status: 'IN_CONTROL',
    reporting_status: 'RELEASED',
    max_retries_override: maxRetriesOverride,
    active: 1,
  });
  state.limits.push(
    {
      id: 'lim-l1',
      lab_id: 'lab-1',
      assay_id: 'assay-glu',
      control_lot_id: 'ctrl-1',
      level_no: 1,
      target_mean: 100,
      target_sd: 5,
    },
    {
      id: 'lim-l2',
      lab_id: 'lab-1',
      assay_id: 'assay-glu',
      control_lot_id: 'ctrl-2',
      level_no: 2,
      target_mean: 200,
      target_sd: 10,
    },
  );
}

describe('M4 Daily QC Flow & Retry-to-Lock State Machine', () => {
  beforeEach(() => {
    state.labs.clear();
    state.assays.clear();
    state.limits.length = 0;
    state.events.clear();
    state.runs.length = 0;
    state.values.length = 0;
    state.audits.length = 0;
    seedAssay(null);
  });

  it('Demo Steps 5 & 6: fails on 1-3s, blocks blind repeat, passes with corrective action & tags Passed after retry', async () => {
    const r1 = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      reagentLotId: 'rlot-1',
      clientRequestId: 'req-fail-1',
      observations: [
        { levelNo: 1, value: 118, controlLotId: 'ctrl-1' }, // +3.6 SD
        { levelNo: 2, value: 202, controlLotId: 'ctrl-2' }, // +0.2 SD
      ],
    });
    expect(r1.status).toBe('rejected');
    expect(r1.retriesRemaining).toBe(2);
    expect(r1.escalationRequired).toBe(false);
    expect(r1.firedRules.some((f) => f.rule === '1-3s')).toBe(true);

    // Idempotent resend with same clientRequestId does not insert a duplicate row
    const dup = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      reagentLotId: 'rlot-1',
      clientRequestId: 'req-fail-1',
      observations: [
        { levelNo: 1, value: 118, controlLotId: 'ctrl-1' },
        { levelNo: 2, value: 202, controlLotId: 'ctrl-2' },
      ],
    });
    expect(dup.deduplicated).toBe(true);
    expect(state.runs.length).toBe(1);

    // Blind repeat without corrective action -> BLOCKED_REPEAT
    const blocked = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      qcEventId: r1.qcEventId,
      reagentLotId: 'rlot-1',
      observations: [
        { levelNo: 1, value: 100, controlLotId: 'ctrl-1' },
        { levelNo: 2, value: 200, controlLotId: 'ctrl-2' },
      ],
    });
    expect(blocked.status).toBe('blocked_repeat');
    expect(blocked.errorCode).toBe('REPEAT_QC_BLOCKED');
    expect(blocked.retriesRemaining).toBe(2);

    // OTHER_WITH_NOTE without note is also blocked
    const badOther = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      qcEventId: r1.qcEventId,
      reagentLotId: 'rlot-1',
      correctiveActionCode: 'OTHER_WITH_NOTE',
      correctiveNote: '',
      observations: [
        { levelNo: 1, value: 100, controlLotId: 'ctrl-1' },
        { levelNo: 2, value: 200, controlLotId: 'ctrl-2' },
      ],
    });
    expect(badOther.status).toBe('blocked_repeat');

    // Valid corrective action passes and tags "Passed after retry"
    const recovered = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      qcEventId: r1.qcEventId,
      reagentLotId: 'rlot-1',
      correctiveActionCode: 'REMIXED_RERAN_VIAL',
      observations: [
        { levelNo: 1, value: 101, controlLotId: 'ctrl-1' },
        { levelNo: 2, value: 199, controlLotId: 'ctrl-2' },
      ],
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.status).toBe('accepted');
    expect(recovered.attemptNo).toBe(2);
    expect(recovered.tags).toContain('Passed after retry');
    expect(recovered.nextReportingStatus).toBe('RELEASED');
  });

  it('locks assay with HOLD_QC_FAILURE immediately when max_retries = 0', async () => {
    seedAssay(0);
    const r = await submitDailyQcRun({
      labId: 'lab-1',
      actor: SCI,
      assayId: 'assay-glu',
      reagentLotId: 'rlot-1',
      observations: [
        { levelNo: 1, value: 118, controlLotId: 'ctrl-1' },
        { levelNo: 2, value: 200, controlLotId: 'ctrl-2' },
      ],
    });
    expect(r.status).toBe('rejected');
    expect(r.escalationRequired).toBe(true);
    expect(r.nextReportingStatus).toBe('HOLD_QC_FAILURE');
  });

  it('exhausts retries when max_retries = 2 and locks assay on 3rd failed attempt', async () => {
    const r1 = await submitDailyQcRun({
      labId: 'lab-1', actor: SCI, assayId: 'assay-glu', reagentLotId: 'rlot-1',
      observations: [{ levelNo: 1, value: 118, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    expect(r1.escalationRequired).toBe(false);
    const r2 = await submitDailyQcRun({
      labId: 'lab-1', actor: SCI, assayId: 'assay-glu', qcEventId: r1.qcEventId, reagentLotId: 'rlot-1',
      correctiveActionCode: 'REMIXED_RERAN_VIAL',
      observations: [{ levelNo: 1, value: 119, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    expect(r2.escalationRequired).toBe(false);
    expect(r2.retriesRemaining).toBe(1);
    const r3 = await submitDailyQcRun({
      labId: 'lab-1', actor: SCI, assayId: 'assay-glu', qcEventId: r1.qcEventId, reagentLotId: 'rlot-1',
      correctiveActionCode: 'NEW_QC_VIAL',
      observations: [{ levelNo: 1, value: 120, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    expect(r3.escalationRequired).toBe(true);
    expect(r3.nextReportingStatus).toBe('HOLD_QC_FAILURE');
  });

  it('requires confirmation on >5 SD outliers', async () => {
    const outlier = await submitDailyQcRun({
      labId: 'lab-1', actor: SCI, assayId: 'assay-glu', reagentLotId: 'rlot-1',
      observations: [{ levelNo: 1, value: 130, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }], // +6 SD
    });
    expect(outlier.status).toBe('needs_outlier_confirmation');
    expect(state.runs.length).toBe(0);

    const confirmed = await submitDailyQcRun({
      labId: 'lab-1', actor: SCI, assayId: 'assay-glu', reagentLotId: 'rlot-1', outlierConfirmed: true,
      observations: [{ levelNo: 1, value: 130, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    expect(confirmed.status).toBe('rejected');
  });

  it('guards back-dating >12h to Senior Scientist or higher', async () => {
    const oldIso = new Date(Date.now() - 18 * 3_600_000).toISOString();
    await expect(
      submitDailyQcRun({
        labId: 'lab-1', actor: SCI, assayId: 'assay-glu', reagentLotId: 'rlot-1', runTimestampIso: oldIso,
        observations: [{ levelNo: 1, value: 100, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
      }),
    ).rejects.toThrow(/Senior Scientist/i);

    const srBackdate = await submitDailyQcRun({
      labId: 'lab-1', actor: SENIOR, assayId: 'assay-glu', reagentLotId: 'rlot-1', runTimestampIso: oldIso,
      observations: [{ levelNo: 1, value: 100, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    expect(srBackdate.ok).toBe(true);
  });

  it('blocks self-voiding own failed attempt while allowing Senior Scientist to void with reason', async () => {
    const r = await submitDailyQcRun({
      labId: 'lab-1', actor: SENIOR, assayId: 'assay-glu', reagentLotId: 'rlot-1',
      observations: [{ levelNo: 1, value: 118, controlLotId: 'ctrl-1' }, { levelNo: 2, value: 200, controlLotId: 'ctrl-2' }],
    });
    const valId = String(state.values[0]!.id);
    await expect(
      voidQcValue({ labId: 'lab-1', actor: SENIOR, qcValueId: valId, voidReason: 'Wrong sample cup' }),
    ).rejects.toThrow(/SELF_VOID/i);

    const otherSenior: ScopedActor = { accountId: 'acc-sr-2', labId: 'lab-1', role: 'senior_scientist', status: 'active' };
    const res = await voidQcValue({ labId: 'lab-1', actor: otherSenior, qcValueId: valId, voidReason: 'Transcription error verified' });
    expect(res.runId).toBe(r.runId);
    expect(state.values[0]!.voided_by).toBe('acc-sr-2');
    expect(state.runs[0]!.verdict).toBe('REJECT'); // original run verdict untouched
  });
});
