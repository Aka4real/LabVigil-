import { randomUUID } from 'node:crypto';
import { verifyAuditChain } from '../engine/auditChain';
import { computeBurnRate, evaluateStockAlerts, LotStatus } from '../engine/inventoryBurnRate';
import {
  executeDml,
  listAuditLedger,
  queryRows,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';
import { emitNotification } from './notificationService';
import { escalateOverdueTicketsForLab } from './ticketService';
import { generateWeeklyReviewPacket } from './weeklyReviewService';

export type ScheduledCadence = 'fiveMinute' | 'hour' | 'day';
export type ScheduledJobName =
  | 'generate-qc-events'
  | 'ticket-timers'
  | 'stock-watch'
  | 'calibration-watch'
  | 'weekly-review-builder'
  | 'daily-digest'
  | 'audit-chain-check';

export interface JobRunSummary {
  jobName: ScheduledJobName;
  labId: string;
  windowKey: string;
  skipped: boolean;
  status: 'ok' | 'skipped_duplicate' | 'skipped_not_live' | 'failed';
  detail: Record<string, unknown>;
}

function getLocalParts(date: Date, timezone: string): { dateKey: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    return { dateKey: `${y}-${m}-${d}`, hour: Number.isFinite(h) ? h % 24 : 0 };
  } catch {
    return { dateKey: date.toISOString().slice(0, 10), hour: date.getUTCHours() };
  }
}

function buildWindowKey(jobName: ScheduledJobName, date: Date, timezone: string): string {
  const { dateKey, hour } = getLocalParts(date, timezone);
  if (jobName === 'generate-qc-events' || jobName === 'ticket-timers') {
    const bucket = Math.floor(date.getUTCMinutes() / 5) * 5;
    return `${date.toISOString().slice(0, 13)}:${String(bucket).padStart(2, '0')}`;
  }
  if (jobName === 'daily-digest' || jobName === 'audit-chain-check') {
    return dateKey;
  }
  return `${dateKey}T${String(hour).padStart(2, '0')}`;
}

/**
 * Claims an idempotent `(job_name, lab_id, window_key)` execution slot using
 * `INSERT IGNORE`. Returns `false` if this job already ran in this window.
 */
async function claimJobWindow(
  jobName: ScheduledJobName,
  labId: string,
  windowKey: string,
): Promise<string | null> {
  const id = randomUUID();
  const res = await executeDml(
    "INSERT IGNORE INTO `scheduled_job_runs` (`id`, `lab_id`, `job_name`, `window_key`, `started_at`, `finished_at`, `status`, `summary_json`) VALUES (?, ?, ?, ?, ?, NULL, 'running', NULL)",
    [id, labId, jobName, windowKey, toMySqlDateTime(new Date())],
  );
  return res.affectedRows > 0 ? id : null;
}

async function finishJobWindow(
  id: string,
  status: 'ok' | 'failed',
  summary: Record<string, unknown>,
): Promise<void> {
  await executeDml(
    'UPDATE `scheduled_job_runs` SET `finished_at` = ?, `status` = ?, `summary_json` = ? WHERE `id` = ?',
    [toMySqlDateTime(new Date()), status, JSON.stringify(summary), id],
  );
}

