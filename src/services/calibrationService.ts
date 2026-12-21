import { randomUUID } from 'node:crypto';
import {
  investigateFailure,
  InvestigationResult,
} from '../engine/investigator';
import { computeStabilityPercentElapsed } from '../engine/inventoryBurnRate';
import { assertNoPhi } from '../engine/phiGuard';
import {
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  queryRows,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';
import { createTriggeredQcEvent } from './dailyQcService';
import { appendStockLedgerIdempotent } from './inventoryService';
import { DEFAULT_LAB_SETTINGS, LabSettings } from './onboardingService';

export type CalibrationType = 'blank' | 'single_point' | 'two_point' | 'multi_point' | 'factor';
export type CalibrationOutcome = 'passed' | 'failed';
export type CalibrationStatus = 'valid' | 'pending_review' | 'failed' | 'superseded' | 'expired' | 'rejected';

export interface CalibrationRecord {
  id: string;
  labId: string;
  assayId: string;
  instrumentId: string | null;
  calibratorLotId: string | null;
  reagentLotId: string | null;
  performedAt: string;
  performedBy: string;
  reason: string;
  calibrationType: CalibrationType;
  factorOrSlope: number | null;
  rSquared: number | null;
  values: unknown[];
  acceptanceCriteria: string | null;
  outcome: CalibrationOutcome;
  status: CalibrationStatus;
  expiresAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  remarks: string | null;
}

function mapCalibration(row: Record<string, unknown>): CalibrationRecord {
  let values: unknown[] = [];
  try {
    if (row.values_json) values = JSON.parse(String(row.values_json)) as unknown[];
  } catch {
    values = [];
  }
  return {
    id: String(row.id),
    labId: String(row.lab_id),
    assayId: String(row.assay_id),
    instrumentId: row.instrument_id ? String(row.instrument_id) : null,
    calibratorLotId: row.calibrator_lot_id ? String(row.calibrator_lot_id) : null,
    reagentLotId: row.reagent_lot_id ? String(row.reagent_lot_id) : null,
    performedAt: fromNullableMySqlDateTime(row.performed_at as string | null) ?? String(row.performed_at),
    performedBy: String(row.performed_by),
    reason: String(row.reason ?? 'scheduled'),
    calibrationType: String(row.calibration_type ?? 'two_point') as CalibrationType,
    factorOrSlope: row.factor_or_slope !== null && row.factor_or_slope !== undefined ? Number(row.factor_or_slope) : null,
    rSquared: row.r_squared !== null && row.r_squared !== undefined ? Number(row.r_squared) : null,
    values,
    acceptanceCriteria: row.acceptance_criteria ? String(row.acceptance_criteria) : null,
    outcome: String(row.outcome ?? 'passed') as CalibrationOutcome,
    status: String(row.status ?? 'valid') as CalibrationStatus,
    expiresAt: fromNullableMySqlDateTime(row.expires_at as string | null),
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedAt: fromNullableMySqlDateTime(row.reviewed_at as string | null),
    remarks: row.remarks ? String(row.remarks) : null,
  };
}

async function loadLabSettings(labId: string): Promise<LabSettings> {
  const rows = await queryRows<{ settings_json: string | null }>(
    'SELECT `settings_json` FROM `labs` WHERE `id` = ? LIMIT 1',
    [labId],
  );
  if (!rows[0]?.settings_json) return DEFAULT_LAB_SETTINGS;
  try {
    return { ...DEFAULT_LAB_SETTINGS, ...(JSON.parse(rows[0].settings_json) as Partial<LabSettings>) };
  } catch {
    return DEFAULT_LAB_SETTINGS;
  }
}

async function supersedePreviousValidCalibrations(
  labId: string,
  assayId: string,
  keepId: string,
  nowSql: string,
): Promise<void> {
  await executeDml(
    "UPDATE `calibrations` SET `status` = 'superseded', `updated_at` = ? WHERE `lab_id` = ? AND `assay_id` = ? AND `status` = 'valid' AND `id` != ?",
    [nowSql, labId, assayId, keepId],
  );
}

/**
 * Records a calibration event. Technicians/New Scientists enter `pending_review`
 * when `require_cal_countersign` is enabled; Scientist+ calibrations immediately
 * supersede prior valid calibrations and trigger `post_calibration` QC.
 */
export async function recordCalibration(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  instrumentId?: string | null;
  calibratorLotId?: string | null;
  reagentLotId?: string | null;
  reason?: string;
  calibrationType: CalibrationType;
  factorOrSlope?: number | null;
  rSquared?: number | null;
  values?: unknown[];
  acceptanceCriteria?: string | null;
  outcome: CalibrationOutcome;
  validityDays?: number;
  remarks?: string | null;
  calibratorUnitsUsed?: number;
  performedAtIso?: string;
}): Promise<{
  calibration: CalibrationRecord;
  triggeredQcEventId: string | null;
  autoTicketRecommended: boolean;
}> {
  const repo = createScopedRepo(params.labId, params.actor);
  const perm = await repo.requireCapability('calibration.record', {
    instrumentId: params.instrumentId ?? undefined,
  });

  assertNoPhi(
    {
      reason: params.reason ?? '',
      remarks: params.remarks ?? '',
      acceptanceCriteria: params.acceptanceCriteria ?? '',
    },
    'recordCalibration',
  );

  const settings = await loadLabSettings(params.labId);
  const id = randomUUID();
  const now = new Date();
  const performedDate = params.performedAtIso ? new Date(params.performedAtIso) : now;
  const nowSql = toMySqlDateTime(now);
  const performedSql = toMySqlDateTime(performedDate);
  const validityDays = Math.max(1, params.validityDays ?? 30);
  const expiresIso = new Date(performedDate.getTime() + validityDays * 86_400_000).toISOString();
  const expiresSql = toMySqlDateTime(new Date(expiresIso));

  let status: CalibrationStatus;
  if (params.outcome === 'failed') {
    status = 'failed';
  } else if (perm.requiresCountersign && settings.require_cal_countersign) {
    status = 'pending_review';
  } else {
    status = 'valid';
  }

  await repo.insertByLab(
    'calibrations',
    [
      'id', 'lab_id', 'assay_id', 'instrument_id', 'calibrator_lot_id', 'reagent_lot_id',
      'performed_at', 'performed_by', 'reason', 'calibration_type', 'factor_or_slope',
      'r_squared', 'values_json', 'acceptance_criteria', 'outcome', 'status',
      'expires_at', 'reviewed_by', 'reviewed_at', 'remarks', 'attachments_json',
      'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, params.assayId, params.instrumentId ?? null,
      params.calibratorLotId ?? null, params.reagentLotId ?? null,
      performedSql, params.actor.accountId, params.reason ?? 'scheduled',
      params.calibrationType, params.factorOrSlope ?? null, params.rSquared ?? null,
      JSON.stringify(params.values ?? []), params.acceptanceCriteria ?? null,
      params.outcome, status, expiresSql,
      status === 'valid' ? params.actor.accountId : null,
      status === 'valid' ? nowSql : null,
      params.remarks ?? null, JSON.stringify([]),
      nowSql, params.actor.accountId, nowSql,
    ],
  );

  // Supersede prior valid calibrations only when this one is immediately valid
  if (status === 'valid') {
    await supersedePreviousValidCalibrations(params.labId, params.assayId, id, nowSql);
  }

  // Idempotent calibrator stock debit if linked
  if (params.calibratorLotId) {
    await appendStockLedgerIdempotent({
      labId: params.labId,
      lotId: params.calibratorLotId,
      kind: 'calibration',
      deltaUnits: -Math.max(1, params.calibratorUnitsUsed ?? 1),
      refType: 'calibration',
      refId: id,
      actorAccountId: params.actor.accountId,
      note: `Calibration ${id}`,
    }).catch(() => undefined);
  }

  // Triggered QC hook (post_calibration) — marks assay NOT_CLEARED until QC passes
  let triggeredQcEventId: string | null = null;
  if (status === 'valid' || status === 'pending_review') {
    const evt = await createTriggeredQcEvent({
      labId: params.labId,
      actor: params.actor,
      assayId: params.assayId,
      instrumentId: params.instrumentId ?? null,
      triggerKind: 'post_calibration',
      dueAtIso: now.toISOString(),
    }).catch(() => null);
    triggeredQcEventId = evt?.id ?? null;
  } else if (status === 'failed') {
    await executeDml(
      "UPDATE `lab_assays` SET `reporting_status` = 'NOT_CLEARED', `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?",
      [nowSql, params.assayId, params.labId],
    );
  }

  await repo.audit({
    eventType: `CALIBRATION_${status.toUpperCase()}`,
    entityRef: id,
    payload: {
      assayId: params.assayId,
      calibrationType: params.calibrationType,
      outcome: params.outcome,
      status,
      triggeredQcEventId,
      requiresCountersign: perm.requiresCountersign,
    },
  });

  return {
    calibration: {
      id,
      labId: params.labId,
      assayId: params.assayId,
      instrumentId: params.instrumentId ?? null,
      calibratorLotId: params.calibratorLotId ?? null,
      reagentLotId: params.reagentLotId ?? null,
      performedAt: normalizeSecondPrecisionIso(performedDate),
      performedBy: params.actor.accountId,
      reason: params.reason ?? 'scheduled',
      calibrationType: params.calibrationType,
      factorOrSlope: params.factorOrSlope ?? null,
      rSquared: params.rSquared ?? null,
      values: params.values ?? [],
      acceptanceCriteria: params.acceptanceCriteria ?? null,
      outcome: params.outcome,
      status,
      expiresAt: normalizeSecondPrecisionIso(expiresIso),
      reviewedBy: status === 'valid' ? params.actor.accountId : null,
      reviewedAt: status === 'valid' ? normalizeSecondPrecisionIso(now) : null,
      remarks: params.remarks ?? null,
    },
    triggeredQcEventId,
    autoTicketRecommended: params.outcome === 'failed',
  };
}

