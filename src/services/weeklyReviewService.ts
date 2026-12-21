import { createHash, randomUUID } from 'node:crypto';
import { canonicalJsonStringify } from '../engine/auditChain';
import { assertNoPhi } from '../engine/phiGuard';
import {
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  queryRows,
  toMySqlDate,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';
import {
  DEFAULT_LAB_SETTINGS,
  LabSettings,
  verifyUserSignoffPin,
} from './onboardingService';

export type WeeklyReviewStatus =
  | 'open'
  | 'pending_review'
  | 'under_review'
  | 'returned'
  | 'signed'
  | 'signed_with_exceptions';

export interface WeeklyReviewPacketSnapshot {
  partA_kpis: {
    eventsScheduled: number;
    eventsCompleted: number;
    firstAttemptPassPct: number;
    retriesCount: number;
    passedAfterRetryCount: number;
    escalationsCount: number;
    missedCount: number;
    openTickets: number;
    closedTickets: number;
    calibrationsCount: number;
    calibrationsFailed: number;
    stockAlertsCount: number;
    isZeroQcWeek: boolean;
  };
  partB_instruments: Array<{
    instrumentId: string;
    instrumentName: string;
    assays: Array<{
      assayId: string;
      code: string;
      nRuns: number;
      passed: number;
      warned: number;
      rejected: number;
      rulesFired: string[];
    }>;
  }>;
  partC_exceptions: Array<{
    runId: string;
    assayId: string;
    verdict: string;
    attemptNo: number;
    correctiveActionCode: string | null;
  }>;
  partD_missedOrLate: Array<{
    eventId: string;
    assayId: string;
    eventDate: string;
    status: string;
  }>;
  partE_changes: {
    calibrations: number;
    lotChanges: number;
    maintenanceEvents: number;
  };
  partF_signatureBlock: {
    requiredAttestation: string;
  };
}

export interface WeeklyReviewRecord {
  id: string;
  labId: string;
  weekStart: string;
  weekEnd: string;
  status: WeeklyReviewStatus;
  dueAt: string;
  instrumentIds: string[];
  openedInstrumentIds: string[];
  snapshot: WeeklyReviewPacketSnapshot;
  snapshotHash: string | null;
  signedBy: string | null;
  signedRole: string | null;
  signedAt: string | null;
  secondSignedBy: string | null;
  secondSignedAt: string | null;
  meaning: string | null;
  pinVerified: boolean;
  comment: string | null;
  exceptions: string[];
  returnedTo: string | null;
  version: number;
}

export const WEEKLY_ATTESTATION_TEXT = "I have reviewed this week's QC and approve";

function parseSettings(raw: unknown): LabSettings {
  if (!raw || typeof raw !== 'string') return DEFAULT_LAB_SETTINGS;
  try {
    return { ...DEFAULT_LAB_SETTINGS, ...(JSON.parse(raw) as Partial<LabSettings>) };
  } catch {
    return DEFAULT_LAB_SETTINGS;
  }
}

function getLocalDateKey(isoOrDate: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(isoOrDate);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return isoOrDate.toISOString().slice(0, 10);
  }
}

