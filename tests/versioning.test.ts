import { describe, expect, it } from 'vitest';
import { evaluateQcRun, resolveControlLimitVersion } from '../src/engine/westgard';
import {
  ControlLimitVersion,
  CorrectiveActionCode,
  REPEAT_QC_BLOCKED_CODE,
  VALID_CORRECTIVE_ACTION_CODES,
  WestgardPolicyConfig,
} from '../src/engine/types';

const POLICY_V1: WestgardPolicyConfig = {
  mode: 'CLASSIC_MULTIRULE',
  policyVersion: 'pol-v1',
  controlLevels: 2,
  activeRules: ['1_2s', '1_3s', 'R_4s', '2_2s', '4_1s', '8_x'],
};

const POLICY_V2: WestgardPolicyConfig = {
  mode: 'WESTGARD_SIGMA',
  policyVersion: 'pol-v2',
  controlLevels: 2,
  activeRules: ['1_3s', 'R_4s', '2_2s'],
};

const TEMPORAL_LIMITS: ControlLimitVersion[] = [
  {
    id: 'lim-l1-lot1-v1',
    controlLotId: 'ctrl-lot-1',
    assayId: 'assay-hba1c',
    levelNo: 1,
    targetMean: 6.0,
    targetSd: 0.1,
    statsSource: 'LAB_20PT',
    baselineN: 20,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveTo: '2026-07-01T00:00:00Z',
    approvedBy: 'sup-01',
    approvedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'lim-l1-lot1-v2',
    controlLotId: 'ctrl-lot-1',
    assayId: 'assay-hba1c',
    levelNo: 1,
    targetMean: 6.05,
    targetSd: 0.08,
    statsSource: 'LAB_20PT',
    baselineN: 40,
    effectiveFrom: '2026-07-01T00:00:00Z',
    effectiveTo: '2026-10-01T00:00:00Z',
    approvedBy: 'sup-01',
    approvedAt: '2026-07-01T00:00:00Z',
  },
  {
    id: 'lim-l1-lot2-v1',
    controlLotId: 'ctrl-lot-2',
    assayId: 'assay-hba1c',
    levelNo: 1,
    targetMean: 5.8,
    targetSd: 0.1,
    statsSource: 'MFR_UNVERIFIED',
    baselineN: 5,
    effectiveFrom: '2026-10-01T00:00:00Z',
    effectiveTo: null,
  },
  {
    id: 'lim-l2-lot1-v1',
    controlLotId: 'ctrl-lot-l2',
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

describe('Temporal Control Limit Versioning & Policy Snapshots', () => {
  it('resolves exact boundary timestamps [effectiveFrom, effectiveTo) cleanly without overlap drift', () => {
    const justBeforeV2 = resolveControlLimitVersion(
      { levelNo: 1, value: 6.0 },
      '2026-06-30T23:59:59Z',
      TEMPORAL_LIMITS,
    );
    expect(justBeforeV2.id).toBe('lim-l1-lot1-v1');

    const exactV2Start = resolveControlLimitVersion(
      { levelNo: 1, value: 6.05 },
      '2026-07-01T00:00:00Z',
      TEMPORAL_LIMITS,
    );
    expect(exactV2Start.id).toBe('lim-l1-lot1-v2');

    const exactLot2Start = resolveControlLimitVersion(
      { levelNo: 1, value: 5.8 },
      '2026-10-01T00:00:00Z',
      TEMPORAL_LIMITS,
    );
    expect(exactLot2Start.id).toBe('lim-l1-lot2-v1');
    expect(exactLot2Start.controlLotId).toBe('ctrl-lot-2');
  });

  it('never alters historical Z-scores or verdicts when a new control lot or tightened SD is introduced later', () => {
    // 6.20% under v1 (mean 6.00, SD 0.10) => exact +2.000s (ACCEPT)
    const runInMay = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-05-15T08:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.2 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: TEMPORAL_LIMITS,
      history: [],
      policy: POLICY_V1,
    });
    expect(runInMay.verdict).toBe('ACCEPT');
    expect(runInMay.evaluatedObservations[0]?.limitVersionId).toBe('lim-l1-lot1-v1');
    expect(runInMay.evaluatedObservations[0]?.zScore).toBe(2);

    // Same 6.20% under lot-2 (mean 5.80, SD 0.10) => +4.000s (1_3s REJECT)
    const runInNov = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-11-15T08:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.2 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: TEMPORAL_LIMITS,
      history: [],
      policy: POLICY_V1,
    });
    expect(runInNov.verdict).toBe('REJECT');
    expect(runInNov.evaluatedObservations[0]?.limitVersionId).toBe('lim-l1-lot2-v1');
    expect(runInNov.evaluatedObservations[0]?.zScore).toBe(4);
    expect(runInNov.unverifiedStatsNotice).toBe(true);
  });

  it('records exact policyVersion snapshot on every evaluated run across policy updates', () => {
    const r1 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 1,
      runTimestamp: '2026-05-15T08:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.21 }, // +2.1s -> WARNING under pol-v1
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: TEMPORAL_LIMITS,
      history: [],
      policy: POLICY_V1,
    });
    expect(r1.policyVersion).toBe('pol-v1');
    expect(r1.verdict).toBe('WARNING');

    const r2 = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 2,
      runTimestamp: '2026-05-15T09:00:00Z',
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: 6.21 }, // +2.1s -> ACCEPT under pol-v2 (Sigma mode)
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: TEMPORAL_LIMITS,
      history: [],
      policy: POLICY_V2,
    });
    expect(r2.policyVersion).toBe('pol-v2');
    expect(r2.verdict).toBe('ACCEPT');
  });

  it('throws when no active limit version covers the requested runTimestamp', () => {
    expect(() =>
      resolveControlLimitVersion(
        { levelNo: 1, value: 6.0 },
        '2025-12-31T23:59:59Z',
        TEMPORAL_LIMITS,
      ),
    ).toThrow(/No active control limit version/i);
  });

  it('resolves ControlLimitVersion entries using effectiveFromIso, controlLotNumber, and approvedByAccountId', () => {
    const portableLimits: ControlLimitVersion[] = [
      {
        id: 'lim-iso-1',
        assayId: 'assay-hba1c',
        levelNo: 1,
        controlLotId: 'clot-iso-1',
        controlLotNumber: 'CTL-HBA1C-L1-26',
        targetMean: 6.0,
        targetSd: 0.1,
        statsSource: 'LAB_20PT',
        baselineN: 20,
        effectiveFromIso: '2026-01-01T00:00:00.000Z',
        approvedByAccountId: 'sup-01',
      },
      {
        id: 'lim-iso-2',
        assayId: 'assay-hba1c',
        levelNo: 1,
        controlLotId: 'clot-iso-2',
        controlLotNumber: 'CTL-HBA1C-L1-27',
        targetMean: 6.05,
        targetSd: 0.09,
        statsSource: 'LAB_20PT',
        baselineN: 25,
        effectiveFromIso: '2026-10-01T00:00:00.000Z',
        approvedByAccountId: 'sup-01',
      },
    ];

    const resolvedEarly = resolveControlLimitVersion(
      { levelNo: 1, value: 6.0 },
      '2026-06-01T00:00:00.000Z',
      portableLimits,
    );
    expect(resolvedEarly.id).toBe('lim-iso-1');
    expect(resolvedEarly.controlLotNumber).toBe('CTL-HBA1C-L1-26');

    const resolvedLate = resolveControlLimitVersion(
      { levelNo: 1, value: 6.05 },
      '2026-11-01T00:00:00.000Z',
      portableLimits,
    );
    expect(resolvedLate.id).toBe('lim-iso-2');
  });
});

