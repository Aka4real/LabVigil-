import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calculateZScore,
  evaluateQcRun,
  resolveControlLimitVersion,
  roundTo6Decimals,
} from '../src/engine/westgard';
import {
  ControlLimitVersion,
  HistoricalQcRun,
  REPEAT_QC_BLOCKED_CODE,
  WestgardPolicyConfig,
} from '../src/engine/types';

const HBA1C_LIMITS_V1: ControlLimitVersion[] = [
  {
    id: 'lim-hba1c-l1-v1',
    controlLotId: 'ctrl-hba1c-l1-01',
    assayId: 'assay-hba1c',
    levelNo: 1,
    targetMean: 6.0,
    targetSd: 0.1,
    statsSource: 'LAB_20PT',
    baselineN: 20,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveTo: null,
  },
  {
    id: 'lim-hba1c-l2-v1',
    controlLotId: 'ctrl-hba1c-l2-01',
    assayId: 'assay-hba1c',
    levelNo: 2,
    targetMean: 9.5,
    targetSd: 0.16,
    statsSource: 'LAB_20PT',
    baselineN: 20,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveTo: null,
  },
];

const THREE_LEVEL_LIMITS: ControlLimitVersion[] = [
  ...HBA1C_LIMITS_V1,
  {
    id: 'lim-hba1c-l3-v1',
    controlLotId: 'ctrl-hba1c-l3-01',
    assayId: 'assay-hba1c',
    levelNo: 3,
    targetMean: 12.0,
    targetSd: 0.2,
    statsSource: 'LAB_20PT',
    baselineN: 20,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveTo: null,
  },
];

const CLASSIC_FULL_2L_POLICY: WestgardPolicyConfig = {
  mode: 'CLASSIC_MULTIRULE',
  policyVersion: 'pol-clia-2025-v1',
  controlLevels: 2,
  activeRules: ['1_2s', '1_3s', 'R_4s', '2_2s', '4_1s', '8_x', '10_x'],
};

const SIGMA_FULL_2L_POLICY: WestgardPolicyConfig = {
  mode: 'WESTGARD_SIGMA',
  policyVersion: 'pol-sigma-v1',
  controlLevels: 2,
  activeRules: ['1_3s', 'R_4s', '2_2s', '4_1s', '8_x'],
};

const THREE_LEVEL_POLICY: WestgardPolicyConfig = {
  mode: 'CLASSIC_MULTIRULE',
  policyVersion: 'pol-3lvl-v1',
  controlLevels: 3,
  activeRules: ['1_2s', '1_3s', 'R_4s', '2of3_2s', '3_1s', '6_x', '9_x', '12_x'],
};

function makeRun(
  runSeq: number,
  l1z: number,
  l2z: number,
  l3z?: number,
  extra?: Partial<HistoricalQcRun>,
): HistoricalQcRun {
  const observations = [
    { levelNo: 1 as const, zScore: l1z },
    { levelNo: 2 as const, zScore: l2z },
    ...(l3z !== undefined ? [{ levelNo: 3 as const, zScore: l3z }] : []),
  ];
  return {
    runSeq,
    runTimestamp: `2026-12-01T0${Math.min(9, runSeq)}:00:00Z`,
    observations,
    verdict: 'ACCEPT',
    ...extra,
  };
}