export function computeWeekBounds(
  refDateIso: string,
  timezone: string,
  weekStartDay: LabSettings['week_start_day'] = 'monday',
): { weekStart: string; weekEnd: string } {
  const localKey = getLocalDateKey(new Date(refDateIso), timezone);
  const d = new Date(`${localKey}T12:00:00Z`);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const targetStart = weekStartDay === 'sunday' ? 0 : weekStartDay === 'saturday' ? 6 : 1;
  const diff = (day - targetStart + 7) % 7;
  const start = new Date(d.getTime() - diff * 86_400_000);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  return {
    weekStart: start.toISOString().slice(0, 10),
    weekEnd: end.toISOString().slice(0, 10),
  };
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapReview(
  row: Record<string, unknown>,
  openedInstrumentIds: string[] = [],
): WeeklyReviewRecord {
  return {
    id: String(row.id),
    labId: String(row.lab_id),
    weekStart: String(row.week_start).slice(0, 10),
    weekEnd: String(row.week_end).slice(0, 10),
    status: String(row.status) as WeeklyReviewStatus,
    dueAt: fromNullableMySqlDateTime(row.due_at as string | null) ?? String(row.due_at),
    instrumentIds: safeJson<string[]>(row.instrument_ids_json, []),
    openedInstrumentIds,
    snapshot: safeJson<WeeklyReviewPacketSnapshot>(row.snapshot_json, {
      partA_kpis: {
        eventsScheduled: 0, eventsCompleted: 0, firstAttemptPassPct: 0, retriesCount: 0,
        passedAfterRetryCount: 0, escalationsCount: 0, missedCount: 0, openTickets: 0,
        closedTickets: 0, calibrationsCount: 0, calibrationsFailed: 0, stockAlertsCount: 0,
        isZeroQcWeek: true,
      },
      partB_instruments: [],
      partC_exceptions: [],
      partD_missedOrLate: [],
      partE_changes: { calibrations: 0, lotChanges: 0, maintenanceEvents: 0 },
      partF_signatureBlock: { requiredAttestation: WEEKLY_ATTESTATION_TEXT },
    }),
    snapshotHash: row.snapshot_hash ? String(row.snapshot_hash) : null,
    signedBy: row.signed_by ? String(row.signed_by) : null,
    signedRole: row.signed_role ? String(row.signed_role) : null,
    signedAt: fromNullableMySqlDateTime(row.signed_at as string | null),
    secondSignedBy: row.second_signed_by ? String(row.second_signed_by) : null,
    secondSignedAt: fromNullableMySqlDateTime(row.second_signed_at as string | null),
    meaning: row.meaning ? String(row.meaning) : null,
    pinVerified: Boolean(row.pin_verified),
    comment: row.comment ? String(row.comment) : null,
    exceptions: safeJson<string[]>(row.exceptions_json, []),
    returnedTo: row.returned_to ? String(row.returned_to) : null,
    version: Number(row.version ?? 1),
  };
}

/**
 * Generates (or returns existing) 6-part Weekly Review packet for the target week.
 * Always generates a packet even when 0 QC runs occurred (showing missed slots).
 */
export async function generateWeeklyReviewPacket(params: {
  labId: string;
  actorAccountId: string;
  refDateIso?: string;
}): Promise<WeeklyReviewRecord> {
  const labRows = await queryRows<Record<string, unknown>>(
    'SELECT `timezone`, `settings_json` FROM `labs` WHERE `id` = ? LIMIT 1',
    [params.labId],
  );
  const tz = String(labRows[0]?.timezone ?? 'UTC');
  const settings = parseSettings(labRows[0]?.settings_json);
  const { weekStart, weekEnd } = computeWeekBounds(
    params.refDateIso ?? new Date().toISOString(),
    tz,
    settings.week_start_day,
  );

  const existing = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `weekly_reviews` WHERE `lab_id` = ? AND `week_start` = ? LIMIT 1',
    [params.labId, weekStart],
  );
  if (existing[0]) {
    return mapReview(existing[0]);
  }

  const startSql = `${weekStart} 00:00:00`;
  const endSql = `${weekEnd} 23:59:59`;

  const [assays, runs, events, tickets, cals, maint, alerts] = await Promise.all([
    queryRows<Record<string, unknown>>('SELECT * FROM `lab_assays` WHERE `lab_id` = ? AND `active` = 1', [params.labId]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `qc_runs` WHERE `lab_id` = ? AND `run_timestamp` >= ? AND `run_timestamp` <= ?', [params.labId, startSql, endSql]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `qc_events` WHERE `lab_id` = ? AND `event_date` >= ? AND `event_date` <= ?', [params.labId, weekStart, weekEnd]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `tickets` WHERE `lab_id` = ?', [params.labId]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `calibrations` WHERE `lab_id` = ? AND `performed_at` >= ? AND `performed_at` <= ?', [params.labId, startSql, endSql]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `instrument_events` WHERE `lab_id` = ? AND `at` >= ? AND `at` <= ?', [params.labId, startSql, endSql]).catch(() => []),
    queryRows<Record<string, unknown>>('SELECT * FROM `stock_alerts` WHERE `lab_id` = ? AND `acknowledged_at` IS NULL', [params.labId]).catch(() => []),
  ]);

  const byInstrument = new Map<string, { name: string; assays: WeeklyReviewPacketSnapshot['partB_instruments'][number]['assays'] }>();
  for (const a of assays) {
    const instId = String(a.instrument_id ?? a.analyzer_id ?? 'unassigned');
    const instName = String(a.analyzer_id ?? instId);
    const assayId = String(a.id);
    const assayRuns = runs.filter((r) => String(r.assay_id) === assayId);
    const rulesSet = new Set<string>();
    for (const r of assayRuns) {
      for (const field of [r.rejections_json, r.warnings_json]) {
        const list = safeJson<Array<{ rule?: string }>>(field, []);
        for (const item of list) if (item.rule) rulesSet.add(item.rule);
      }
    }
    const bucket = byInstrument.get(instId) ?? { name: instName, assays: [] };
    bucket.assays.push({
      assayId,
      code: String(a.code),
      nRuns: assayRuns.length,
      passed: assayRuns.filter((r) => r.verdict === 'ACCEPT').length,
      warned: assayRuns.filter((r) => r.verdict === 'WARNING').length,
      rejected: assayRuns.filter((r) => r.verdict === 'REJECT' || r.verdict === 'BLOCKED_REPEAT').length,
      rulesFired: Array.from(rulesSet),
    });
    byInstrument.set(instId, bucket);
  }

  const instrumentIds = Array.from(byInstrument.keys());
  if (instrumentIds.length === 0) instrumentIds.push('general-bench');

  const firstAttempts = runs.filter((r) => Number(r.attempt_no ?? 1) === 1);
  const firstPass = firstAttempts.filter((r) => r.verdict === 'ACCEPT' || r.verdict === 'WARNING').length;
  const retries = runs.filter((r) => Number(r.attempt_no ?? 1) >= 2);
  const passedAfterRetry = retries.filter((r) => r.verdict === 'ACCEPT' || r.verdict === 'WARNING').length;
  const missedEvents = events.filter((e) => e.status !== 'cleared');

  const snapshot: WeeklyReviewPacketSnapshot = {
    partA_kpis: {
      eventsScheduled: events.length,
      eventsCompleted: events.filter((e) => e.status === 'cleared').length,
      firstAttemptPassPct: firstAttempts.length > 0 ? Math.round((firstPass / firstAttempts.length) * 1000) / 10 : 0,
      retriesCount: retries.length,
      passedAfterRetryCount: passedAfterRetry,
      escalationsCount: events.filter((e) => e.status === 'escalated').length,
      missedCount: missedEvents.length,
      openTickets: tickets.filter((t) => t.status !== 'closed').length,
      closedTickets: tickets.filter((t) => t.status === 'closed').length,
      calibrationsCount: cals.length,
      calibrationsFailed: cals.filter((c) => c.outcome === 'failed').length,
      stockAlertsCount: alerts.length,
      isZeroQcWeek: runs.length === 0,
    },
    partB_instruments: Array.from(byInstrument.entries()).map(([instrumentId, data]) => ({
      instrumentId,
      instrumentName: data.name,
      assays: data.assays,
    })),
    partC_exceptions: runs
      .filter((r) => r.verdict === 'REJECT' || r.verdict === 'BLOCKED_REPEAT' || Number(r.attempt_no ?? 1) >= 2)
      .map((r) => ({
        runId: String(r.id),
        assayId: String(r.assay_id),
        verdict: String(r.verdict),
        attemptNo: Number(r.attempt_no ?? 1),
        correctiveActionCode: r.corrective_action_code ? String(r.corrective_action_code) : null,
      })),
    partD_missedOrLate: missedEvents.map((e) => ({
      eventId: String(e.id),
      assayId: String(e.assay_id),
      eventDate: String(e.event_date).slice(0, 10),
      status: String(e.status),
    })),
    partE_changes: {
      calibrations: cals.length,
      lotChanges: new Set(runs.map((r) => String(r.reagent_lot_id))).size,
      maintenanceEvents: maint.length,
    },
    partF_signatureBlock: {
      requiredAttestation: WEEKLY_ATTESTATION_TEXT,
    },
  };

  const id = randomUUID();
  const now = new Date();
  const dueAt = new Date(Date.parse(`${weekEnd}T23:59:59Z`) + settings.review_due_days * 86_400_000);
  const nowSql = toMySqlDateTime(now);

  await executeDml(
    'INSERT INTO `weekly_reviews` (`id`, `lab_id`, `week_start`, `week_end`, `status`, `due_at`, `instrument_ids_json`, `snapshot_json`, `snapshot_hash`, `signed_by`, `signed_role`, `signed_at`, `second_signed_by`, `second_signed_at`, `meaning`, `pin_verified`, `comment`, `exceptions_json`, `returned_to`, `version`, `created_at`, `created_by`, `updated_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      id, params.labId, toMySqlDate(weekStart), toMySqlDate(weekEnd), 'pending_review',
      toMySqlDateTime(dueAt), JSON.stringify(instrumentIds), JSON.stringify(snapshot),
      null, null, null, null, null, null, null, 0, null, JSON.stringify([]), null, 1,
      nowSql, params.actorAccountId, nowSql,
    ],
  );

  return {
    id,
    labId: params.labId,
    weekStart,
    weekEnd,
    status: 'pending_review',
    dueAt: normalizeSecondPrecisionIso(dueAt),
    instrumentIds,
    openedInstrumentIds: [],
    snapshot,
    snapshotHash: null,
    signedBy: null,
    signedRole: null,
    signedAt: null,
    secondSignedBy: null,
    secondSignedAt: null,
    meaning: null,
    pinVerified: false,
    comment: null,
    exceptions: [],
    returnedTo: null,
    version: 1,
  };
}