/**
 * Countersigns or rejects a `pending_review` calibration (Scientist+ only).
 */
export async function countersignCalibration(params: {
  labId: string;
  actor: ScopedActor;
  calibrationId: string;
  decision: 'approve' | 'reject';
  remarks?: string;
}): Promise<{ calibration: CalibrationRecord; triggeredQcEventId: string | null }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('calibration.countersign');

  if (params.remarks) {
    assertNoPhi(params.remarks, 'countersignCalibration.remarks');
  }

  const rows = await repo.selectByLab<Record<string, unknown>>('calibrations', '`id` = ?', [params.calibrationId]);
  if (!rows[0]) {
    throw new Error(`Calibration '${params.calibrationId}' not found.`);
  }
  const existing = mapCalibration(rows[0]);
  if (existing.status !== 'pending_review') {
    throw new Error(`Only 'pending_review' calibrations can be countersigned (current: '${existing.status}').`);
  }

  const now = new Date();
  const nowSql = toMySqlDateTime(now);
  const nextStatus: CalibrationStatus = params.decision === 'approve' ? 'valid' : 'rejected';

  await executeDml(
    'UPDATE `calibrations` SET `status` = ?, `reviewed_by` = ?, `reviewed_at` = ?, `remarks` = COALESCE(?, `remarks`), `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
    [nextStatus, params.actor.accountId, nowSql, params.remarks ?? null, nowSql, existing.id, params.labId],
  );

  let triggeredQcEventId: string | null = null;
  if (nextStatus === 'valid') {
    await supersedePreviousValidCalibrations(params.labId, existing.assayId, existing.id, nowSql);
    const evt = await createTriggeredQcEvent({
      labId: params.labId,
      actor: params.actor,
      assayId: existing.assayId,
      instrumentId: existing.instrumentId,
      triggerKind: 'post_calibration',
      dueAtIso: now.toISOString(),
    }).catch(() => null);
    triggeredQcEventId = evt?.id ?? null;
  }

  await repo.audit({
    eventType: `CALIBRATION_COUNTERSIGN_${nextStatus.toUpperCase()}`,
    entityRef: existing.id,
    payload: {
      assayId: existing.assayId,
      decision: params.decision,
      reviewedBy: params.actor.accountId,
      triggeredQcEventId,
    },
  });

  return {
    calibration: {
      ...existing,
      status: nextStatus,
      reviewedBy: params.actor.accountId,
      reviewedAt: normalizeSecondPrecisionIso(now),
      remarks: params.remarks ?? existing.remarks,
    },
    triggeredQcEventId,
  };
}