describe('Anti-Repeat-Until-Passes Hard Lock across all 5 valid corrective action codes', () => {
  for (const actionCode of VALID_CORRECTIVE_ACTION_CODES) {
    it(`unlocks OUT_OF_CONTROL recovery QC cleanly when valid corrective action '${actionCode}' is logged`, () => {
      const res = evaluateQcRun({
        assayId: 'assay-hba1c',
        runSeq: 12,
        runTimestamp: '2026-05-15T12:00:00Z',
        currentLockStatus: 'OUT_OF_CONTROL',
        observations: [
          { levelNo: 1, value: 6.01 },
          { levelNo: 2, value: 9.5 },
        ],
        limitVersions: TEMPORAL_LIMITS,
        history: [],
        policy: POLICY_V1,
        correctiveAction: {
          code: actionCode as CorrectiveActionCode,
          note: `Logged ${actionCode} troubleshooting on CHEM-A1.`,
        },
      });
      expect(res.verdict).toBe('ACCEPT');
      expect(res.errorCode).toBeNull();
      expect(res.unlockedByCorrectiveAction).toBe(true);
      expect(res.nextLockStatus).toBe('IN_CONTROL');
    });
  }

  it('blocks multiple consecutive blind in-range repeats while OUT_OF_CONTROL without unlocking', () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const blocked = evaluateQcRun({
        assayId: 'assay-hba1c',
        runSeq: 10 + attempt,
        runTimestamp: `2026-05-15T1${attempt}:00:00Z`,
        currentLockStatus: 'OUT_OF_CONTROL',
        observations: [
          { levelNo: 1, value: 6.0 },
          { levelNo: 2, value: 9.5 },
        ],
        limitVersions: TEMPORAL_LIMITS,
        history: [],
        policy: POLICY_V1,
      });
      expect(blocked.verdict).toBe('BLOCKED_REPEAT');
      expect(blocked.errorCode).toBe(REPEAT_QC_BLOCKED_CODE);
      expect(blocked.nextLockStatus).toBe('OUT_OF_CONTROL');
    }
  });

  it('unlocks LOT_DRIFT_HOLD cleanly when NEW_REAGENT_LOT corrective action is recorded with passing QC', () => {
    const recovered = evaluateQcRun({
      assayId: 'assay-hba1c',
      runSeq: 20,
      runTimestamp: '2026-05-15T14:00:00Z',
      currentLockStatus: 'LOT_DRIFT_HOLD',
      observations: [
        { levelNo: 1, value: 6.0 },
        { levelNo: 2, value: 9.5 },
      ],
      limitVersions: TEMPORAL_LIMITS,
      history: [],
      policy: POLICY_V1,
      correctiveAction: {
        code: 'NEW_REAGENT_LOT',
        note: 'Switched back to verified baseline reagent lot.',
      },
    });
    expect(recovered.verdict).toBe('ACCEPT');
    expect(recovered.unlockedByCorrectiveAction).toBe(true);
    expect(recovered.nextLockStatus).toBe('IN_CONTROL');
  });
});