export async function recordSectionOpened(params: {
  labId: string;
  actor: ScopedActor;
  reviewId: string;
  instrumentId: string;
}): Promise<{ openedInstrumentIds: string[] }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.review_weekly');
  const existing = await queryRows<{ id: string }>(
    'SELECT `id` FROM `weekly_review_sections` WHERE `review_id` = ? AND `instrument_id` = ? AND `opened_by` = ? LIMIT 1',
    [params.reviewId, params.instrumentId, params.actor.accountId],
  );
  if (existing.length === 0) {
    await executeDml(
      'INSERT INTO `weekly_review_sections` (`id`, `lab_id`, `review_id`, `instrument_id`, `opened_by`, `opened_at`) VALUES (?, ?, ?, ?, ?, ?)',
      [randomUUID(), params.labId, params.reviewId, params.instrumentId, params.actor.accountId, toMySqlDateTime(new Date())],
    );
  }
  const all = await queryRows<{ instrument_id: string }>(
    'SELECT `instrument_id` FROM `weekly_review_sections` WHERE `review_id` = ? AND `opened_by` = ?',
    [params.reviewId, params.actor.accountId],
  );
  return { openedInstrumentIds: all.map((r) => r.instrument_id) };
}

export async function signWeeklyReview(params: {
  labId: string;
  actor: ScopedActor;
  reviewId: string;
  attestation: string;
  withExceptions?: boolean;
  exceptions?: string[];
  comment?: string;
  pin?: string;
}): Promise<WeeklyReviewRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.review_weekly');

  if (params.comment) assertNoPhi({ comment: params.comment }, 'signWeeklyReview');

  const rows = await repo.selectByLab<Record<string, unknown>>('weekly_reviews', '`id` = ?', [params.reviewId]);
  if (!rows[0]) throw new Error(`Weekly review '${params.reviewId}' not found.`);
  const review = mapReview(rows[0]);

  if (review.status === 'signed' || review.status === 'signed_with_exceptions') {
    throw new Error('WEEKLY_REVIEW_LOCKED: Signed weekly reviews are permanently immutable. Submit an amendment instead.');
  }

  // Enforce section-open tracking: reviewer must open every instrument section first
  const openedRows = await queryRows<{ instrument_id: string }>(
    'SELECT `instrument_id` FROM `weekly_review_sections` WHERE `review_id` = ? AND `opened_by` = ?',
    [review.id, params.actor.accountId],
  );
  const openedSet = new Set(openedRows.map((r) => r.instrument_id));
  const unopened = review.instrumentIds.filter((id) => !openedSet.has(id));
  if (unopened.length > 0) {
    throw new Error(
      `SECTIONS_NOT_OPENED: Open every instrument section before signing (remaining: ${unopened.join(', ')}).`,
    );
  }

  if (params.attestation.trim() !== WEEKLY_ATTESTATION_TEXT) {
    throw new Error(`Exact attestation required: "${WEEKLY_ATTESTATION_TEXT}"`);
  }

  const labRows = await queryRows<{ settings_json: string | null }>(
    'SELECT `settings_json` FROM `labs` WHERE `id` = ? LIMIT 1',
    [params.labId],
  );
  const settings = parseSettings(labRows[0]?.settings_json);

  let pinVerified = false;
  if (settings.require_signoff_pin || (params.pin && params.pin.trim().length > 0)) {
    const pinRes = await verifyUserSignoffPin({
      labId: params.labId,
      actor: params.actor,
      pin: params.pin ?? '',
    });
    if (!pinRes.verified) {
      throw new Error(`PIN_VERIFICATION_FAILED: ${pinRes.message}`);
    }
    pinVerified = true;
  }

  const snapshotHash = createHash('sha256')
    .update(canonicalJsonStringify(review.snapshot))
    .digest('hex');

  const nextStatus: WeeklyReviewStatus = params.withExceptions ? 'signed_with_exceptions' : 'signed';
  const now = new Date();
  const nowSql = toMySqlDateTime(now);

  await repo.updateByIdAndLab(
    'weekly_reviews',
    review.id,
    '`status` = ?, `snapshot_hash` = ?, `signed_by` = ?, `signed_role` = ?, `signed_at` = ?, `meaning` = ?, `pin_verified` = ?, `comment` = ?, `exceptions_json` = ?, `updated_at` = ?',
    [
      nextStatus, snapshotHash, params.actor.accountId, params.actor.role, nowSql,
      params.attestation.trim(), pinVerified ? 1 : 0, params.comment ?? null,
      JSON.stringify(params.exceptions ?? []), nowSql,
    ],
    review.version,
  );

  await repo.audit({
    eventType: 'WEEKLY_REVIEW_SIGNED',
    entityRef: review.id,
    payload: {
      weekStart: review.weekStart,
      status: nextStatus,
      snapshotHash,
      pinVerified,
      exceptionsCount: (params.exceptions ?? []).length,
    },
  });

  return {
    ...review,
    status: nextStatus,
    openedInstrumentIds: Array.from(openedSet),
    snapshotHash,
    signedBy: params.actor.accountId,
    signedRole: params.actor.role,
    signedAt: normalizeSecondPrecisionIso(now),
    meaning: params.attestation.trim(),
    pinVerified,
    comment: params.comment ?? null,
    exceptions: params.exceptions ?? [],
    version: review.version + 1,
  };
}

