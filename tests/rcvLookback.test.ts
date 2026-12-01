import { describe, expect, it } from 'vitest';
import {
  calculateLogNormalRcv95,
  calculateSymmetricRcv95,
  computeBracketWindow,
  CORRECTED_REPORT_REQUIRED,
  evaluateLookbackAccession,
  summarizeLookbackReview,
} from '../src/engine/rcvLookback';
import { PhiGuardBlockedError } from '../src/engine/phiGuard';

describe('Symmetric & asymmetric log-normal 95% Reference Change Value (RCV)', () => {
  it('computes HbA1c symmetric 95% RCV as ±6.41% (CV_A 1.67%, CV_I 1.60%)', () => {
    expect(calculateSymmetricRcv95(1.67, 1.6)).toBe(6.41);
  });

  it('computes asymmetric log-normal 95% RCV for right-skewed biological analytes', () => {
    const ln = calculateLogNormalRcv95(2.5, 20.0);
    expect(ln.cvTotalPct).toBe(20.16);
    expect(ln.positivePct).toBeGreaterThan(Math.abs(ln.negativePct));
    expect(ln.positivePct).toBeGreaterThan(60);
    expect(ln.negativePct).toBeLessThan(-40);
  });

  it('rejects invalid CV inputs (both zero, negative, or non-finite)', () => {
    expect(() => calculateSymmetricRcv95(0, 0)).toThrow(RangeError);
    expect(() => calculateSymmetricRcv95(-1, 2)).toThrow(RangeError);
    expect(() => calculateLogNormalRcv95(0, 0)).toThrow(RangeError);
    expect(() => calculateLogNormalRcv95(1, -2)).toThrow(RangeError);
  });
});

describe('Bracketed QC window & Zero-PHI accession adjudication', () => {
  it('computes valid bracket window duration in minutes and rejects inverted timestamps', () => {
    const win = computeBracketWindow('2026-12-01T08:00:00Z', '2026-12-01T10:30:00Z');
    expect(win.durationMinutes).toBe(150);
    expect(win.citation).toContain('42 CFR 493.1282(b)(2)');

    expect(() =>
      computeBracketWindow('2026-12-01T10:30:00Z', '2026-12-01T08:00:00Z'),
    ).toThrow(RangeError);
  });

  it('flags ACC-2026-0412 (6.80% -> 6.30% = -7.35% exceeding ±6.41% RCV) as CORRECTED_REPORT_REQUIRED then CORRECTED_REPORT_ISSUED', () => {
    const unnotified = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0412',
      originalValue: 6.8,
      retestValue: 6.3,
      cvAPct: 1.67,
      cvIPct: 1.6,
    });
    expect(unnotified.pctShift).toBe(-7.35);
    expect(unnotified.rcvThresholdPct).toBe(6.41);
    expect(unnotified.exceedsRcv).toBe(true);
    expect(unnotified.disposition).toBe(CORRECTED_REPORT_REQUIRED);
    expect(unnotified.citation).toContain('42 CFR 493.1291(k)');

    const notified = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0412',
      originalValue: 6.8,
      retestValue: 6.3,
      cvAPct: 1.67,
      cvIPct: 1.6,
      clinicianNotifiedAt: '2026-12-01T12:15:00Z',
    });
    expect(notified.exceedsRcv).toBe(true);
    expect(notified.disposition).toBe('CORRECTED_REPORT_ISSUED');
    expect(notified.clinicianNotifiedAt).toBe('2026-12-01T12:15:00Z');
  });

  it('marks retests within 95% RCV as NO_IMPACT and missing retests as PENDING_RETEST', () => {
    const within = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0405',
      originalValue: 6.8,
      retestValue: 6.6, // -2.94% <= 6.41%
      cvAPct: 1.67,
      cvIPct: 1.6,
    });
    expect(within.exceedsRcv).toBe(false);
    expect(within.disposition).toBe('NO_IMPACT');

    const pending = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0406',
      originalValue: 6.8,
      retestValue: null,
      cvAPct: 1.67,
      cvIPct: 1.6,
    });
    expect(pending.disposition).toBe('PENDING_RETEST');
    expect(pending.pctShift).toBeNull();
  });

  it('evaluates asymmetric log-normal positive vs negative breach thresholds separately', () => {
    // CV_A 2.5%, CV_I 20.0% -> neg ~ -42.5%, pos ~ +74%
    const drop50 = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0701',
      originalValue: 200,
      retestValue: 100, // -50% < neg RCV
      cvAPct: 2.5,
      cvIPct: 20.0,
      method: 'LOG_NORMAL',
    });
    expect(drop50.exceedsRcv).toBe(true);
    expect(drop50.disposition).toBe(CORRECTED_REPORT_REQUIRED);

    const rise50 = evaluateLookbackAccession({
      accessionToken: 'ACC-2026-0702',
      originalValue: 200,
      retestValue: 300, // +50% < pos RCV (~+74%)
      cvAPct: 2.5,
      cvIPct: 20.0,
      method: 'LOG_NORMAL',
    });
    expect(rise50.exceedsRcv).toBe(false);
    expect(rise50.disposition).toBe('NO_IMPACT');
  });

  it('blocks PHI in accession tokens with PhiGuardBlockedError', () => {
    expect(() =>
      evaluateLookbackAccession({
        accessionToken: 'Patient: Jane Doe',
        originalValue: 6.8,
        retestValue: 6.3,
        cvAPct: 1.67,
        cvIPct: 1.6,
      }),
    ).toThrow(PhiGuardBlockedError);
  });

  it('supports aggregate-only lookback and blocks completion on pending retests or unnotified RCV breaches', () => {
    const aggregateOnly = summarizeLookbackReview(18, []);
    expect(aggregateOnly.lookbackComplete).toBe(true);
    expect(aggregateOnly.aggregateSpecimenCount).toBe(18);

    const missingCount = summarizeLookbackReview(null, []);
    expect(missingCount.lookbackComplete).toBe(false);

    const withPending = summarizeLookbackReview(18, [
      {
        accessionToken: 'ACC-2026-0406',
        exceedsRcv: false,
        disposition: 'PENDING_RETEST',
        clinicianNotifiedAt: null,
      },
    ]);
    expect(withPending.lookbackComplete).toBe(false);
    expect(withPending.pendingRetestCount).toBe(1);

    const withUnnotified = summarizeLookbackReview(18, [
      {
        accessionToken: 'ACC-2026-0412',
        exceedsRcv: true,
        disposition: CORRECTED_REPORT_REQUIRED,
        clinicianNotifiedAt: null,
      },
    ]);
    expect(withUnnotified.lookbackComplete).toBe(false);
    expect(withUnnotified.unnotifiedCorrectedReportsCount).toBe(1);

    const complete = summarizeLookbackReview(18, [
      {
        accessionToken: 'ACC-2026-0412',
        exceedsRcv: true,
        disposition: 'CORRECTED_REPORT_ISSUED',
        clinicianNotifiedAt: '2026-12-01T12:15:00Z',
      },
    ]);
    expect(complete.lookbackComplete).toBe(true);
  });
});