export async function listCalibrationsForLab(
  labId: string,
  actor: ScopedActor,
  assayId?: string,
): Promise<CalibrationRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = assayId
    ? await repo.selectByLab<Record<string, unknown>>('calibrations', '`assay_id` = ?', [assayId], '`performed_at` DESC')
    : await repo.selectByLab<Record<string, unknown>>('calibrations', undefined, [], '`performed_at` DESC');
  return rows.map(mapCalibration);
}

export async function getActiveCalibrationForAssay(
  labId: string,
  assayId: string,
): Promise<CalibrationRecord | null> {
  const nowSql = toMySqlDateTime(new Date());
  const rows = await queryRows<Record<string, unknown>>(
    "SELECT * FROM `calibrations` WHERE `lab_id` = ? AND `assay_id` = ? AND `status` = 'valid' AND (`expires_at` IS NULL OR `expires_at` >= ?) ORDER BY `performed_at` DESC LIMIT 1",
    [labId, assayId, nowSql],
  );
  return rows[0] ? mapCalibration(rows[0]) : null;
}

/**
 * Triggers unscheduled QC events across all active assays attached to an instrument
 * (used for `post_maintenance` and `return_to_service` hooks).
 */
export async function triggerQcEventsForInstrument(params: {
  labId: string;
  actor: ScopedActor;
  instrumentId: string;
  triggerKind: 'post_maintenance' | 'return_to_service';
}): Promise<number> {
  const assays = await queryRows<{ id: string }>(
    'SELECT `id` FROM `lab_assays` WHERE `lab_id` = ? AND `instrument_id` = ? AND `active` = 1',
    [params.labId, params.instrumentId],
  );
  for (const a of assays) {
    await createTriggeredQcEvent({
      labId: params.labId,
      actor: params.actor,
      assayId: a.id,
      instrumentId: params.instrumentId,
      triggerKind: params.triggerKind,
    });
  }
  return assays.length;
}