async function runSingleJobForLab(
  jobName: ScheduledJobName,
  lab: { id: string; timezone: string; status: string },
  now: Date,
): Promise<JobRunSummary> {
  const windowKey = buildWindowKey(jobName, now, lab.timezone);
  if (lab.status !== 'live') {
    return {
      jobName,
      labId: lab.id,
      windowKey,
      skipped: true,
      status: 'skipped_not_live',
      detail: { labStatus: lab.status },
    };
  }

  const runId = await claimJobWindow(jobName, lab.id, windowKey);
  if (!runId) {
    return {
      jobName,
      labId: lab.id,
      windowKey,
      skipped: true,
      status: 'skipped_duplicate',
      detail: {},
    };
  }

  try {
    let detail: Record<string, unknown> = {};
    const { dateKey, hour } = getLocalParts(now, lab.timezone);

    if (jobName === 'generate-qc-events') {
      const assays = await queryRows<{ id: string; instrument_id: string | null }>(
        'SELECT `id`, `instrument_id` FROM `lab_assays` WHERE `lab_id` = ? AND `active` = 1',
        [lab.id],
      ).catch(() => []);
      let created = 0;
      for (const a of assays) {
        const exists = await queryRows<{ id: string }>(
          'SELECT `id` FROM `qc_events` WHERE `lab_id` = ? AND `assay_id` = ? AND `event_date` = ? LIMIT 1',
          [lab.id, a.id, dateKey],
        ).catch(() => []);
        if (exists.length === 0) {
          const nowSql = toMySqlDateTime(now);
          await executeDml(
            "INSERT INTO `qc_events` (`id`, `lab_id`, `assay_id`, `instrument_id`, `slot_id`, `event_date`, `trigger_kind`, `due_at`, `status`, `attempts_count`, `cleared_at`, `cleared_by`, `created_at`, `created_by`, `updated_at`) VALUES (?, ?, ?, ?, NULL, ?, 'scheduled', ?, 'due', 0, NULL, NULL, ?, 'system-scheduler', ?)",
            [randomUUID(), lab.id, a.id, a.instrument_id, dateKey, nowSql, nowSql, nowSql],
          );
          created += 1;
        }
      }
      detail = { createdEvents: created, dateKey };
    } else if (jobName === 'ticket-timers') {
      detail = await escalateOverdueTicketsForLab({ labId: lab.id, nowIso: now.toISOString() });
    } else if (jobName === 'stock-watch') {
      const lots = await queryRows<Record<string, unknown>>(
        "SELECT * FROM `inventory_lots` WHERE `lab_id` = ? AND `status` IN ('released', 'in_use', 'low_stock')",
        [lab.id],
      ).catch(() => []);
      let alertsFired = 0;
      for (const lot of lots) {
        const balRows = await queryRows<{ bal: number }>(
          'SELECT COALESCE(SUM(`delta_units`), 0) AS bal FROM `stock_ledger` WHERE `lab_id` = ? AND `lot_id` = ?',
          [lab.id, String(lot.id)],
        ).catch(() => []);
        const rem = Number(balRows[0]?.bal ?? lot.total_units ?? 0);
        const burn = computeBurnRate({
          remainingUnits: rem,
          unitsPerQcLevel: 1,
          controlLevels: 2,
          totalConsumedLast14Days: Math.max(0, Number(lot.total_units ?? 0) - rem),
        });
        const findings = evaluateStockAlerts({
          lotId: String(lot.id),
          lotNumber: String(lot.lot_number),
          totalUnits: Number(lot.total_units ?? 0),
          remainingUnits: rem,
          expiryDate: String(lot.expiry_date ?? '2099-12-31').slice(0, 10),
          estimatedDaysRemaining: burn.estimatedDaysRemaining,
          status: String(lot.status) as LotStatus,
          nowIso: now.toISOString(),
        });
        alertsFired += findings.length;
      }
      detail = { lotsChecked: lots.length, alertsFired };
    } else if (jobName === 'calibration-watch') {
      const nowSql = toMySqlDateTime(now);
      const res = await executeDml(
        "UPDATE `calibrations` SET `status` = 'expired', `updated_at` = ? WHERE `lab_id` = ? AND `status` = 'valid' AND `expires_at` IS NOT NULL AND `expires_at` <= ?",
        [nowSql, lab.id, nowSql],
      ).catch(() => ({ affectedRows: 0 }));
      detail = { expiredCount: res.affectedRows ?? 0 };
    } else if (jobName === 'weekly-review-builder') {
      const review = await generateWeeklyReviewPacket({
        labId: lab.id,
        actorAccountId: 'system-weekly-builder',
        refDateIso: now.toISOString(),
      });
      detail = { reviewId: review.id, weekStart: review.weekStart };
    } else if (jobName === 'daily-digest') {
      if (hour === 7) {
        const members = await queryRows<{ user_id: string }>(
          "SELECT `user_id` FROM `lab_memberships` WHERE `lab_id` = ? AND `status` = 'active'",
          [lab.id],
        ).catch(() => []);
        for (const m of members) {
          await emitNotification({
            labId: lab.id,
            recipientAccountId: m.user_id,
            type: 'daily_digest',
            priority: 'info',
            title: `Daily LabVigil Summary (${dateKey})`,
            body: 'Review today’s due QC checks and open inventory or investigation items.',
          }).catch(() => undefined);
        }
        detail = { sentCount: members.length, dateKey };
      } else {
        detail = { skippedHour: hour };
      }
    } else if (jobName === 'audit-chain-check') {
      const ledger = await listAuditLedger().catch(() => []);
      const check = verifyAuditChain(ledger);
      detail = { status: check.status, verifiedCount: check.verifiedCount };
      if (check.status !== 'CHAIN_INTACT' && check.status !== 'EMPTY') {
        const dirs = await queryRows<{ user_id: string }>(
          "SELECT `user_id` FROM `lab_memberships` WHERE `lab_id` = ? AND `role` = 'director' AND `status` = 'active'",
          [lab.id],
        ).catch(() => []);
        for (const d of dirs) {
          await emitNotification({
            labId: lab.id,
            recipientAccountId: d.user_id,
            type: 'audit_chain_failure',
            priority: 'critical',
            title: 'Audit Hash Chain Verification Failure',
            body: `SHA-256 chain check returned ${check.status}. Inspect Audit & Reports immediately.`,
          }).catch(() => undefined);
        }
      }
    }

    await finishJobWindow(runId, 'ok', detail);
    return { jobName, labId: lab.id, windowKey, skipped: false, status: 'ok', detail };
  } catch (err) {
    const detail = { error: err instanceof Error ? err.message : String(err) };
    await finishJobWindow(runId, 'failed', detail).catch(() => undefined);
    return { jobName, labId: lab.id, windowKey, skipped: false, status: 'failed', detail };
  }
}

const JOBS_BY_CADENCE: Readonly<Record<ScheduledCadence, readonly ScheduledJobName[]>> = {
  fiveMinute: ['generate-qc-events', 'ticket-timers'],
  hour: ['stock-watch', 'calibration-watch', 'weekly-review-builder', 'daily-digest'],
  day: ['audit-chain-check'],
};

export async function runScheduledJobsForCadence(
  cadence: ScheduledCadence,
  nowIso?: string,
): Promise<JobRunSummary[]> {
  const now = nowIso ? new Date(nowIso) : new Date();
  const labs = await queryRows<{ id: string; timezone: string; status: string }>(
    'SELECT `id`, `timezone`, `status` FROM `labs`',
  ).catch(() => []);
  const results: JobRunSummary[] = [];
  for (const lab of labs) {
    for (const jobName of JOBS_BY_CADENCE[cadence]) {
      results.push(await runSingleJobForLab(jobName, lab, now));
    }
  }
  return results;
}

export async function listRecentJobRuns(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>(
    'scheduled_job_runs',
    undefined,
    [],
    '`started_at` DESC',
  );
  return rows.slice(0, 50).map((r) => ({
    id: String(r.id),
    jobName: String(r.job_name),
    windowKey: String(r.window_key),
    status: String(r.status),
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  }));
}