export async function returnWeeklyReview(params: {
  labId: string;
  actor: ScopedActor;
  reviewId: string;
  returnedTo: string;
  comment: string;
}): Promise<WeeklyReviewRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.review_weekly');
  if (!params.comment.trim() || !params.returnedTo.trim()) {
    throw new Error('Mandatory comment and named recipient are required to return a review.');
  }
  assertNoPhi({ comment: params.comment }, 'returnWeeklyReview');

  const rows = await repo.selectByLab<Record<string, unknown>>('weekly_reviews', '`id` = ?', [params.reviewId]);
  if (!rows[0]) throw new Error(`Weekly review '${params.reviewId}' not found.`);
  const review = mapReview(rows[0]);
  if (review.status === 'signed' || review.status === 'signed_with_exceptions') {
    throw new Error('WEEKLY_REVIEW_LOCKED: Cannot return a permanently signed weekly review.');
  }
  await repo.updateByIdAndLab(
    'weekly_reviews',
    review.id,
    "`status` = 'returned', `comment` = ?, `returned_to` = ?, `updated_at` = ?",
    [params.comment.trim(), params.returnedTo.trim(), toMySqlDateTime(new Date())],
    review.version,
  );
  await repo.audit({
    eventType: 'WEEKLY_REVIEW_RETURNED',
    entityRef: review.id,
    payload: { weekStart: review.weekStart, returnedTo: params.returnedTo.trim() },
  });
  return { ...review, status: 'returned', comment: params.comment.trim(), returnedTo: params.returnedTo.trim(), version: review.version + 1 };
}