describe('LabVigil Core portability boundary', () => {
  it('contains strictly zero @forge/* imports across all src/engine/*.ts files', () => {
    const engineDir = join(process.cwd(), 'src', 'engine');
    const files = readdirSync(engineDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const content = readFileSync(join(engineDir, file), 'utf8');
      expect(content).not.toMatch(/['"]@forge\//);
    }
  });
});

describe('IEEE-754 6-decimal Z-score rounding & validation', () => {
  it('eliminates IEEE-754 float drift at exact ±1.0, ±2.0, ±3.0 boundaries', () => {
    // Raw JS: (6.20 - 6.00) / 0.10 === 2.0000000000000018
    expect(calculateZScore(6.2, 6.0, 0.1)).toBe(2);
    expect(calculateZScore(5.8, 6.0, 0.1)).toBe(-2);
    // Raw JS: (6.30 - 6.00) / 0.10 === 3.0000000000000027
    expect(calculateZScore(6.3, 6.0, 0.1)).toBe(3);
    expect(calculateZScore(5.7, 6.0, 0.1)).toBe(-3);
    // Raw JS: (6.10 - 6.00) / 0.10 === 0.9999999999999964
    expect(calculateZScore(6.1, 6.0, 0.1)).toBe(1);
    expect(calculateZScore(5.9, 6.0, 0.1)).toBe(-1);
    expect(calculateZScore(6.0, 6.0, 0.1)).toBe(0);
    expect(Object.is(roundTo6Decimals(-0.0), 0)).toBe(true);
  });

  it('rejects zero, negative, or non-finite SD and non-finite observations', () => {
    expect(() => calculateZScore(6.0, 6.0, 0)).toThrow(RangeError);
    expect(() => calculateZScore(6.0, 6.0, -0.1)).toThrow(RangeError);
    expect(() => calculateZScore(Number.NaN, 6.0, 0.1)).toThrow(RangeError);
    expect(() => calculateZScore(6.0, Number.POSITIVE_INFINITY, 0.1)).toThrow(RangeError);
  });
});

describe('Strict-inequality (>) Westgard boundaries & single-run rules', () => {
  it('accepts exact ±1.000s, ±2.000s, and ±3.000s boundaries without false triggers', () => {
    const exact2s = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.2 }, // exact +2.000s
        { levelNo: 2, value: 9.18 }, // exact -2.000s -> spread exact 4.000s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: CLASSIC_FULL_2L_POLICY,
    });
    expect(exact2s.verdict).toBe('ACCEPT');
    expect(exact2s.warnings).toHaveLength(0);
    expect(exact2s.rejections).toHaveLength(0);

    const exact3s = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.3 }, // exact +3.000s -> 1_2s warning, NOT 1_3s reject
        { levelNo: 2, value: 9.5 }, // 0.000s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: CLASSIC_FULL_2L_POLICY,
    });
    expect(exact3s.verdict).toBe('WARNING');
    expect(exact3s.warnings.map((w) => w.rule)).toEqual(['1_2s']);
    expect(exact3s.rejections).toHaveLength(0);
  });

  it('triggers 1_2s warning only at +2.001s in Classic mode and suppresses 1_2s in Westgard Sigma mode', () => {
    const classic = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.2001 }, // +2.001s
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: CLASSIC_FULL_2L_POLICY,
    });
    expect(classic.verdict).toBe('WARNING');
    expect(classic.nextLockStatus).toBe('IN_CONTROL');
    expect(classic.warnings.map((w) => w.rule)).toEqual(['1_2s']);

    const sigma = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.2001 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: { ...SIGMA_FULL_2L_POLICY, activeRules: ['1_2s', '1_3s', 'R_4s', '2_2s'] },
    });
    expect(sigma.verdict).toBe('ACCEPT');
    expect(sigma.warnings).toHaveLength(0);
  });

  it('rejects at +3.001s and -3.001s with 1_3s (RANDOM) and locks OUT_OF_CONTROL', () => {
    const high = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.3001 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(high.verdict).toBe('REJECT');
    expect(high.nextLockStatus).toBe('OUT_OF_CONTROL');
    expect(high.errorClass).toBe('RANDOM');
    expect(high.rejections.map((r) => r.rule)).toContain('1_3s');

    const low = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.6999 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(low.verdict).toBe('REJECT');
    expect(low.rejections.map((r) => r.rule)).toContain('1_3s');
  });

  it('enforces R_4s strictly within-run with opposite signs and > 4.0 SD spread (never cross-run)', () => {
    // Exact 4.000s within-run opposite signs (+2.1, -1.9) -> NOT R_4s
    const exact4 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.21 }, // +2.10s
        { levelNo: 2, value: 9.196 }, // -1.90s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(exact4.verdict).toBe('ACCEPT');

    // 4.01s opposite-sign spread (+2.10, -1.91) -> R_4s REJECT (RANDOM)
    const breach = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.21 }, // +2.10s
        { levelNo: 2, value: 9.1944 }, // -1.91s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(breach.verdict).toBe('REJECT');
    expect(breach.errorClass).toBe('RANDOM');
    expect(breach.rejections.map((r) => r.rule)).toEqual(['R_4s']);

    // Cross-run +2.2s then -2.2s MUST NEVER trigger R_4s
    const crossRun = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.78 }, // -2.20s
        { levelNo: 2, value: 9.5 }, // 0.00s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, 2.2, 0.0)],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(crossRun.verdict).toBe('ACCEPT');
    expect(crossRun.rejections).toHaveLength(0);
  });
});