/**
 * Assembles 7-day 4-FK triangulation context from Forge SQL and delegates
 * deterministically to pure `investigateFailure()` in `src/engine/investigator.ts`.
 */
export async function runFailureInvestigationForAssay(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  runId?: string | null;
}): Promise<InvestigationResult> {
  const repo = createScopedRepo(params.labId, params.actor);
  const assayRows = await repo.selectByLab<Record<string, unknown>>('lab_assays', '`id` = ?', [params.assayId]);
  const assay = assayRows[0];
  if (!assay) throw new Error(`Assay '${params.assayId}' not found.`);

  const recentRuns = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `qc_runs` WHERE `lab_id` = ? AND `assay_id` = ? ORDER BY `run_timestamp` DESC, `run_seq` DESC LIMIT 10',
    [params.labId, params.assayId],
  );
  const targetRun = params.runId
    ? recentRuns.find((r) => String(r.id) === params.runId) ?? recentRuns[0]
    : recentRuns[0];

  const last5 = recentRuns.slice(0, 5);
  const reagentLotId = targetRun ? String(targetRun.reagent_lot_id ?? '') : null;
  const controlLotId = targetRun ? String(targetRun.control_lot_l1_id ?? '') : null;
  const instrumentId = assay.instrument_id ? String(assay.instrument_id) : null;

  const reagentLotChangedWithin5Runs =
    last5.length >= 2 && new Set(last5.map((r) => String(r.reagent_lot_id))).size > 1;
  const controlLotOrVialChangedWithin5Runs =
    last5.length >= 2 && new Set(last5.map((r) => String(r.control_lot_l1_id))).size > 1;

  const firedRules: string[] = [];
  if (targetRun?.rejections_json) {
    try {
      const rejs = JSON.parse(String(targetRun.rejections_json)) as Array<{ rule?: string }>;
      for (const r of rejs) if (r.rule) firedRules.push(r.rule);
    } catch {
      // ignore malformed historical json
    }
  }

  const levelZs = targetRun
    ? [
        { level: 1, z: Number(targetRun.l1_z ?? 0) },
        { level: 2, z: Number(targetRun.l2_z ?? 0) },
      ]
    : [];

  // Cross-checks over past 7 days
  const cutoff7d = toMySqlDateTime(new Date(Date.now() - 7 * 86_400_000));
  const cutoff3d = toMySqlDateTime(new Date(Date.now() - 3 * 86_400_000));

  const otherReagentRejects = reagentLotId
    ? await queryRows<{ cnt: number }>(
        "SELECT COUNT(DISTINCT `assay_id`) AS cnt FROM `qc_runs` WHERE `lab_id` = ? AND `reagent_lot_id` = ? AND `assay_id` != ? AND `verdict` = 'REJECT' AND `run_timestamp` >= ?",
        [params.labId, reagentLotId, params.assayId, cutoff7d],
      )
    : [];

  const otherCtrlRejects = controlLotId
    ? await queryRows<{ cnt: number }>(
        "SELECT COUNT(DISTINCT `assay_id`) AS cnt FROM `qc_runs` WHERE `lab_id` = ? AND (`control_lot_l1_id` = ? OR `control_lot_l2_id` = ?) AND `assay_id` != ? AND `verdict` = 'REJECT' AND `run_timestamp` >= ?",
        [params.labId, controlLotId, controlLotId, params.assayId, cutoff7d],
      )
    : [];

  const maintEvents = instrumentId
    ? await queryRows<{ id: string }>(
        "SELECT `id` FROM `instrument_events` WHERE `lab_id` = ? AND `instrument_id` = ? AND `at` >= ? LIMIT 1",
        [params.labId, instrumentId, cutoff3d],
      )
    : [];

  const ep26Rows = await queryRows<{ id: string }>(
    "SELECT `id` FROM `reagent_lots` WHERE `lab_id` = ? AND `assay_id` = ? AND `status` = 'QUARANTINED_DRIFT' LIMIT 1",
    [params.labId, params.assayId],
  );

  const envRows = await queryRows<{ id: string }>(
    'SELECT `id` FROM `env_sensors_logs` WHERE `lab_id` = ? AND `excursion_flag` = 1 AND `logged_at` >= ? LIMIT 1',
    [params.labId, cutoff7d],
  );

  const cals = await repo.selectByLab<Record<string, unknown>>(
    'calibrations',
    '`assay_id` = ?',
    [params.assayId],
    '`performed_at` DESC',
  );
  const latestCal = cals[0] ? mapCalibration(cals[0]) : null;
  const lastAcceptedRun = recentRuns.find((r) => String(r.verdict) === 'ACCEPT' || String(r.verdict) === 'WARNING');
  const lastAcceptedAt = lastAcceptedRun ? fromNullableMySqlDateTime(lastAcceptedRun.run_timestamp as string | null) : null;
  const calSinceLastAccepted =
    Boolean(latestCal && lastAcceptedAt && Date.parse(latestCal.performedAt) > Date.parse(lastAcceptedAt));

  // Instrument session reject ratio
  let instrumentSessionRejectRatio: number | null = null;
  if (instrumentId) {
    const instAssays = await queryRows<{ id: string; lock_status: string }>(
      'SELECT `id`, `lock_status` FROM `lab_assays` WHERE `lab_id` = ? AND `instrument_id` = ? AND `active` = 1',
      [params.labId, instrumentId],
    );
    if (instAssays.length > 0) {
      const rejCount = instAssays.filter((a) => a.lock_status === 'OUT_OF_CONTROL').length;
      instrumentSessionRejectRatio = rejCount / instAssays.length;
    }
  }

  // Control vial open duration check
  let controlVialOpenDays: number | null = null;
  let controlOpenStabilityDays: number | null = null;
  if (controlLotId) {
    const ctrlRows = await queryRows<Record<string, unknown>>(
      'SELECT `opened_at`, `open_stability_days` FROM `qc_control_lots` WHERE `lab_id` = ? AND `id` = ? LIMIT 1',
      [params.labId, controlLotId],
    );
    const openedAt = ctrlRows[0]?.opened_at ? fromNullableMySqlDateTime(String(ctrlRows[0].opened_at)) : null;
    controlOpenStabilityDays = ctrlRows[0]?.open_stability_days ? Number(ctrlRows[0].open_stability_days) : 30;
    if (openedAt) {
      controlVialOpenDays = Math.floor((Date.now() - Date.parse(openedAt)) / 86_400_000);
    }
  }

  // Reagent onboard pct elapsed
  let reagentOnboardPctElapsed: number | null = null;
  if (reagentLotId) {
    const rRows = await queryRows<Record<string, unknown>>(
      'SELECT `opened_at`, `open_stability_days` FROM `reagent_lots` WHERE `lab_id` = ? AND `id` = ? LIMIT 1',
      [params.labId, reagentLotId],
    );
    const openedAt = rRows[0]?.opened_at ? fromNullableMySqlDateTime(String(rRows[0].opened_at)) : null;
    const stabDays = rRows[0]?.open_stability_days ? Number(rRows[0].open_stability_days) : 28;
    reagentOnboardPctElapsed = computeStabilityPercentElapsed(openedAt, stabDays);
  }

  return investigateFailure({
    assayCode: String(assay.code),
    instrumentId,
    reagentLotId,
    controlLotId,
    activeCalibrationId: latestCal?.id ?? null,
    firedRules,
    levelZs,
    qgiScore: assay.qgi_score !== null && assay.qgi_score !== undefined ? Number(assay.qgi_score) : null,
    reagentLotChangedWithin5Runs,
    otherAssaysSameReagentLotAffected: Number(otherReagentRejects[0]?.cnt ?? 0),
    ep26CumulativeDriftAlert: ep26Rows.length > 0,
    coldChainExcursionActive: envRows.length > 0,
    reagentOnboardPctElapsed,
    controlLotOrVialChangedWithin5Runs,
    otherAnalytesSameControlLotAffected: Number(otherCtrlRejects[0]?.cnt ?? 0),
    controlVialOpenDays,
    controlOpenStabilityDays,
    calibrationDoneSinceLastAccepted: calSinceLastAccepted,
    latestCalibrationStatus: latestCal
      ? latestCal.status === 'valid'
        ? 'valid'
        : latestCal.status === 'failed'
          ? 'failed'
          : latestCal.status === 'pending_review'
            ? 'pending_review'
            : latestCal.status === 'expired'
              ? 'expired'
              : 'none'
      : 'none',
    calibrationDaysSinceLast: latestCal
      ? Math.floor((Date.now() - Date.parse(latestCal.performedAt)) / 86_400_000)
      : null,
    calibrationIntervalDays: assay.calibration_interval_days ? Number(assay.calibration_interval_days) : 30,
    calibratorLotChangedAtLatestCal:
      cals.length >= 2 && String(cals[0]!.calibrator_lot_id ?? '') !== String(cals[1]!.calibrator_lot_id ?? ''),
    instrumentSessionRejectRatio,
    maintenanceEventLast3Days: maintEvents.length > 0,
  });
}