export async function createWeeklyReviewAmendment(params: {
  labId: string;
  actor: ScopedActor;
  reviewId: string;
  reason: string;
  payload: Record<string, unknown>;
}): Promise<{ id: string; reviewId: string; approvedBy: string }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.review_weekly');
  if (params.reason.trim().length < 5) {
    throw new Error('A clear amendment reason (min 5 chars) is required.');
  }
  assertNoPhi({ reason: params.reason, ...params.payload }, 'createWeeklyReviewAmendment');

  const id = randomUUID();
  const nowSql = toMySqlDateTime(new Date());
  await repo.insertByLab(
    'weekly_review_amendments',
    ['id', 'lab_id', 'review_id', 'reason', 'payload_json', 'approved_by', 'approved_at', 'created_at'],
    [id, params.labId, params.reviewId, params.reason.trim(), JSON.stringify(params.payload), params.actor.accountId, nowSql, nowSql],
  );
  await repo.audit({
    eventType: 'WEEKLY_REVIEW_AMENDED',
    entityRef: id,
    payload: { reviewId: params.reviewId, reason: params.reason.trim() },
  });
  return { id, reviewId: params.reviewId, approvedBy: params.actor.accountId };
}

export async function listWeeklyReviews(labId: string, actor: ScopedActor): Promise<WeeklyReviewRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('weekly_reviews', undefined, [], '`week_start` DESC');
  const sections = await repo.selectByLab<Record<string, unknown>>('weekly_review_sections', '`opened_by` = ?', [actor.accountId]).catch(() => []);
  const openedByReview = new Map<string, string[]>();
  for (const s of sections) {
    const rid = String(s.review_id);
    const list = openedByReview.get(rid) ?? [];
    list.push(String(s.instrument_id));
    openedByReview.set(rid, list);
  }
  return rows.map((r) => mapReview(r, openedByReview.get(String(r.id)) ?? []));
}

