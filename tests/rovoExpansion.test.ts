import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          if (/FROM `calibrations`/i.test(query)) {
            return { rows: [{ id: 'cal-1', assay_id: 'a-1', calibration_type: 'two_point', outcome: 'passed', status: 'valid', expires_at: '2027-01-01', remarks: 'Routine ok' }] };
          }
          if (/FROM `inventory_lots`/i.test(query)) {
            return { rows: [{ id: 'lot-1', lot_number: 'LOT-8PCT', total_units: 100, status: 'in_use', expiry_date: '2027-01-01' }] };
          }
          if (/SUM\(`delta_units`\)/i.test(query)) {
            return { rows: [{ bal: 8 }] };
          }
          if (/FROM `weekly_reviews`/i.test(query)) {
            return { rows: [{ id: 'wr-1', week_start: '2026-12-14', status: 'pending_review', due_at: '2026-12-23', signed_at: null, comment: 'Check ALT retry' }] };
          }
          if (/FROM `lab_assays`/i.test(query)) {
            return {
              rows: [{
                id: 'a-1', code: 'ALT', name: 'ALT', department: 'Chemistry', analyzer_id: 'SEL-01',
                is_poct: 0, goal_pack: 'CLIA_2025', tea_pct: 15, bias_pct: 2, cv_pct: 3, qgi_score: 0.9,
                rule_mode: 'CLASSIC_MULTIRULE', active_rules_json: JSON.stringify(['1_3s']), policy_version: 'v1',
                control_levels: 2, ep26_exempt: 0, lock_status: 'OUT_OF_CONTROL', version: 1,
                updated_at: '2026-12-20 08:00:00',
              }],
            };
          }
          if (/FROM `qc_runs`/i.test(query)) {
            return {
              rows: [{
                id: 'r-1', assay_id: 'a-1', reagent_lot_id: 'rlot-new', control_lot_l1_id: 'ctrl-1',
                control_lot_l2_id: 'ctrl-2', limit_version_l1_id: 'lv-1', limit_version_l2_id: 'lv-2',
                policy_version: 'v1', run_seq: 2, run_timestamp: '2026-12-20 08:00:00',
                operator_account_id: 'acc-1', l1_value: 46, l1_z: 3.1, l2_value: 120, l2_z: 0,
                verdict: 'REJECT', warnings_json: '[]', rejections_json: JSON.stringify([{ rule: '1_3s' }]),
              }],
            };
          }
          return { rows: [] };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(async () => ({ version: 'v012' })), set: vi.fn(), delete: vi.fn() } }));

import { handleRovoAction } from '../src/services/rovoRouter';

describe('M6 Rovo/MCP 4 New Read-Only Actions', () => {
  it('handles get-calibration-status with untrustedDataOnly envelope', async () => {
    const res = await handleRovoAction({ context: { moduleKey: 'get-calibration-status' }, labId: 'lab-1' });
    expect(res.ok).toBe(true);
    expect(res.readOnly).toBe(true);
    const cals = res.calibrations as Array<{ remarks: { untrustedDataOnly: boolean } }>;
    expect(cals[0]!.remarks.untrustedDataOnly).toBe(true);
  });

  it('handles get-inventory-burnrate with Estimate label and alert envelopes', async () => {
    const res = await handleRovoAction({ context: { moduleKey: 'get-inventory-burnrate' }, labId: 'lab-1' });
    expect(res.ok).toBe(true);
    expect(res.readOnly).toBe(true);
    const items = res.items as Array<{ label: string; alerts: Array<{ message: { untrustedDataOnly: boolean } }> }>;
    expect(items[0]!.label).toBe('Estimate');
    expect(items[0]!.alerts[0]!.message.untrustedDataOnly).toBe(true);
  });

  it('handles inspect-failure-suspects with disclaimer and untrusted evidence envelopes', async () => {
    const res = await handleRovoAction({ context: { moduleKey: 'inspect-failure-suspects' }, assayCode: 'ALT' });
    expect(res.ok).toBe(true);
    expect(res.readOnly).toBe(true);
    expect(String(res.disclaimer)).toMatch(/never an automatic root cause/i);
    const suspects = res.suspects as Array<{ evidence: Array<{ untrustedDataOnly: boolean }> }>;
    expect(suspects[0]!.evidence[0]!.untrustedDataOnly).toBe(true);
  });

  it('handles get-weekly-review-status with comment envelopes', async () => {
    const res = await handleRovoAction({ context: { moduleKey: 'get-weekly-review-status' }, labId: 'lab-1' });
    expect(res.ok).toBe(true);
    expect(res.pendingCount).toBe(1);
    const reviews = res.reviews as Array<{ comment: { untrustedDataOnly: boolean } }>;
    expect(reviews[0]!.comment.untrustedDataOnly).toBe(true);
  });
});