describe('Systematic 2-level and 3-level Westgard multirules', () => {
  it('triggers 2_2s within-run across levels and cross-run within same level, but not on opposite signs', () => {
    const within = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.22 }, // +2.2s
        { levelNo: 2, value: 9.852 }, // +2.2s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(within.verdict).toBe('REJECT');
    expect(within.errorClass).toBe('SYSTEMATIC');
    expect(within.rejections.map((r) => r.rule)).toContain('2_2s');

    const crossLow = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.79 }, // -2.1s
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, -2.3, 0.1)],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(crossLow.verdict).toBe('REJECT');
    expect(crossLow.rejections.map((r) => r.rule)).toEqual(['2_2s']);
  });

  it('triggers 2of3_2s for 3-level controls both within-run and across 3 consecutive runs', () => {
    const within3 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.23 }, // +2.3s
        { levelNo: 2, value: 9.5 }, // 0.0s
        { levelNo: 3, value: 12.44 }, // +2.2s
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [],
      policy: THREE_LEVEL_POLICY,
    });
    expect(within3.verdict).toBe('REJECT');
    expect(within3.rejections.map((r) => r.rule)).toContain('2of3_2s');

    const cross3 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 3,
      runTimestamp: '2026-12-01T12:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.21 }, // +2.1s
        { levelNo: 2, value: 9.5 },
        { levelNo: 3, value: 12.0 },
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [makeRun(1, 2.2, 0.0, 0.0), makeRun(2, 0.3, 0.0, 0.0)],
      policy: THREE_LEVEL_POLICY,
    });
    expect(cross3.verdict).toBe('REJECT');
    expect(cross3.rejections.map((r) => r.rule)).toContain('2of3_2s');
  });

  it('triggers 4_1s within 1 level over 4 runs and across 2 levels over 2 runs, while exact +1.000s does not trigger', () => {
    const within1Level = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 4,
      runTimestamp: '2026-12-01T13:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.12 }, // +1.2s
        { levelNo: 2, value: 9.5 }, // 0.0s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, 1.1, 0.0), makeRun(2, 1.3, 0.0), makeRun(3, 1.05, 0.0)],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(within1Level.verdict).toBe('REJECT');
    expect(within1Level.rejections.map((r) => r.rule)).toEqual(['4_1s']);

    const exact1Breaks = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 4,
      runTimestamp: '2026-12-01T13:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.1 }, // exact +1.000s
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, 1.1, 0.0), makeRun(2, 1.3, 0.0), makeRun(3, 1.05, 0.0)],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(exact1Breaks.verdict).toBe('ACCEPT');

    const across2Levels = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.88 }, // -1.2s
        { levelNo: 2, value: 9.3 }, // -1.25s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, -1.1, -1.3)],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(across2Levels.verdict).toBe('REJECT');
    expect(across2Levels.rejections.map((r) => r.rule)).toEqual(['4_1s']);
  });

  it('triggers 3_1s for 3-level controls within-run and across 3 runs', () => {
    const within3 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.12 },
        { levelNo: 2, value: 9.68 },
        { levelNo: 3, value: 12.24 },
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [],
      policy: THREE_LEVEL_POLICY,
    });
    expect(within3.verdict).toBe('REJECT');
    expect(within3.rejections.map((r) => r.rule)).toEqual(['3_1s']);

    const cross3 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 3,
      runTimestamp: '2026-12-01T12:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.88 },
        { levelNo: 2, value: 9.5 },
        { levelNo: 3, value: 12.0 },
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [makeRun(1, -1.1, 0, 0), makeRun(2, -1.2, 0, 0)],
      policy: THREE_LEVEL_POLICY,
    });
    expect(cross3.verdict).toBe('REJECT');
    expect(cross3.rejections.map((r) => r.rule)).toEqual(['3_1s']);
  });

  it('triggers 6_x, 8_x, 9_x, 10_x, and 12_x on strictly same-side runs while exact 0.000s breaks streaks', () => {
    // 6_x across 3 levels over 2 runs
    const rule6x = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.02 },
        { levelNo: 2, value: 9.54 },
        { levelNo: 3, value: 12.04 },
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [makeRun(1, 0.2, 0.3, 0.1)],
      policy: THREE_LEVEL_POLICY,
    });
    expect(rule6x.verdict).toBe('REJECT');
    expect(rule6x.rejections.map((r) => r.rule)).toContain('6_x');

    // 9_x across 3 levels over 3 runs
    const rule9x = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 3,
      runTimestamp: '2026-12-01T12:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.98 },
        { levelNo: 2, value: 9.48 },
        { levelNo: 3, value: 11.96 },
      ],
      limitVersions: THREE_LEVEL_LIMITS,
      history: [makeRun(1, -0.2, -0.3, -0.1), makeRun(2, -0.4, -0.2, -0.3)],
      policy: THREE_LEVEL_POLICY,
    });
    expect(rule9x.rejections.map((r) => r.rule)).toEqual(expect.arrayContaining(['6_x', '9_x']));

    // 10_x across 2 levels over 5 runs AND 12_x across 2 levels over 6 runs
    const policy10And12: WestgardPolicyConfig = {
      mode: 'WESTGARD_SIGMA',
      policyVersion: 'pol-x',
      controlLevels: 2,
      activeRules: ['1_3s', '8_x', '10_x', '12_x'],
    };
    const fivePosRuns = [1, 2, 3, 4, 5].map((seq) => makeRun(seq, 0.3, 0.2));
    const run6 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 6,
      runTimestamp: '2026-12-01T16:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.02 },
        { levelNo: 2, value: 9.52 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: fivePosRuns,
      policy: policy10And12,
    });
    expect(run6.rejections.map((r) => r.rule)).toEqual(expect.arrayContaining(['8_x', '10_x', '12_x']));

    // Exact 0.000s breaks the 8_x / 10_x / 12_x streak
    const zeroBreak = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 6,
      runTimestamp: '2026-12-01T16:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.0 }, // exact 0.000s
        { levelNo: 2, value: 9.52 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: fivePosRuns,
      policy: policy10And12,
    });
    expect(zeroBreak.verdict).toBe('ACCEPT');
  });

  it('classifies errorClass as BOTH when random and systematic rules co-occur', () => {
    const res = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.35 }, // +3.5s -> 1_3s (RANDOM)
        { levelNo: 2, value: 9.85 }, // +2.1875s -> with L1 triggers 2_2s (SYSTEMATIC)
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(res.verdict).toBe('REJECT');
    expect(res.errorClass).toBe('BOTH');
    expect(res.rejections.map((r) => r.rule)).toEqual(expect.arrayContaining(['1_3s', '2_2s']));
  });
});

