import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashSignoffPin } from '../src/services/pinCrypto';

const db = {
  labs: new Map<string, Record<string, unknown>>(),
  reviews: new Map<string, Record<string, unknown>>(),
  sections: [] as Array<{ review_id: string; instrument_id: string; opened_by: string }>,
  amendments: [] as Array<Record<string, unknown>>,
  pins: new Map<string, Record<string, unknown>>(),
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
          if (/SELECT `timezone`, `settings_json` FROM `labs`/i.test(q) || /SELECT `settings_json` FROM `labs`/i.test(q)) {
            const l = db.labs.get(String(bound[0]));
            return { rows: l ? [l] : [] };
          }
          if (/SELECT \* FROM `lab_assays`/i.test(q)) {
            return { rows: [{ id: 'a-1', code: 'ALT', instrument_id: 'inst-selectra', analyzer_id: 'Selectra ProM', active: 1 }] };
          }
          if (/SELECT \* FROM `qc_events`/i.test(q)) {
            return { rows: [{ id: 'ev-1', assay_id: 'a-1', event_date: '2026-12-16', status: 'due' }] };
          }
          if (/SELECT \* FROM `weekly_reviews` WHERE `lab_id` = \? AND `week_start` = \?/i.test(q)) {
            const found = Array.from(db.reviews.values()).find((r) => r.lab_id === bound[0] && r.week_start === bound[1]);
            return { rows: found ? [found] : [] };
          }
          if (/SELECT \* FROM `weekly_reviews` WHERE `lab_id` = \? AND \(`id` = \?\)/i.test(q)) {
            const r = db.reviews.get(String(bound[1]));
            return { rows: r && r.lab_id === bound[0] ? [r] : [] };
          }
          if (/INSERT INTO `weekly_reviews`/i.test(q)) {
            db.reviews.set(String(bound[0]), {
              id: bound[0], lab_id: bound[1], week_start: bound[2], week_end: bound[3],
              status: bound[4], due_at: bound[5], instrument_ids_json: bound[6],
              snapshot_json: bound[7], version: 1,
            });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT `id` FROM `weekly_review_sections`/i.test(q)) {
            const hit = db.sections.find((s) => s.review_id === bound[0] && s.instrument_id === bound[1] && s.opened_by === bound[2]);
            return { rows: hit ? [{ id: 'sec-1' }] : [] };
          }
          if (/INSERT INTO `weekly_review_sections`/i.test(q)) {
            db.sections.push({ review_id: String(bound[2]), instrument_id: String(bound[3]), opened_by: String(bound[4]) });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT `instrument_id` FROM `weekly_review_sections`/i.test(q)) {
            return { rows: db.sections.filter((s) => s.review_id === bound[0] && s.opened_by === bound[1]) };
          }
          if (/UPDATE `weekly_reviews` SET `status` = \?, `snapshot_hash` = \?/i.test(q)) {
            const r = db.reviews.get(String(bound[10]));
            if (r) {
              r.status = bound[0];
              r.snapshot_hash = bound[1];
              r.signed_by = bound[2];
              r.pin_verified = bound[6];
              r.version = Number(r.version) + 1;
            }
            return { rows: { affectedRows: r ? 1 : 0 } };
          }
          if (/INSERT INTO `weekly_review_amendments`/i.test(q)) {
            db.amendments.push({ id: bound[0], review_id: bound[2], reason: bound[3] });
            return { rows: { affectedRows: 1 } };
          }
          if (/SELECT \* FROM `user_signoff_pins`/i.test(q)) {
            const p = db.pins.get(String(bound[1]));
            return { rows: p ? [p] : [] };
          }
          if (/UPDATE `user_signoff_pins`/i.test(q)) {
            const p = db.pins.get(String(bound[4]));
            if (p) { p.failed_attempts = bound[0]; p.locked_until = bound[1]; }
            return { rows: { affectedRows: 1 } };
          }
          if (/INSERT INTO `audit_ledger`/i.test(q)) {
            db.audits.push({ raw: bound });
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

import {
  createWeeklyReviewAmendment,
  generateWeeklyReviewPacket,
  recordSectionOpened,
  returnWeeklyReview,
  signWeeklyReview,
  WEEKLY_ATTESTATION_TEXT,
} from '../src/services/weeklyReviewService';
import { ScopedActor } from '../src/storage/scopedRepo';

const DIR: ScopedActor = { accountId: 'acc-dir', labId: 'lab-1', role: 'director', status: 'active' };

describe('M7 Weekly Director Review, Section-Open Gate, PIN Sign-Off & Immutability', () => {
  beforeEach(() => {
    db.labs.clear();
    db.reviews.clear();
    db.sections.length = 0;
    db.amendments.length = 0;
    db.pins.clear();
    db.audits.length = 0;

    db.labs.set('lab-1', {
      timezone: 'Africa/Lagos',
      settings_json: JSON.stringify({ week_start_day: 'monday', review_due_days: 3, require_signoff_pin: true }),
    });
    const hashed = hashSignoffPin('482910');
    db.pins.set('acc-dir', {
      account_id: 'acc-dir',
      pin_hash: hashed.pinHash,
      pin_salt: hashed.pinSalt,
      failed_attempts: 0,
      locked_until: null,
    });
  });

  it('Demo Step 9: generates zero-QC week, blocks Sign until all sections opened, verifies PIN, locks immutably, and allows linked amendment', async () => {
    const rev = await generateWeeklyReviewPacket({
      labId: 'lab-1',
      actorAccountId: 'system',
      refDateIso: '2026-12-16T12:00:00Z',
    });
    expect(rev.snapshot.partA_kpis.isZeroQcWeek).toBe(true);
    expect(rev.snapshot.partD_missedOrLate).toHaveLength(1);
    expect(rev.instrumentIds).toEqual(['inst-selectra']);

    // Blocked before opening all instrument sections
    await expect(
      signWeeklyReview({ labId: 'lab-1', actor: DIR, reviewId: rev.id, attestation: WEEKLY_ATTESTATION_TEXT, pin: '482910' }),
    ).rejects.toThrow(/SECTIONS_NOT_OPENED/i);

    await recordSectionOpened({ labId: 'lab-1', actor: DIR, reviewId: rev.id, instrumentId: 'inst-selectra' });

    // Wrong PIN fails
    await expect(
      signWeeklyReview({ labId: 'lab-1', actor: DIR, reviewId: rev.id, attestation: WEEKLY_ATTESTATION_TEXT, pin: '000000' }),
    ).rejects.toThrow(/PIN_VERIFICATION_FAILED/i);

    // Correct PIN signs & locks with SHA-256 hash
    const signed = await signWeeklyReview({
      labId: 'lab-1',
      actor: DIR,
      reviewId: rev.id,
      attestation: WEEKLY_ATTESTATION_TEXT,
      pin: '482910',
    });
    expect(signed.status).toBe('signed');
    expect(signed.pinVerified).toBe(true);
    expect(signed.snapshotHash).toMatch(/^[a-f0-9]{64}$/);

    // Permanently immutable against return or re-sign
    await expect(
      returnWeeklyReview({ labId: 'lab-1', actor: DIR, reviewId: rev.id, returnedTo: 'acc-sr', comment: 'Try unlock' }),
    ).rejects.toThrow(/WEEKLY_REVIEW_LOCKED/i);

    // Post-sign correction allowed strictly as linked amendment
    const amend = await createWeeklyReviewAmendment({
      labId: 'lab-1',
      actor: DIR,
      reviewId: rev.id,
      reason: 'Add late equipment calibration remark',
      payload: { note: 'Calibration completed Monday morning' },
    });
    expect(amend.approvedBy).toBe('acc-dir');
    expect(db.amendments).toHaveLength(1);
  });
});