export async function getDirectorDashboardMetrics(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  const [assays, runs, tickets, cals, alerts, reviews] = await Promise.all([
    repo.selectByLab<Record<string, unknown>>('lab_assays', '`active` = 1').catch(() => []),
    repo.selectByLab<Record<string, unknown>>('qc_runs').catch(() => []),
    repo.selectByLab<Record<string, unknown>>('tickets').catch(() => []),
    repo.selectByLab<Record<string, unknown>>('calibrations').catch(() => []),
    repo.selectByLab<Record<string, unknown>>('stock_alerts', '`acknowledged_at` IS NULL').catch(() => []),
    repo.selectByLab<Record<string, unknown>>('weekly_reviews').catch(() => []),
  ]);

  const firstAttempts = runs.filter((r) => Number(r.attempt_no ?? 1) === 1);
  const firstPass = firstAttempts.filter((r) => r.verdict === 'ACCEPT' || r.verdict === 'WARNING').length;
  const rejCount = runs.filter((r) => r.verdict === 'REJECT' || r.verdict === 'BLOCKED_REPEAT').length;

  const paretoCounts = new Map<string, number>();
  for (const t of tickets) {
    if (t.root_cause) {
      const cat = String(t.root_cause);
      paretoCounts.set(cat, (paretoCounts.get(cat) ?? 0) + 1);
    }
  }

  const atRiskAssays = assays
    .filter((a) => a.lock_status !== 'IN_CONTROL' || (a.sigma_score !== null && Number(a.sigma_score) < 4))
    .map((a) => ({
      assayId: String(a.id),
      code: String(a.code),
      analyzerId: String(a.analyzer_id ?? ''),
      sigmaScore: a.sigma_score !== null && a.sigma_score !== undefined ? Number(a.sigma_score) : null,
      lockStatus: String(a.lock_status ?? 'IN_CONTROL'),
    }));

  const validCals = cals.filter((c) => c.status === 'valid').length;
  const calCompliancePct = assays.length > 0 ? Math.min(100, Math.round((validCals / assays.length) * 100)) : 100;

  return {
    totalAssays: assays.length,
    totalRuns: runs.length,
    firstAttemptPassPct: firstAttempts.length > 0 ? Math.round((firstPass / firstAttempts.length) * 1000) / 10 : 100,
    failureRatePct: runs.length > 0 ? Math.round((rejCount / runs.length) * 1000) / 10 : 0,
    openTickets: tickets.filter((t) => t.status !== 'closed').length,
    unackStockAlerts: alerts.length,
    calibrationCompliancePct: calCompliancePct,
    pendingWeeklyReviews: reviews.filter((w) => w.status === 'pending_review' || w.status === 'under_review').length,
    signedWeeklyReviews: reviews.filter((w) => w.status === 'signed' || w.status === 'signed_with_exceptions').length,
    rootCausePareto: Array.from(paretoCounts.entries()).map(([category, count]) => ({ category, count })),
    atRiskAssays,
  };
}