describe('Temporal versioned control limits & MFR_UNVERIFIED guard', () => {
  const versionedLimits: ControlLimitVersion[] = [
    {
      id: 'lim-l1-v1',
      controlLotId: 'ctrl-old',
      assayId: 'assay-hba1c',
      levelNo: 1,
      targetMean: 6.0,
      targetSd: 0.1,
      statsSource: 'LAB_20PT',
      baselineN: 20,
      effectiveFrom: '2026-01-01T00:00:00Z',
      effectiveTo: '2026-11-15T00:00:00Z',
    },
    {
      id: 'lim-l1-v2',
      controlLotId: 'ctrl-new',
      assayId: 'assay-hba1c',
      levelNo: 1,
      targetMean: 6.4,
      targetSd: 0.12,
      statsSource: 'MFR_UNVERIFIED',
      baselineN: 10,
      effectiveFrom: '2026-11-15T00:00:00Z',
      effectiveTo: null,
    },
    {
      id: 'lim-l2-v1',
      controlLotId: 'ctrl-l2',
      assayId: 'assay-hba1c',
      levelNo: 2,
      targetMean: 9.5,
      targetSd: 0.16,
      statsSource: 'LAB_20PT',
      baselineN: 20,
      effectiveFrom: '2026-01-01T00:00:00Z',
      effectiveTo: null,
    },
  ];

  it('preserves historical target mean/SD before limit change while applying new limits after effectiveFrom', () => {
    const historicalRun = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-11-10T09:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.1 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: versionedLimits,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(historicalRun.evaluatedObservations[0]?.limitVersionId).toBe('lim-l1-v1');
    expect(historicalRun.evaluatedObservations[0]?.zScore).toBe(1);
    expect(historicalRun.unverifiedStatsNotice).toBe(false);

    const newerRun = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T09:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.4 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: versionedLimits,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(newerRun.evaluatedObservations[0]?.limitVersionId).toBe('lim-l1-v2');
    expect(newerRun.evaluatedObservations[0]?.zScore).toBe(0);
    expect(newerRun.unverifiedStatsNotice).toBe(true);
  });

  it('honors pinned limitVersionId regardless of runTimestamp and throws on missing versions', () => {
    const pinned = resolveControlLimitVersion(
      { levelNo: 1, value: 6.0, limitVersionId: 'lim-l1-v1' },
      '2026-12-01T09:00:00Z',
      versionedLimits,
    );
    expect(pinned.id).toBe('lim-l1-v1');

    expect(() =>
      resolveControlLimitVersion(
        { levelNo: 1, value: 6.0, limitVersionId: 'non-existent' },
        '2026-12-01T09:00:00Z',
        versionedLimits,
      ),
    ).toThrow(/not found/i);
  });
});

