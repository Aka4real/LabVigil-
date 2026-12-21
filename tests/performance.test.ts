import { describe, expect, it, vi } from 'vitest';

const perfTables = {
  assays: [] as Array<Record<string, unknown>>,
};

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => {
          const q = query.replace(/\s+/g, ' ').trim();
          if (/FROM `labs`/i.test(q)) {
            return { rows: [{ settings_json: JSON.stringify({ default_max_retries: 2, backdate_gate_hours: 12, ticket_ack_minutes: 60 }) }] };
          }
          if (/FROM `lab_assays`/i.test(q)) {
            return { rows: perfTables.assays };
          }
          return { rows: [] };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import { evaluateRun, RunPoint } from '../src/engine/westgard';
import { listTodayBenchBoard } from '../src/services/dailyQcService';
import { ScopedActor } from '../src/storage/scopedRepo';
import { computeLeveyJenningsGeometry } from '../static/labvigil-ui/src/utils/chartGeometry';
import type { QcRunRecord } from '../static/labvigil-ui/src/types';

describe('M9 Performance Budgets (improvement.md §13.2)', () => {
  it('assembles a 300-assay Today Bench Board in < 2000 ms', async () => {
    perfTables.assays = Array.from({ length: 300 }, (_, i) => ({
      id: `assay-${i}`,
      lab_id: 'lab-perf',
      code: `TST-${String(i).padStart(3, '0')}`,
      name: `Test Assay ${i}`,
      department: i % 2 === 0 ? 'Chemical Pathology' : 'Haematology',
      instrument_id: i % 3 === 0 ? 'inst-1' : 'inst-2',
      analyzer_id: i % 3 === 0 ? 'Selectra ProM' : 'AutoBio A2000',
      lock_status: i % 10 === 0 ? 'OUT_OF_CONTROL' : 'IN_CONTROL',
      reporting_status: i % 10 === 0 ? 'HOLD_QC_FAILURE' : 'RELEASED',
      active: 1,
    }));

    const actor: ScopedActor = {
      accountId: 'acc-perf',
      labId: 'lab-perf',
      role: 'director',
      status: 'active',
    };

    const t0 = performance.now();
    const res = await listTodayBenchBoard({ labId: 'lab-perf', actor, eventDate: '2026-12-21' });
    const elapsedMs = performance.now() - t0;

    expect(res.items).toHaveLength(300);
    expect(elapsedMs).toBeLessThan(2000);
  });

  it('evaluates a Westgard run across 14 rules and 50 historical points in < 500 ms', () => {
    const history: RunPoint[] = Array.from({ length: 50 }, (_, i) => ({
      level: ((i % 2) + 1) as 1 | 2,
      value: 100 + Math.sin(i) * 2,
      z: Math.sin(i) * 0.8,
      at: new Date(Date.parse('2026-12-01T08:00:00Z') + Math.floor(i / 2) * 86_400_000).toISOString(),
      controlLotId: 'ctl-1',
    }));
    const newRun: RunPoint[] = [
      { level: 1, value: 116.5, z: 3.3, at: '2026-12-27T08:00:00.000Z', controlLotId: 'ctl-1' },
      { level: 2, value: 206.0, z: 1.2, at: '2026-12-27T08:00:00.000Z', controlLotId: 'ctl-1' },
    ];
    const rules = [
      { rule: '1-2s' as const, severity: 'warning' as const },
      { rule: '1-3s' as const, severity: 'reject' as const },
      { rule: 'R-4s' as const, severity: 'reject' as const },
      { rule: '2-2s' as const, severity: 'reject' as const },
      { rule: '4-1s' as const, severity: 'reject' as const },
      { rule: '10x' as const, severity: 'reject' as const },
      { rule: '7T' as const, severity: 'warning' as const },
    ];

    const t0 = performance.now();
    const res = evaluateRun(newRun, history, rules);
    const elapsedMs = performance.now() - t0;

    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === '1-3s')).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('computes Levey-Jennings SVG geometry for 1,000 runs (2,000 points) in < 300 ms', () => {
    const baseMs = Date.parse('2026-01-01T08:00:00Z');
    const runs: QcRunRecord[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `run-${i}`,
      assayId: 'assay-1',
      reagentLotId: i < 500 ? 'lot-1' : 'lot-2',
      controlLotL1Id: 'ctl-l1',
      controlLotL2Id: 'ctl-l2',
      limitVersionL1Id: 'lim-1',
      limitVersionL2Id: 'lim-2',
      policyVersion: 'v1',
      runSeq: i + 1,
      runTimestamp: new Date(baseMs + i * 3_600_000).toISOString(),
      operatorAccountId: 'acc-1',
      l1Value: 100 + Math.sin(i * 0.2) * 5,
      l1Z: i === 750 ? 3.4 : Math.sin(i * 0.2),
      l2Value: 200 + Math.cos(i * 0.2) * 8,
      l2Z: Math.cos(i * 0.2),
      l3Value: null,
      l3Z: null,
      verdict: i === 750 ? 'REJECT' : i % 100 === 0 ? 'WARNING' : 'ACCEPT',
      warnings: [],
      rejections: [],
      errorClass: null,
      correctiveActionCode: null,
      correctiveNote: null,
      linkedCapaKey: null,
    }));

    const t0 = performance.now();
    const geo = computeLeveyJenningsGeometry(runs, {
      width: 780,
      height: 310,
      padLeft: 62,
      padRight: 28,
      padTop: 38,
      padBottom: 44,
      innerXInset: 24,
      xMode: 'TIME',
      yMode: 'Z',
      levelMode: 'BOTH',
      maxInteractiveMarkers: 250,
    });
    const elapsedMs = performance.now() - t0;

    expect(geo.points).toHaveLength(1000);
    expect(geo.decimated).toBe(true);
    // Reject point index 750 must always be retained in decimated markers
    expect(geo.markerIndices).toContain(750);
    expect(geo.l1Path.startsWith('M ')).toBe(true);
    expect(elapsedMs).toBeLessThan(300);
  });
});
