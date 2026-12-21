import { describe, expect, it } from 'vitest';
import {
  convertRangeToSd,
  establishLimits,
  StatsPoint,
  summaryStats,
} from '../../src/engine/stats';

function makeSeries(values: number[], startDay = 1): StatsPoint[] {
  return values.map((value, idx) => {
    const day = startDay + Math.floor(idx / 2);
    const dd = String(Math.min(28, day)).padStart(2, '0');
    return { value, at: `2026-12-${dd}T08:00:00Z`, status: 'accepted' };
  });
}

describe('QC Summary Stats & 20-Point Limit Establishment Engine', () => {
  it('converts package insert ranges into target mean and SD', () => {
    expect(convertRangeToSd(36, 44, '2SD')).toEqual({ mean: 40, sd: 2 });
    expect(convertRangeToSd(34, 46, '3SD')).toEqual({ mean: 40, sd: 2 });
  });

  it('includes accepted/warning and excludes rejected/voided/excludeFromStats in summaryStats', () => {
    const pts: StatsPoint[] = [
      { value: 40, at: '2026-12-01T08:00:00Z', status: 'accepted' },
      { value: 42, at: '2026-12-02T08:00:00Z', status: 'warning' },
      { value: 99, at: '2026-12-03T08:00:00Z', status: 'rejected' },
      { value: 100, at: '2026-12-04T08:00:00Z', status: 'voided' },
      { value: 88, at: '2026-12-05T08:00:00Z', status: 'accepted', excludeFromStats: true },
    ];
    const st = summaryStats(pts, { mean: 40, sd: 2 }, 15);
    expect(st.n).toBe(2);
    expect(st.observedMean).toBe(41);
    expect(st.observedSd).toBeCloseTo(1.4142, 3);
    expect(st.biasPct).toBeCloseTo(2.5, 2);
    expect(st.sigma).not.toBeNull();
  });

  it('gates establishLimits on minPoints=20 and minDays=10 and excludes >3 SD outliers once', () => {
    const tooFew = makeSeries(Array(15).fill(40));
    expect(establishLimits({ mean: 40, sd: 2 }, tooFew).ready).toBe(false);

    const sameDay: StatsPoint[] = Array(20).fill(null).map(() => ({
      value: 40,
      at: '2026-12-01T08:00:00Z',
      status: 'accepted',
    }));
    expect(establishLimits({ mean: 40, sd: 2 }, sameDay).ready).toBe(false);

    const vals = [39, 41, 40, 40.5, 39.5, 41, 39, 40, 40.2, 39.8, 40.1, 39.9, 40.3, 39.7, 40.4, 39.6, 40.2, 39.8, 40.0, 50.0];
    const ok = establishLimits({ mean: 40, sd: 2 }, makeSeries(vals));
    expect(ok.ready).toBe(true);
    expect(ok.nExcluded).toBe(1);
    expect(ok.nIncluded).toBe(19);
    expect(ok.establishedMean).toBeCloseTo(40.03, 1);
  });
});