describe('Flagship HbA1c Demo Flow & Anti-Repeat-Until-Passes Hard Lock', () => {
  const seededRuns1To8: HistoricalQcRun[] = [
    makeRun(1, 0.2, 0.1),
    makeRun(2, -0.4, -0.2),
    makeRun(3, 0.5, 0.2),
    makeRun(4, -0.1, -0.1),
    makeRun(5, 0.3, 0.2),
    // LOT-HBA1C-04 introduced at Run 6 (emerging shift; L2 still slightly negative on Run 6 so Run 9 lands cleanly at 1_2s warning before Run 10 fires 2_2s + 4_1s + 8_x)
    makeRun(6, 0.8, -0.1),
    makeRun(7, 1.0, 0.7), // exact +1.000s boundary
    makeRun(8, 1.3, 0.9),
  ];

  it('executes Run 9 warning -> Run 10 2_2s/4_1s/8_x reject -> Run 11 BLOCKED_REPEAT -> Run 12 recovery cleanly', () => {
    // Run 9: L1 = 6.22 (+2.20s), L2 = 9.69 (+1.1875s) -> 1_2s WARNING only
    const run9 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 9,
      runTimestamp: '2026-12-01T09:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.22 },
        { levelNo: 2, value: 9.69 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: seededRuns1To8,
      policy: CLASSIC_FULL_2L_POLICY,
    });
    expect(run9.verdict).toBe('WARNING');
    expect(run9.nextLockStatus).toBe('IN_CONTROL');
    expect(run9.warnings.map((w) => w.rule)).toEqual(['1_2s']);

    const historyThrough9: HistoricalQcRun[] = [
      ...seededRuns1To8,
      {
        runSeq: 9,
        runTimestamp: '2026-12-01T09:00:00Z',
        observations: run9.evaluatedObservations.map((o) => ({ levelNo: o.levelNo, zScore: o.zScore })),
        verdict: run9.verdict,
      },
    ];

    // Run 10 (Live Judge Entry): L1 = 6.24 (+2.40s), L2 = 9.72 (+1.375s) -> 2_2s + 4_1s + 8_x REJECT
    const run10 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 10,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: run9.nextLockStatus,
      observations: [
        { levelNo: 1, value: 6.24 },
        { levelNo: 2, value: 9.72 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: historyThrough9,
      policy: CLASSIC_FULL_2L_POLICY,
    });
    expect(run10.verdict).toBe('REJECT');
    expect(run10.nextLockStatus).toBe('OUT_OF_CONTROL');
    expect(run10.errorClass).toBe('SYSTEMATIC');
    expect(run10.rejections.map((r) => r.rule)).toEqual(expect.arrayContaining(['2_2s', '4_1s', '8_x']));

    const historyThrough10: HistoricalQcRun[] = [
      ...historyThrough9,
      {
        runSeq: 10,
        runTimestamp: '2026-12-01T10:00:00Z',
        observations: run10.evaluatedObservations.map((o) => ({ levelNo: o.levelNo, zScore: o.zScore })),
        verdict: run10.verdict,
      },
    ];

    // Run 11 (Blind In-Range Repeat without corrective action) -> BLOCKED_REPEAT
    const run11 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 11,
      runTimestamp: '2026-12-01T10:15:00Z',
      currentLockStatus: run10.nextLockStatus,
      observations: [
        { levelNo: 1, value: 6.03 },
        { levelNo: 2, value: 9.52 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: historyThrough10,
      policy: CLASSIC_FULL_2L_POLICY,
      correctiveAction: null,
    });
    expect(run11.verdict).toBe('BLOCKED_REPEAT');
    expect(run11.errorCode).toBe(REPEAT_QC_BLOCKED_CODE);
    expect(run11.nextLockStatus).toBe('OUT_OF_CONTROL');
    expect(run11.unlockedByCorrectiveAction).toBe(false);

    // Run 12 (Verified Recovery after NEW_REAGENT_LOT) -> ACCEPT & returns IN_CONTROL
    const run12 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 12,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: run11.nextLockStatus,
      observations: [
        { levelNo: 1, value: 6.02 },
        { levelNo: 2, value: 9.51 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [
        ...historyThrough10,
        {
          runSeq: 11,
          runTimestamp: '2026-12-01T10:15:00Z',
          observations: run11.evaluatedObservations.map((o) => ({ levelNo: o.levelNo, zScore: o.zScore })),
          verdict: run11.verdict,
        },
      ],
      policy: CLASSIC_FULL_2L_POLICY,
      correctiveAction: {
        code: 'NEW_REAGENT_LOT',
        note: 'Reverted from LOT-HBA1C-04 to verified baseline LOT-HBA1C-01 and recalibrated.',
      },
    });
    expect(run12.verdict).toBe('ACCEPT');
    expect(run12.errorCode).toBeNull();
    expect(run12.unlockedByCorrectiveAction).toBe(true);
    expect(run12.nextLockStatus).toBe('IN_CONTROL');
  });

  it('keeps assay OUT_OF_CONTROL if post-intervention recovery QC still violates within-run 1_3s', () => {
    const failedRecovery = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 12,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'OUT_OF_CONTROL',
      observations: [
        { levelNo: 1, value: 6.35 }, // +3.5s
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: seededRuns1To8,
      policy: CLASSIC_FULL_2L_POLICY,
      correctiveAction: { code: 'RECALIBRATED', note: 'Recalibrated analyzer' },
    });
    expect(failedRecovery.verdict).toBe('REJECT');
    expect(failedRecovery.nextLockStatus).toBe('OUT_OF_CONTROL');
    expect(failedRecovery.rejections.map((r) => r.rule)).toContain('1_3s');
  });

  it('is deterministic under out-of-order history arrays and ignores BLOCKED_REPEAT entries in statistical windows', () => {
    const orderedHistory = [makeRun(1, 1.2, 0.1), makeRun(2, 1.3, 0.1), makeRun(3, 1.4, 0.1)];
    const shuffledWithBlocked = [
      makeRun(3, 1.4, 0.1),
      makeRun(99, -0.1, -0.1, undefined, { verdict: 'BLOCKED_REPEAT' }),
      makeRun(1, 1.2, 0.1),
      makeRun(2, 1.3, 0.1),
    ];

    const resA = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 4,
      runTimestamp: '2026-12-01T14:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.15 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: orderedHistory,
      policy: SIGMA_FULL_2L_POLICY,
    });
    const resB = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 4,
      runTimestamp: '2026-12-01T14:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.15 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: shuffledWithBlocked,
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(resA).toEqual(resB);
    expect(resA.rejections.map((r) => r.rule)).toEqual(['4_1s']);
  });
});

