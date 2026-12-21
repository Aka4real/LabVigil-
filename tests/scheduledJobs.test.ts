import { beforeEach, describe, expect, it, vi } from 'vitest';

const windows = new Set<string>();
const jobRuns: Array<Record<string, unknown>> = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          const q = query.replace(/\s+/g, ' ').trim();
          if (/SELECT `id`, `timezone`, `status` FROM `labs`/i.test(q)) {
            return {
              rows: [
                { id: 'lab-live', timezone: 'UTC', status: 'live' },
                { id: 'lab-onboarding', timezone: 'UTC', status: 'onboarding' },
              ],
            };
          }
          if (/SELECT `timezone`, `settings_json` FROM `labs`/i.test(q)) {
            return { rows: [{ timezone: 'UTC', settings_json: '{}' }] };
          }
          if (/INSERT IGNORE INTO `scheduled_job_runs`/i.test(q)) {
            const key = `${bound[2]}|${bound[1]}|${bound[3]}`;
            if (windows.has(key)) return { rows: { affectedRows: 0 } };
            windows.add(key);
            jobRuns.push({ id: bound[0], lab_id: bound[1], job_name: bound[2], window_key: bound[3] });
            return { rows: { affectedRows: 1 } };
          }
          return { rows: [] };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import { runScheduledJobsForCadence } from '../src/services/jobRunner';

describe('M8 All 7 Idempotent Forge Scheduled Jobs', () => {
  beforeEach(() => {
    windows.clear();
    jobRuns.length = 0;
  });

  it('skips non-live labs and deduplicates double-runs across fiveMinute, hour, and day cadences', async () => {
    const fixedIso = '2026-12-21T07:02:00.000Z';

    const r5a = await runScheduledJobsForCadence('fiveMinute', fixedIso);
    expect(r5a.filter((r) => r.labId === 'lab-onboarding').every((r) => r.status === 'skipped_not_live')).toBe(true);
    expect(r5a.filter((r) => r.labId === 'lab-live' && r.status === 'ok')).toHaveLength(2);
    const r5b = await runScheduledJobsForCadence('fiveMinute', fixedIso);
    expect(r5b.filter((r) => r.labId === 'lab-live' && r.status === 'skipped_duplicate')).toHaveLength(2);

    const rHa = await runScheduledJobsForCadence('hour', fixedIso);
    expect(rHa.filter((r) => r.labId === 'lab-live' && r.status === 'ok')).toHaveLength(4);
    const rHb = await runScheduledJobsForCadence('hour', fixedIso);
    expect(rHb.filter((r) => r.labId === 'lab-live' && r.status === 'skipped_duplicate')).toHaveLength(4);

    const rDa = await runScheduledJobsForCadence('day', fixedIso);
    expect(rDa.filter((r) => r.labId === 'lab-live' && r.status === 'ok')).toHaveLength(1);
    const rDb = await runScheduledJobsForCadence('day', fixedIso);
    expect(rDb.filter((r) => r.labId === 'lab-live' && r.status === 'skipped_duplicate')).toHaveLength(1);

    // Total unique job executions recorded for lab-live = 2 + 4 + 1 = 7
    expect(jobRuns).toHaveLength(7);
  });
});
