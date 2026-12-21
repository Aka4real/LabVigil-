import { describe, expect, it } from 'vitest';
import {
  investigateFailure,
  INVESTIGATOR_DISCLAIMER,
  SUSPECT_RULES,
} from '../../src/engine/investigator';

describe('Root-Cause Investigator Engine (improvement.md §8.3)', () => {
  it('defines all 17 weighted diagnostic signals in SUSPECT_RULES', () => {
    expect(SUSPECT_RULES).toHaveLength(17);
  });

  it('Cohort B Story 1 (Reagent shift): ranks Reagent as Top #1 High-confidence suspect', () => {
    const res = investigateFailure({
      assayCode: 'ALT',
      instrumentId: 'inst-selectra',
      reagentLotId: 'rlot-alt-new',
      controlLotId: 'ctrl-l1-ok',
      firedRules: ['2-2s', '4-1s'],
      levelZs: [
        { level: 1, z: 2.3 },
        { level: 2, z: 2.1 },
      ],
      reagentLotChangedWithin5Runs: true,
      otherAssaysSameReagentLotAffected: 1, // AST also shifted
      ep26CumulativeDriftAlert: true,
      reagentOnboardPctElapsed: 85,
      qgiScore: 1.5,
    });
    expect(res.disclaimer).toBe(INVESTIGATOR_DISCLAIMER);
    expect(res.suspects[0]!.category).toBe('Reagent');
    expect(res.suspects[0]!.confidence).toBe('High');
    expect(res.suspects[0]!.points).toBe(11); // 3+3+3+1+1
    expect(res.errorPatternSummary.errorClass).toBe('systematic');
    expect(res.errorPatternSummary.qgiHint).toMatch(/bias/i);
  });

  it('Cohort B Story 2 (Control L2 deterioration >30d): ranks Control material as Top #1 suspect', () => {
    const res = investigateFailure({
      assayCode: 'AST',
      controlLotId: 'ctrl-l2-old',
      firedRules: ['2-2s'],
      levelZs: [
        { level: 1, z: 0.2 },
        { level: 2, z: -2.6 },
      ],
      otherAnalytesSameControlLotAffected: 3,
      controlVialOpenDays: 35,
      controlOpenStabilityDays: 30,
      controlLotOrVialChangedWithin5Runs: false,
      qgiScore: 0.6,
    });
    expect(res.suspects[0]!.category).toBe('Control material');
    expect(res.suspects[0]!.confidence).toBe('High');
    expect(res.suspects[0]!.points).toBe(7); // 3+2+2
    expect(res.errorPatternSummary.qgiHint).toMatch(/imprecision/i);
  });

  it('Cohort B Story 3 (Bad calibration on Total Cholesterol): ranks Calibration as Top #1 suspect', () => {
    const res = investigateFailure({
      assayCode: 'CHOL',
      activeCalibrationId: 'cal-bad-1',
      firedRules: ['2-2s'],
      levelZs: [
        { level: 1, z: 2.2 },
        { level: 2, z: 2.4 },
      ],
      calibrationDoneSinceLastAccepted: true,
      latestCalibrationStatus: 'failed',
      calibratorLotChangedAtLatestCal: true,
      qgiScore: 1.0,
    });
    expect(res.suspects[0]!.category).toBe('Calibration');
    expect(res.suspects[0]!.confidence).toBe('High');
    expect(res.suspects[0]!.points).toBe(8); // 3+3+1+1
    expect(res.errorPatternSummary.qgiHint).toMatch(/mixed/i);
  });

  it('covers Instrument, Cold-Chain, Calibration Overdue, Random Technique, and fallback branches', () => {
    const instRes = investigateFailure({
      assayCode: 'GLU',
      firedRules: ['1-3s', '2-2s'],
      levelZs: [
        { level: 1, z: -3.2 },
        { level: 2, z: -2.4 },
      ],
      coldChainExcursionActive: true,
      instrumentSessionRejectRatio: 0.5,
      maintenanceEventLast3Days: true,
      latestCalibrationStatus: 'expired',
      calibrationIntervalDays: 30,
    });
    expect(instRes.suspects[0]!.category).toBe('Instrument');
    expect(instRes.suspects[0]!.points).toBe(7); // 4+2+1
    expect(instRes.errorPatternSummary.errorClass).toBe('both');
    expect(instRes.crossChecks7d.coldChainExcursion).toBe(true);

    const techRes = investigateFailure({
      assayCode: 'K',
      firedRules: ['1-3s'],
      levelZs: [
        { level: 1, z: 3.4 },
        { level: 2, z: -0.2 },
      ],
    });
    expect(techRes.suspects.some((s) => s.category === 'Technique')).toBe(true);
    expect(techRes.errorPatternSummary.direction).toBe('mixed');

    const emptyRes = investigateFailure({
      assayCode: 'NA',
      firedRules: [],
      levelZs: [],
    });
    expect(emptyRes.suspects[0]!.category).toBe('Technique');
    expect(emptyRes.suspects[0]!.confidence).toBe('Low');
    expect(emptyRes.errorPatternSummary.direction).toBe('neutral');
  });
});