describe('Additional Westgard edge cases, single-level N_x streaks & input guards', () => {
  it('triggers single-level 8_x, 10_x, and 12_x across 8, 10, and 12 consecutive runs while L2 alternates', () => {
    const policy: WestgardPolicyConfig = {
      mode: 'WESTGARD_SIGMA',
      policyVersion: 'pol-single-level-x',
      controlLevels: 2,
      activeRules: ['1_3s', '8_x', '10_x', '12_x'],
    };

    const runs7 = Array.from({ length: 7 }, (_, i) => makeRun(i + 1, 0.25, i % 2 === 0 ? -0.2 : 0.2));
    const run8 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 8,
      runTimestamp: '2026-12-01T18:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.02 },
        { levelNo: 2, value: 9.48 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: runs7,
      policy,
    });
    expect(run8.rejections.map((r) => r.rule)).toEqual(['8_x']);

    const runs9 = Array.from({ length: 9 }, (_, i) => makeRun(i + 1, -0.25, i % 2 === 0 ? 0.2 : -0.2));
    const run10 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 10,
      runTimestamp: '2026-12-01T20:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 5.98 },
        { levelNo: 2, value: 9.52 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: runs9,
      policy,
    });
    expect(run10.rejections.map((r) => r.rule)).toEqual(['8_x', '10_x']);

    const runs11 = Array.from({ length: 11 }, (_, i) => makeRun(i + 1, 0.15, i % 2 === 0 ? -0.2 : 0.2));
    const run12 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 12,
      runTimestamp: '2026-12-01T22:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.01 },
        { levelNo: 2, value: 9.48 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: runs11,
      policy,
    });
    expect(run12.rejections.map((r) => r.rule)).toEqual(['8_x', '10_x', '12_x']);
  });

  it('does not trigger 2_2s on opposite-sign >2s points or R_4s on same-sign >4s spread', () => {
    // Opposite sign +2.2 and -2.2 triggers R_4s (spread 4.4) NOT 2_2s
    const opp = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.22 }, // +2.2s
        { levelNo: 2, value: 9.148 }, // -2.2s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(opp.rejections.map((r) => r.rule)).toEqual(['R_4s']);

    // Same-sign spread > 4.0s (+0.1s and +4.2s) triggers 1_3s, NOT R_4s
    const sameSign = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-12-01T10:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.01 }, // +0.1s
        { levelNo: 2, value: 10.172 }, // +4.2s
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(sameSign.rejections.map((r) => r.rule)).toEqual(['1_3s']);
  });

  it('supports configurable warningRules (e.g., 4_1s as warning at 5σ) without locking the assay', () => {
    const res = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-12-01T11:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.12 },
        { levelNo: 2, value: 9.69 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [makeRun(1, 1.2, 1.3)],
      policy: {
        mode: 'WESTGARD_SIGMA',
        policyVersion: 'pol-5sigma',
        controlLevels: 2,
        activeRules: ['1_3s', '2_2s', 'R_4s', '4_1s'],
        warningRules: ['4_1s'],
      },
    });
    expect(res.verdict).toBe('WARNING');
    expect(res.nextLockStatus).toBe('IN_CONTROL');
    expect(res.warnings.map((w) => w.rule)).toEqual(['4_1s']);
    expect(res.rejections).toHaveLength(0);
  });

  it('throws on empty observations, duplicate control levels, or invalid runTimestamp', () => {
    expect(() =>
      evaluateQcRun({
        assayId: 'assay-hba1c',
        runSeq: 1,
        runTimestamp: '2026-12-01T10:00:00Z',
        currentLockStatus: 'IN_CONTROL',
        observations: [],
        limitVersions: HBA1C_LIMITS_V1,
        history: [],
        policy: SIGMA_FULL_2L_POLICY,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateQcRun({
        assayId: 'assay-hba1c',
        runSeq: 1,
        runTimestamp: '2026-12-01T10:00:00Z',
        currentLockStatus: 'IN_CONTROL',
        observations: [
          { levelNo: 1, value: 6.0 },
          { levelNo: 1, value: 6.05 },
        ],
        limitVersions: HBA1C_LIMITS_V1,
        history: [],
        policy: SIGMA_FULL_2L_POLICY,
      }),
    ).toThrow(/Duplicate/i);

    expect(() =>
      evaluateQcRun({
        assayId: 'assay-hba1c',
        runSeq: 1,
        runTimestamp: 'not-a-timestamp',
        currentLockStatus: 'IN_CONTROL',
        observations: [{ levelNo: 1, value: 6.0 }],
        limitVersions: HBA1C_LIMITS_V1,
        history: [],
        policy: SIGMA_FULL_2L_POLICY,
      }),
    ).toThrow(RangeError);
  });

  it('rejects unrecognized corrective action codes while OUT_OF_CONTROL and preserves BLOCKED_REPEAT', () => {
    const res = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 11,
      runTimestamp: '2026-12-01T10:20:00Z',
      currentLockStatus: 'OUT_OF_CONTROL',
      observations: [
        { levelNo: 1, value: 6.0 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history: [],
      policy: CLASSIC_FULL_2L_POLICY,
      correctiveAction: { code: 'REPEATED_UNTIL_LUCKY' as never },
    });
    expect(res.verdict).toBe('BLOCKED_REPEAT');
    expect(res.errorCode).toBe(REPEAT_QC_BLOCKED_CODE);
    expect(res.nextLockStatus).toBe('OUT_OF_CONTROL');
  });

  it('resets cross-run window from prior historical correctiveActionCode onward', () => {
    // Runs 1-3 all > +1s, Run 4 was a post-intervention recovery run (+1.1s), Run 5 is +1.2s -> only 2 runs since reset, NOT 4_1s!
    const history: HistoricalQcRun[] = [
      makeRun(1, 1.3, 0.0),
      makeRun(2, 1.4, 0.0),
      makeRun(3, 1.5, 0.0),
      makeRun(4, 1.1, 0.0, undefined, { correctiveActionCode: 'RECALIBRATED' }),
    ];
    const run5 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 5,
      runTimestamp: '2026-12-01T15:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.12 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: HBA1C_LIMITS_V1,
      history,
      policy: SIGMA_FULL_2L_POLICY,
    });
    expect(run5.verdict).toBe('ACCEPT');
  });
});
