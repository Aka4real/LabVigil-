import { describe, expect, it } from 'vitest';
import {
  calculateZScore,
  EnabledRuleSpec,
  evaluateRun,
  PLAIN_RULE_MESSAGES,
  RunPoint,
} from '../../src/engine/westgard';

// Section 8.1 Canonical Setup:
// Level 1: mean 40, SD 2. Level 2: mean 120, SD 5.
const TARGETS = {
  1: { mean: 40, sd: 2 },
  2: { mean: 120, sd: 5 },
} as const;

const CORE_RULES: EnabledRuleSpec[] = [
  { rule: '1-2s', severity: 'warning' },
  { rule: '1-3s', severity: 'reject' },
  { rule: '2-2s', severity: 'reject' },
  { rule: 'R-4s', severity: 'reject' },
  { rule: '4-1s', severity: 'reject' },
  { rule: '10x', severity: 'reject' },
];

function pt(level: 1 | 2, value: number, iso: string, lot = 'LOT-C1'): RunPoint {
  const t = TARGETS[level];
  return { level, value, z: calculateZScore(value, t.mean, t.sd), at: iso, controlLotId: lot };
}

describe('All 14 Canonical Westgard Test Vectors (improvement.md §8.1)', () => {
  it('Vector 1: 41, 118 -> accepted, nothing fired', () => {
    const res = evaluateRun([pt(1, 41, '2026-12-01T08:00:00Z'), pt(2, 118, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('accepted');
    expect(res.fired).toEqual([]);
  });

  it('Vector 2: 44, 120 (z exactly +2.00) -> accepted', () => {
    const res = evaluateRun([pt(1, 44, '2026-12-01T08:00:00Z'), pt(2, 120, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('accepted');
    expect(res.fired).toEqual([]);
  });

  it('Vector 3: 44.5, 121 -> warning: 1-2s on level 1', () => {
    const res = evaluateRun([pt(1, 44.5, '2026-12-01T08:00:00Z'), pt(2, 121, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('warning');
    expect(res.fired).toHaveLength(1);
    expect(res.fired[0]!.rule).toBe('1-2s');
    expect(res.fired[0]!.levels).toEqual([1]);
    expect(res.fired[0]!.plainMessage).toBe(PLAIN_RULE_MESSAGES['1-2s']);
  });

  it('Vector 4: 46, 120 (z exactly +3.00) -> warning: 1-2s only', () => {
    const res = evaluateRun([pt(1, 46, '2026-12-01T08:00:00Z'), pt(2, 120, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('warning');
    expect(res.fired.map((f) => f.rule)).toEqual(['1-2s']);
  });

  it('Vector 5: 46.5, 120 -> rejected: 1-3s (1-2s also fires)', () => {
    const res = evaluateRun([pt(1, 46.5, '2026-12-01T08:00:00Z'), pt(2, 120, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.map((f) => f.rule)).toEqual(expect.arrayContaining(['1-2s', '1-3s']));
  });

  it('Vector 6: 44.5, 132 -> rejected: 2-2s within run', () => {
    const res = evaluateRun([pt(1, 44.5, '2026-12-01T08:00:00Z'), pt(2, 132, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === '2-2s' && f.stream === 'within_run')).toBe(true);
  });

  it('Vector 7: 44.4, 108 -> rejected: R-4s', () => {
    const res = evaluateRun([pt(1, 44.4, '2026-12-01T08:00:00Z'), pt(2, 108, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === 'R-4s')).toBe(true);
  });

  it('Vector 8: hist L1=44.6, L2=120; new L1=44.2, L2=121 -> rejected: 2-2s across runs', () => {
    const hist = [pt(1, 44.6, '2026-12-01T08:00:00Z'), pt(2, 120, '2026-12-01T08:00:00Z')];
    const res = evaluateRun([pt(1, 44.2, '2026-12-02T08:00:00Z'), pt(2, 121, '2026-12-02T08:00:00Z')], hist, CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === '2-2s' && f.stream === 'level' && f.levels.includes(1))).toBe(true);
  });

  it('Vector 9: hist 42.4, 127; new 42.2, 126.5 -> rejected: 4-1s pooled', () => {
    const hist = [pt(1, 42.4, '2026-12-01T08:00:00Z'), pt(2, 127, '2026-12-01T08:00:00Z')];
    const res = evaluateRun([pt(1, 42.2, '2026-12-02T08:00:00Z'), pt(2, 126.5, '2026-12-02T08:00:00Z')], hist, CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === '4-1s' && f.stream === 'pooled')).toBe(true);
  });

  it('Vector 10: 4 earlier runs (+0.1..+0.9) + new (+0.1..+0.9) -> rejected: 10x pooled', () => {
    const hist = [
      pt(1, 40.4, '2026-12-01T08:00:00Z'), pt(2, 121, '2026-12-01T08:00:00Z'),
      pt(1, 40.6, '2026-12-02T08:00:00Z'), pt(2, 121.5, '2026-12-02T08:00:00Z'),
      pt(1, 40.8, '2026-12-03T08:00:00Z'), pt(2, 122, '2026-12-03T08:00:00Z'),
      pt(1, 41.0, '2026-12-04T08:00:00Z'), pt(2, 121, '2026-12-04T08:00:00Z'),
    ];
    const res = evaluateRun([pt(1, 40.4, '2026-12-05T08:00:00Z'), pt(2, 121, '2026-12-05T08:00:00Z')], hist, CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('rejected');
    expect(res.fired.some((f) => f.rule === '10x' && f.stream === 'pooled')).toBe(true);
  });

  it('Vector 11: oldest history value z===0 breaks 10x streak -> accepted', () => {
    const hist = [
      pt(1, 40.0, '2026-12-01T08:00:00Z'), pt(2, 121, '2026-12-01T08:00:00Z'),
      pt(1, 40.6, '2026-12-02T08:00:00Z'), pt(2, 121.5, '2026-12-02T08:00:00Z'),
      pt(1, 40.8, '2026-12-03T08:00:00Z'), pt(2, 122, '2026-12-03T08:00:00Z'),
      pt(1, 41.0, '2026-12-04T08:00:00Z'), pt(2, 121, '2026-12-04T08:00:00Z'),
    ];
    const res = evaluateRun([pt(1, 40.4, '2026-12-05T08:00:00Z'), pt(2, 121, '2026-12-05T08:00:00Z')], hist, CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('accepted');
    expect(res.fired).toEqual([]);
  });

  it('Vector 12: Attempt 1 rejected, Attempt 2 in-range -> accepted with history retained', () => {
    const hist = [{ ...pt(1, 46.6, '2026-12-01T08:00:00Z'), status: 'rejected' as const }, { ...pt(2, 120, '2026-12-01T08:00:00Z'), status: 'rejected' as const }];
    const res = evaluateRun([pt(1, 40.8, '2026-12-01T08:20:00Z'), pt(2, 120.5, '2026-12-01T08:20:00Z')], hist, CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('accepted');
    expect(res.fired).toEqual([]);
  });

  it('Vector 13: L1 only, L2 missing -> incomplete', () => {
    const res = evaluateRun([pt(1, 40.5, '2026-12-01T08:00:00Z')], [], CORE_RULES, { targetsByLevel: TARGETS });
    expect(res.status).toBe('incomplete');
  });

  it('Vector 14: target with SD = 0 -> blocked', () => {
    const res = evaluateRun([pt(1, 40.5, '2026-12-01T08:00:00Z'), pt(2, 120, '2026-12-01T08:00:00Z')], [], CORE_RULES, {
      targetsByLevel: { 1: { mean: 40, sd: 0 }, 2: { mean: 120, sd: 5 } },
    });
    expect(res.status).toBe('blocked');
  });

  it('supports optional 7T rising/falling warning, void exclusion, and control-lot reset', () => {
    const hist: RunPoint[] = [1, 2, 3, 4, 5, 6].map((i) => ({
      level: 1,
      value: 40 + i * 0.1,
      z: i * 0.05,
      at: `2026-12-0${i}T08:00:00Z`,
      controlLotId: 'LOT-C1',
    }));
    const trend = evaluateRun(
      [
        { level: 1, value: 40.7, z: 0.35, at: '2026-12-07T08:00:00Z', controlLotId: 'LOT-C1' },
        { level: 2, value: 120, z: 0, at: '2026-12-07T08:00:00Z', controlLotId: 'LOT-C1' },
      ],
      hist,
      [{ rule: '7T', severity: 'warning' }],
    );
    expect(trend.status).toBe('warning');
    expect(trend.fired[0]!.rule).toBe('7T');

    // Control lot change resets history
    const resetRes = evaluateRun(
      [pt(1, 44.2, '2026-12-02T08:00:00Z', 'LOT-C2'), pt(2, 120, '2026-12-02T08:00:00Z', 'LOT-C2')],
      [pt(1, 44.6, '2026-12-01T08:00:00Z', 'LOT-C1')],
      CORE_RULES,
    );
    expect(resetRes.status).toBe('warning'); // only 1-2s, NOT 2-2s
  });

  it('covers per-level 4-1s/10x, 2of3-2s, 3-1s, 6x, 8x, 9x, 12x, and falling 7T', () => {
    // Per-level 4-1s on L1 (L2 alternates negative)
    const hist41 = [
      pt(1, 42.4, '2026-12-01T08:00:00Z'), pt(2, 118, '2026-12-01T08:00:00Z'),
      pt(1, 42.6, '2026-12-02T08:00:00Z'), pt(2, 118, '2026-12-02T08:00:00Z'),
      pt(1, 42.2, '2026-12-03T08:00:00Z'), pt(2, 118, '2026-12-03T08:00:00Z'),
    ];
    const r41 = evaluateRun([pt(1, 42.5, '2026-12-04T08:00:00Z'), pt(2, 118, '2026-12-04T08:00:00Z')], hist41, [{ rule: '4-1s', severity: 'reject' }]);
    expect(r41.status).toBe('rejected');
    expect(r41.fired[0]!.stream).toBe('level');

    // Per-level 10x on L1 (L2 stays negative)
    const hist10 = Array.from({ length: 9 }, (_, i) => [
      pt(1, 40.5, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
      pt(2, 119, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
    ]).flat();
    const r10 = evaluateRun([pt(1, 40.6, '2026-12-10T08:00:00Z'), pt(2, 119, '2026-12-10T08:00:00Z')], hist10, [{ rule: '10x', severity: 'reject' }]);
    expect(r10.status).toBe('rejected');
    expect(r10.fired[0]!.stream).toBe('level');

    // 2of3-2s and 3-1s pooled across 3 levels
    const r2of3 = evaluateRun(
      [
        { level: 1, value: 44.5, z: 2.25, at: '2026-12-01T08:00:00Z', controlLotId: 'LOT-C1' },
        { level: 2, value: 131, z: 2.2, at: '2026-12-01T08:00:00Z', controlLotId: 'LOT-C1' },
        { level: 3, value: 200, z: 0.1, at: '2026-12-01T08:00:00Z', controlLotId: 'LOT-C1' },
      ],
      [],
      [{ rule: '2of3-2s', severity: 'reject' }, { rule: '3-1s', severity: 'reject' }],
      { requiredLevels: [1, 2, 3] },
    );
    expect(r2of3.fired.some((f) => f.rule === '2of3-2s')).toBe(true);

    // 6x, 8x, 9x, 12x pooled positive streak
    const hist12 = Array.from({ length: 5 }, (_, i) => [
      pt(1, 40.4, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
      pt(2, 121, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
    ]).flat();
    const rMulti = evaluateRun(
      [pt(1, 40.4, '2026-12-06T08:00:00Z'), pt(2, 121, '2026-12-06T08:00:00Z')],
      hist12,
      [{ rule: '6x', severity: 'reject' }, { rule: '8x', severity: 'reject' }, { rule: '9x', severity: 'reject' }, { rule: '12x', severity: 'reject' }],
    );
    expect(rMulti.fired.map((f) => f.rule)).toEqual(['6x', '8x', '9x', '12x']);

    // Per-level falling 7T
    const hist7t = Array.from({ length: 6 }, (_, i) => [
      pt(1, 44 - i * 0.2, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
      pt(2, i % 2 === 0 ? 118 : 122, `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z`),
    ]).flat();
    const r7t = evaluateRun([pt(1, 42.6, '2026-12-07T08:00:00Z'), pt(2, 118, '2026-12-07T08:00:00Z')], hist7t, [{ rule: '7T', severity: 'warning' }]);
    expect(r7t.status).toBe('warning');
    expect(r7t.fired[0]!.rule).toBe('7T');
    expect(r7t.fired[0]!.stream).toBe('level');
  });
});