export async function getReportDataset(params: {
  labId: string;
  actor: ScopedActor;
  reportType: string;
  periodStart: string;
  periodEnd: string;
}) {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('reports.export');
  const labRows = await queryRows<Record<string, unknown>>(
    'SELECT `name`, `accreditation_no`, `timezone` FROM `labs` WHERE `id` = ? LIMIT 1',
    [params.labId],
  );
  const header = {
    labName: String(labRows[0]?.name ?? 'LabVigil Laboratory'),
    accreditationNo: labRows[0]?.accreditation_no ? String(labRows[0].accreditation_no) : null,
    timezone: String(labRows[0]?.timezone ?? 'UTC'),
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    generatedAt: new Date().toISOString(),
    signoffStatus: 'DRAFT_OR_LIVE_EXTRACT',
  };

  let rows: Array<Record<string, unknown>> = [];
  switch (params.reportType) {
    case 'daily_qc':
    case 'levey_jennings':
    case 'monthly_performance':
      rows = await repo.selectByLab<Record<string, unknown>>('qc_runs').catch(() => []);
      break;
    case 'westgard_violations':
      rows = await repo.selectByLab<Record<string, unknown>>('qc_runs', "`verdict` IN ('REJECT','WARNING','BLOCKED_REPEAT')").catch(() => []);
      break;
    case 'weekly_summary':
      rows = await repo.selectByLab<Record<string, unknown>>('weekly_reviews').catch(() => []);
      break;
    case 'reagent_lot_history':
      rows = await repo.selectByLab<Record<string, unknown>>('reagent_lots').catch(() => []);
      break;
    case 'qc_lot_history':
      rows = await repo.selectByLab<Record<string, unknown>>('qc_control_lots').catch(() => []);
      break;
    case 'calibration_history':
      rows = await repo.selectByLab<Record<string, unknown>>('calibrations').catch(() => []);
      break;
    case 'equipment_maintenance':
      rows = await repo.selectByLab<Record<string, unknown>>('instrument_events').catch(() => []);
      break;
    case 'investigation_capa':
      rows = await repo.selectByLab<Record<string, unknown>>('tickets').catch(() => []);
      break;
    case 'inventory_burnrate':
      rows = await repo.selectByLab<Record<string, unknown>>('inventory_lots').catch(() => []);
      break;
    case 'personnel_competency':
      rows = await repo.selectByLab<Record<string, unknown>>('staff_competencies').catch(() => []);
      break;
    default:
      rows = [];
  }

  return {
    reportType: params.reportType,
    title: `LabVigil Report: ${params.reportType}`,
    header,
    rows,
  };
}
