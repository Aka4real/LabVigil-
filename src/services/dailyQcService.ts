import { randomUUID } from 'node:crypto';
import { checkLotQcEligibility, LotCategory, LotStatus } from '../engine/inventoryBurnRate';
import { assertNoPhi } from '../engine/phiGuard';
import { ROLE_RANK } from '../engine/rbac';
import { REPEAT_QC_BLOCKED_CODE } from '../engine/types';
import {
  calculateZScore,
  EnabledRuleSpec,
  evaluateRun,
  FiredRuleItem,
  RuleId,
  RunPoint,
} from '../engine/westgard';
import {
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  queryRows,
  toMySqlDate,
  toMySqlDateTime,
} from '../storage/repo';
import {
  createScopedRepo,
  ScopedActor,
  UnauthorizedActionError,
} from '../storage/scopedRepo';
import {
  appendStockLedgerIdempotent,
  getLotRemainingUnits,
} from './inventoryService';
import { DEFAULT_LAB_SETTINGS, LabSettings } from './onboardingService';

export const UNIFIED_CORRECTIVE_ACTION_CODES = [
  'REMIXED_RERAN_VIAL',
  'NEW_QC_VIAL',
  'CONTROL_RECONSTITUTED',
  'NEW_REAGENT_LOT',
  'RECALIBRATED',
  'PROBE_MAINTENANCE',
  'OTHER_WITH_NOTE',
] as const;

export type UnifiedCorrectiveActionCode = (typeof UNIFIED_CORRECTIVE_ACTION_CODES)[number];

export type QcTriggerKind =
  | 'scheduled'
  | 'post_calibration'
  | 'new_lot'
  | 'post_maintenance'
  | 'return_to_service';

export type QcEventStatus =
  | 'due'
  | 'overdue'
  | 'in_progress'
  | 'retrying'
  | 'escalated'
  | 'cleared';

export interface QcEventRecord {
  id: string;
  labId: string;
  assayId: string;
  instrumentId: string | null;
  slotId: string | null;
  eventDate: string;
  triggerKind: QcTriggerKind;
  dueAt: string;
  status: QcEventStatus;
  attemptsCount: number;
  clearedAt: string | null;
  clearedBy: string | null;
}

export interface DailyQcObservationInput {
  levelNo: 1 | 2 | 3;
  value: number;
  controlLotId: string;
  limitVersionId?: string;
}

export interface SubmitDailyQcInput {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  qcEventId?: string | null;
  reagentLotId: string;
  reagentInventoryLotId?: string | null;
  controlInventoryLotId?: string | null;
  calibrationId?: string | null;
  observations: DailyQcObservationInput[];
  runTimestampIso?: string;
  clientRequestId?: string;
  triggerKind?: QcTriggerKind;
  correctiveActionCode?: UnifiedCorrectiveActionCode | null;
  correctiveNote?: string | null;
  comment?: string | null;
  outlierConfirmed?: boolean;
  postEscalationRun?: boolean;
}

export interface SubmitDailyQcResult {
  ok: boolean;
  deduplicated: boolean;
  status:
    | 'accepted'
    | 'warning'
    | 'rejected'
    | 'blocked_repeat'
    | 'blocked'
    | 'incomplete'
    | 'needs_outlier_confirmation';
  errorCode: string | null;
  message: string;
  runId: string | null;
  qcEventId: string | null;
  attemptNo: number;
  retriesUsed: number;
  retriesRemaining: number;
  escalationRequired: boolean;
  nextLockStatus: string;
  nextReportingStatus: string;
  tags: string[];
  firedRules: FiredRuleItem[];
  evaluatedValues: Array<{
    levelNo: 1 | 2 | 3;
    value: number;
    zScore: number;
    targetMean: number;
    targetSd: number;
    controlLotId: string;
    targetId: string;
  }>;
  lotWarnings: string[];
  duplicateSlotWarning: boolean;
  maxAbsZ: number;
}

export interface TodayBenchItem {
  assayId: string;
  code: string;
  name: string;
  department: string;
  instrumentId: string | null;
  analyzerId: string;
  lockStatus: string;
  reportingStatus: string;
  clearedForTesting: boolean;
  qcEvent: QcEventRecord | null;
  lastRunAt: string | null;
  lastVerdict: string | null;
  lastAttemptNo: number;
  maxRetries: number;
  statusChip:
    | 'cleared'
    | 'warning'
    | 'passed_after_retry'
    | 'due'
    | 'overdue'
    | 'retrying'
    | 'not_cleared';
  tags: string[];
  hasValidCalibration: boolean;
}

export interface QcChartPointRow {
  runId: string;
  qcEventId: string | null;
  runSeq: number;
  runTimestamp: string;
  operatorAccountId: string;
  attemptNo: number;
  parentRunId: string | null;
  triggerKind: string;
  reagentLotId: string;
  calibrationId: string | null;
  verdict: string;
  correctiveActionCode: string | null;
  correctiveNote: string | null;
  comment: string | null;
  firedRules: FiredRuleItem[];
  tags: string[];
  values: Array<{
    id: string;
    levelNo: 1 | 2 | 3;
    controlLotId: string;
    targetId: string;
    measuredValue: number;
    zScore: number;
    excludeFromStats: boolean;
    voided: boolean;
    voidReason: string | null;
    voidedBy: string | null;
    voidedAt: string | null;
  }>;
}

const LEGACY_TO_CANONICAL_RULE: Readonly<Record<string, RuleId>> = {
  '1_2s': '1-2s',
  '1-2s': '1-2s',
  '1_3s': '1-3s',
  '1-3s': '1-3s',
  '2_2s': '2-2s',
  '2-2s': '2-2s',
  R_4s: 'R-4s',
  'R-4s': 'R-4s',
  '4_1s': '4-1s',
  '4-1s': '4-1s',
  '10_x': '10x',
  '10x': '10x',
  '8_x': '8x',
  '8x': '8x',
  '12_x': '12x',
  '12x': '12x',
  '6_x': '6x',
  '6x': '6x',
  '9_x': '9x',
  '9x': '9x',
  '3_1s': '3-1s',
  '3-1s': '3-1s',
  '2of3_2s': '2of3-2s',
  '2of3-2s': '2of3-2s',
  '7T': '7T',
};

function parseLabSettingsJson(raw: string | null | undefined): LabSettings {
  if (!raw) return DEFAULT_LAB_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<LabSettings>;
    return { ...DEFAULT_LAB_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_LAB_SETTINGS;
  }
}

function normalizeRules(activeRulesJson: string | null | undefined, ruleMode: string): EnabledRuleSpec[] {
  const defaultRules: EnabledRuleSpec[] =
    ruleMode === 'WESTGARD_SIGMA'
      ? [
          { rule: '1-3s', severity: 'reject' },
          { rule: '2-2s', severity: 'reject' },
          { rule: 'R-4s', severity: 'reject' },
          { rule: '4-1s', severity: 'reject' },
          { rule: '10x', severity: 'reject' },
          { rule: '7T', severity: 'warning' },
        ]
      : [
          { rule: '1-2s', severity: 'warning' },
          { rule: '1-3s', severity: 'reject' },
          { rule: '2-2s', severity: 'reject' },
          { rule: 'R-4s', severity: 'reject' },
          { rule: '4-1s', severity: 'reject' },
          { rule: '10x', severity: 'reject' },
          { rule: '7T', severity: 'warning' },
        ];
  if (!activeRulesJson) return defaultRules;
  try {
    const raw = JSON.parse(activeRulesJson) as unknown[];
    if (!Array.isArray(raw) || raw.length === 0) return defaultRules;
    const out: EnabledRuleSpec[] = [];
    const seen = new Set<RuleId>();
    for (const item of raw) {
      const mapped =
        typeof item === 'string'
          ? LEGACY_TO_CANONICAL_RULE[item]
          : undefined;
      if (!mapped || seen.has(mapped)) continue;
      if (mapped === '1-2s' && ruleMode === 'WESTGARD_SIGMA') continue;
      seen.add(mapped);
      out.push({
        rule: mapped,
        severity: mapped === '1-2s' || mapped === '7T' ? 'warning' : 'reject',
      });
    }
    if (!seen.has('7T')) {
      out.push({ rule: '7T', severity: 'warning' });
    }
    return out.length > 0 ? out : defaultRules;
  } catch {
    return defaultRules;
  }
}

export function isValidUnifiedCorrectiveAction(
  code: string | null | undefined,
  note: string | null | undefined,
): code is UnifiedCorrectiveActionCode {
  if (!code) return false;
  if (!(UNIFIED_CORRECTIVE_ACTION_CODES as readonly string[]).includes(code)) {
    return false;
  }
  if (code === 'OTHER_WITH_NOTE' && !(note && note.trim().length >= 3)) {
    return false;
  }
  return true;
}

async function loadLabSettings(labId: string): Promise<LabSettings> {
  const rows = await queryRows<{ settings_json: string | null }>(
    'SELECT `settings_json` FROM `labs` WHERE `id` = ? LIMIT 1',
    [labId],
  );
  return parseLabSettingsJson(rows[0]?.settings_json ?? null);
}

/**
 * Checks whether an assay currently has a valid non-expired calibration.
 * Safely returns `true` if no calibration table exists yet (e.g. unit mocks).
 */
async function checkHasValidCalibration(
  labId: string,
  assayId: string,
  calibrationId?: string | null,
): Promise<boolean> {
  try {
    const nowSql = toMySqlDateTime(new Date());
    if (calibrationId) {
      const rows = await queryRows<{ status: string; expires_at: string | null }>(
        'SELECT `status`, `expires_at` FROM `calibrations` WHERE `lab_id` = ? AND `id` = ? LIMIT 1',
        [labId, calibrationId],
      );
      const row = rows[0];
      if (!row) return false;
      const notExpired = !row.expires_at || row.expires_at >= nowSql;
      return row.status === 'valid' && notExpired;
    }
    const rows = await queryRows<{ id: string }>(
      'SELECT `id` FROM `calibrations` WHERE `lab_id` = ? AND `assay_id` = ? AND `status` = ? AND (`expires_at` IS NULL OR `expires_at` >= ?) LIMIT 1',
      [labId, assayId, 'valid', nowSql],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

function mapQcEventRow(row: Record<string, unknown>): QcEventRecord {
  return {
    id: String(row.id),
    labId: String(row.lab_id),
    assayId: String(row.assay_id),
    instrumentId: row.instrument_id ? String(row.instrument_id) : null,
    slotId: row.slot_id ? String(row.slot_id) : null,
    eventDate: String(row.event_date).slice(0, 10),
    triggerKind: String(row.trigger_kind) as QcTriggerKind,
    dueAt: fromNullableMySqlDateTime(row.due_at as string | null) ?? String(row.due_at),
    status: String(row.status) as QcEventStatus,
    attemptsCount: Number(row.attempts_count ?? 0),
    clearedAt: fromNullableMySqlDateTime(row.cleared_at as string | null),
    clearedBy: row.cleared_by ? String(row.cleared_by) : null,
  };
}

/**
 * Shared trigger hook used by daily scheduling, M5 calibrations, new lot opens,
 * maintenance logs, and return-to-service transitions.
 * Immediately marks the assay `NOT_CLEARED` for non-scheduled triggers.
 */
export async function createTriggeredQcEvent(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  instrumentId?: string | null;
  slotId?: string | null;
  triggerKind: QcTriggerKind;
  dueAtIso?: string;
  eventDate?: string;
}): Promise<QcEventRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  const id = randomUUID();
  const now = new Date();
  const dueAtIso = params.dueAtIso ?? now.toISOString();
  const eventDate = params.eventDate ?? dueAtIso.slice(0, 10);
  const nowSql = toMySqlDateTime(now);
  const dueSql = toMySqlDateTime(new Date(dueAtIso));

  await repo.insertByLab(
    'qc_events',
    [
      'id', 'lab_id', 'assay_id', 'instrument_id', 'slot_id', 'event_date',
      'trigger_kind', 'due_at', 'status', 'attempts_count', 'cleared_at',
      'cleared_by', 'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, params.assayId, params.instrumentId ?? null,
      params.slotId ?? null, toMySqlDate(eventDate), params.triggerKind,
      dueSql, 'due', 0, null, null, nowSql, params.actor.accountId, nowSql,
    ],
  );

  if (params.triggerKind !== 'scheduled') {
    await executeDml(
      'UPDATE `lab_assays` SET `reporting_status` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      ['NOT_CLEARED', nowSql, params.assayId, params.labId],
    );
  }

  await repo.audit({
    eventType: 'QC_EVENT_CREATED',
    entityRef: id,
    payload: {
      assayId: params.assayId,
      triggerKind: params.triggerKind,
      eventDate,
      dueAt: dueAtIso,
    },
  });

  return {
    id,
    labId: params.labId,
    assayId: params.assayId,
    instrumentId: params.instrumentId ?? null,
    slotId: params.slotId ?? null,
    eventDate,
    triggerKind: params.triggerKind,
    dueAt: normalizeSecondPrecisionIso(dueAtIso),
    status: 'due',
    attemptsCount: 0,
    clearedAt: null,
    clearedBy: null,
  };
}

export async function ensureTodayQcEvent(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  instrumentId?: string | null;
  eventDate?: string;
}): Promise<QcEventRecord> {
  const dateStr = params.eventDate ?? new Date().toISOString().slice(0, 10);
  const existing = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `qc_events` WHERE `lab_id` = ? AND `assay_id` = ? AND `event_date` = ? ORDER BY `created_at` DESC LIMIT 1',
    [params.labId, params.assayId, dateStr],
  );
  if (existing[0]) {
    return mapQcEventRow(existing[0]);
  }
  return createTriggeredQcEvent({
    labId: params.labId,
    actor: params.actor,
    assayId: params.assayId,
    instrumentId: params.instrumentId ?? null,
    triggerKind: 'scheduled',
    eventDate: dateStr,
  });
}

function buildTagsForRun(params: {
  attemptNo: number;
  status: string;
  triggerKind: string;
  postEscalationRun: boolean;
}): string[] {
  const tags: string[] = [];
  if (
    params.attemptNo >= 2 &&
    (params.status === 'accepted' || params.status === 'warning')
  ) {
    tags.push('Passed after retry');
  }
  if (params.triggerKind === 'post_calibration') {
    tags.push('post-calibration');
  }
  if (params.triggerKind === 'new_lot') {
    tags.push('new-lot');
  }
  if (params.triggerKind === 'post_maintenance') {
    tags.push('post-maintenance');
  }
  if (params.triggerKind === 'return_to_service') {
    tags.push('return-to-service');
  }
  if (params.postEscalationRun) {
    tags.push('post-escalation');
  }
  return tags;
}

/**
 * Returns the Today bench dashboard items answering the 4 plain-language questions:
 * what is due, what is failing, what is at risk, and what needs approval.
 */
export async function listTodayBenchBoard(params: {
  labId: string;
  actor: ScopedActor;
  department?: string;
  instrumentId?: string;
  eventDate?: string;
}): Promise<{
  items: TodayBenchItem[];
  summary: {
    dueToday: number;
    failingCount: number;
    retryingCount: number;
    clearedCount: number;
    overdueCount: number;
    noCalibrationCount: number;
  };
}> {
  const repo = createScopedRepo(params.labId, params.actor);
  const settings = await loadLabSettings(params.labId);
  const dateStr = params.eventDate ?? new Date().toISOString().slice(0, 10);

  const assays = await repo.selectByLab<Record<string, unknown>>(
    'lab_assays',
    '`active` = 1',
    [],
    '`department` ASC, `code` ASC',
  );
  const events = await repo.selectByLab<Record<string, unknown>>(
    'qc_events',
    '`event_date` = ?',
    [dateStr],
    '`due_at` ASC',
  );
  const runs = await repo.selectByLab<Record<string, unknown>>(
    'qc_runs',
    undefined,
    [],
    '`run_timestamp` DESC',
  );

  const latestEventByAssay = new Map<string, QcEventRecord>();
  for (const row of events) {
    const evt = mapQcEventRow(row);
    if (!latestEventByAssay.has(evt.assayId)) {
      latestEventByAssay.set(evt.assayId, evt);
    }
  }

  const latestRunByAssay = new Map<string, Record<string, unknown>>();
  for (const row of runs) {
    const aid = String(row.assay_id);
    if (!latestRunByAssay.has(aid)) {
      latestRunByAssay.set(aid, row);
    }
  }

  const items: TodayBenchItem[] = [];
  let dueToday = 0;
  let failingCount = 0;
  let retryingCount = 0;
  let clearedCount = 0;
  let overdueCount = 0;
  let noCalibrationCount = 0;
  const nowMs = Date.now();

  for (const row of assays) {
    const dept = String(row.department ?? '');
    const instId = row.instrument_id ? String(row.instrument_id) : null;
    if (params.department && dept !== params.department) continue;
    if (params.instrumentId && instId !== params.instrumentId) continue;

    const assayId = String(row.id);
    const lockStatus = String(row.lock_status ?? 'IN_CONTROL');
    const reportingStatus = String(row.reporting_status ?? 'RELEASED');
    const evt = latestEventByAssay.get(assayId) ?? null;
    const latestRun = latestRunByAssay.get(assayId) ?? null;
    const lastVerdict = latestRun ? String(latestRun.verdict) : null;
    const lastAttemptNo = latestRun ? Number(latestRun.attempt_no ?? 1) : 0;
    const maxRetries =
      row.max_retries_override !== null && row.max_retries_override !== undefined
        ? Number(row.max_retries_override)
        : settings.default_max_retries;

    const hasValidCalibration = settings.block_qc_without_calibration
      ? await checkHasValidCalibration(params.labId, assayId)
      : true;
    if (!hasValidCalibration) noCalibrationCount += 1;

    const isCleared =
      lockStatus === 'IN_CONTROL' &&
      (reportingStatus === 'RELEASED' || reportingStatus === 'IN_CONTROL') &&
      (!evt || evt.status === 'cleared');

    const tags = latestRun
      ? buildTagsForRun({
          attemptNo: lastAttemptNo,
          status: lastVerdict === 'ACCEPT' ? 'accepted' : lastVerdict === 'WARNING' ? 'warning' : 'rejected',
          triggerKind: String(latestRun.trigger_kind ?? 'scheduled'),
          postEscalationRun: Boolean(latestRun.post_escalation_run),
        })
      : [];

    let statusChip: TodayBenchItem['statusChip'] = 'due';
    if (lockStatus === 'OUT_OF_CONTROL' || reportingStatus === 'HOLD_QC_FAILURE' || evt?.status === 'escalated') {
      statusChip = 'not_cleared';
      failingCount += 1;
    } else if (evt?.status === 'retrying') {
      statusChip = 'retrying';
      retryingCount += 1;
    } else if (reportingStatus === 'NOT_CLEARED' || (evt && evt.status === 'due')) {
      const dueMs = evt ? Date.parse(evt.dueAt) : nowMs;
      if (evt && nowMs > dueMs + 3_600_000) {
        statusChip = 'overdue';
        overdueCount += 1;
      } else {
        statusChip = 'due';
        dueToday += 1;
      }
    } else if (isCleared && lastAttemptNo >= 2) {
      statusChip = 'passed_after_retry';
      clearedCount += 1;
    } else if (isCleared && lastVerdict === 'WARNING') {
      statusChip = 'warning';
      clearedCount += 1;
    } else if (isCleared) {
      statusChip = 'cleared';
      clearedCount += 1;
    } else {
      statusChip = 'due';
      dueToday += 1;
    }

    items.push({
      assayId,
      code: String(row.code),
      name: String(row.name),
      department: dept,
      instrumentId: instId,
      analyzerId: String(row.analyzer_id ?? ''),
      lockStatus,
      reportingStatus,
      clearedForTesting: isCleared && statusChip !== 'not_cleared',
      qcEvent: evt,
      lastRunAt: latestRun
        ? fromNullableMySqlDateTime(latestRun.run_timestamp as string | null)
        : null,
      lastVerdict,
      lastAttemptNo,
      maxRetries,
      statusChip,
      tags,
      hasValidCalibration,
    });
  }

  return {
    items,
    summary: {
      dueToday,
      failingCount,
      retryingCount,
      clearedCount,
      overdueCount,
      noCalibrationCount,
    },
  };
}

/**
 * Core M4 Daily QC submission with idempotency, lot eligibility, calibration gate,
 * back-dating guard, >5 SD outlier confirmation, and the unified Retry-to-Lock
 * state machine (`BLOCKED_REPEAT`, `max_retries`, `HOLD_QC_FAILURE`, `"Passed after retry"`).
 */
export async function submitDailyQcRun(
  input: SubmitDailyQcInput,
): Promise<SubmitDailyQcResult> {
  const repo = createScopedRepo(input.labId, input.actor);
  const isRetryAttempt = Boolean(input.correctiveActionCode || input.postEscalationRun);
  await repo.requireCapability(isRetryAttempt ? 'qc.retry' : 'qc.perform');

  assertNoPhi(
    {
      comment: input.comment ?? '',
      correctiveNote: input.correctiveNote ?? '',
    },
    'submitDailyQcRun',
  );

  // 1. Idempotency check via client_request_id
  const reqId = input.clientRequestId?.trim() || null;
  if (reqId) {
    const existing = await queryRows<Record<string, unknown>>(
      'SELECT * FROM `qc_runs` WHERE `lab_id` = ? AND `client_request_id` = ? LIMIT 1',
      [input.labId, reqId],
    );
    if (existing[0]) {
      const prev = existing[0];
      const verdict = String(prev.verdict);
      const status =
        verdict === 'ACCEPT'
          ? 'accepted'
          : verdict === 'WARNING'
            ? 'warning'
            : verdict === 'BLOCKED_REPEAT'
              ? 'blocked_repeat'
              : 'rejected';
      return {
        ok: status === 'accepted' || status === 'warning',
        deduplicated: true,
        status,
        errorCode: status === 'blocked_repeat' ? REPEAT_QC_BLOCKED_CODE : null,
        message: 'Duplicate request ignored; returned previously saved QC run.',
        runId: String(prev.id),
        qcEventId: prev.qc_event_id ? String(prev.qc_event_id) : null,
        attemptNo: Number(prev.attempt_no ?? 1),
        retriesUsed: Math.max(0, Number(prev.attempt_no ?? 1) - 1),
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: status === 'rejected' || status === 'blocked_repeat' ? 'OUT_OF_CONTROL' : 'IN_CONTROL',
        nextReportingStatus: status === 'rejected' || status === 'blocked_repeat' ? 'HOLD_QC_FAILURE' : 'RELEASED',
        tags: buildTagsForRun({
          attemptNo: Number(prev.attempt_no ?? 1),
          status,
          triggerKind: String(prev.trigger_kind ?? 'scheduled'),
          postEscalationRun: Boolean(prev.post_escalation_run),
        }),
        firedRules: prev.warnings_json || prev.rejections_json
          ? ([
              ...(prev.rejections_json ? JSON.parse(String(prev.rejections_json)) : []),
              ...(prev.warnings_json ? JSON.parse(String(prev.warnings_json)) : []),
            ] as FiredRuleItem[])
          : [],
        evaluatedValues: [],
        lotWarnings: [],
        duplicateSlotWarning: false,
        maxAbsZ: Math.max(Math.abs(Number(prev.l1_z ?? 0)), Math.abs(Number(prev.l2_z ?? 0))),
      };
    }
  }

  // 2. Load lab settings & assay
  const settings = await loadLabSettings(input.labId);
  const assayRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `lab_assays` WHERE `id` = ? AND `lab_id` = ? LIMIT 1',
    [input.assayId, input.labId],
  );
  const assay = assayRows[0];
  if (!assay) {
    throw new Error(`Assay '${input.assayId}' was not found in lab '${input.labId}'.`);
  }

  // 3. Back-dating guard (> backdate_gate_hours requires Senior Scientist+)
  const now = new Date();
  const runDate = input.runTimestampIso ? new Date(input.runTimestampIso) : now;
  const runTimestampIso = normalizeSecondPrecisionIso(runDate);
  const ageHours = (now.getTime() - runDate.getTime()) / 3_600_000;
  if (ageHours > settings.backdate_gate_hours) {
    if (ROLE_RANK[input.actor.role] < ROLE_RANK.senior_scientist) {
      await repo.audit({
        eventType: 'ACCESS_DENIED_BACKDATE',
        entityRef: input.assayId,
        payload: {
          ageHours: Math.round(ageHours * 10) / 10,
          limitHours: settings.backdate_gate_hours,
          role: input.actor.role,
        },
      });
      throw new UnauthorizedActionError(
        `Back-dating QC runs older than ${settings.backdate_gate_hours} hours requires Senior Scientist or higher.`,
      );
    }
  }

  // 4. Calibration gate
  if (settings.block_qc_without_calibration) {
    const hasCal = await checkHasValidCalibration(
      input.labId,
      input.assayId,
      input.calibrationId,
    );
    if (!hasCal) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        errorCode: 'NO_VALID_CALIBRATION',
        message: 'No valid calibration exists for this assay. Record and approve a calibration first.',
        runId: null,
        qcEventId: input.qcEventId ?? null,
        attemptNo: 0,
        retriesUsed: 0,
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
        nextReportingStatus: 'NOT_CLEARED',
        tags: [],
        firedRules: [],
        evaluatedValues: [],
        lotWarnings: [],
        duplicateSlotWarning: false,
        maxAbsZ: 0,
      };
    }
  }

  // 5. Inventory lot eligibility checks
  const lotWarnings: string[] = [];
  for (const invLotId of [input.reagentInventoryLotId, input.controlInventoryLotId]) {
    if (!invLotId) continue;
    const lotRows = await queryRows<Record<string, unknown>>(
      'SELECT * FROM `inventory_lots` WHERE `id` = ? AND `lab_id` = ? LIMIT 1',
      [invLotId, input.labId],
    );
    const lot = lotRows[0];
    if (!lot) continue;
    const remainingUnits = await getLotRemainingUnits(input.labId, invLotId);
    const elig = checkLotQcEligibility({
      lotType: String(lot.lot_type) as LotCategory,
      lotNumber: String(lot.lot_number),
      status: String(lot.status) as LotStatus,
      expiryDate: String(lot.expiry_date).slice(0, 10),
      openedAt: fromNullableMySqlDateTime(lot.opened_at as string | null),
      openStabilityDays: lot.open_stability_days ? Number(lot.open_stability_days) : null,
      openExpiry: lot.open_expiry ? String(lot.open_expiry).slice(0, 10) : null,
      remainingUnits,
    });
    if (!elig.eligible) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        errorCode: 'LOT_INELIGIBLE',
        message: elig.blockReason ?? 'Selected lot is not eligible for QC.',
        runId: null,
        qcEventId: input.qcEventId ?? null,
        attemptNo: 0,
        retriesUsed: 0,
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
        nextReportingStatus: String(assay.reporting_status ?? 'NOT_CLEARED'),
        tags: [],
        firedRules: [],
        evaluatedValues: [],
        lotWarnings,
        duplicateSlotWarning: false,
        maxAbsZ: 0,
      };
    }
    lotWarnings.push(...elig.warnings);
  }

  // 6. Validate required levels & resolve active Mean/SD targets
  const requiredCount = Number(assay.control_levels ?? 2);
  const requiredLevels: Array<1 | 2 | 3> = requiredCount >= 3 ? [1, 2, 3] : [1, 2];
  const presentLevels = new Set(input.observations.map((o) => o.levelNo));
  for (const lvl of requiredLevels) {
    if (!presentLevels.has(lvl)) {
      return {
        ok: false,
        deduplicated: false,
        status: 'incomplete',
        errorCode: 'INCOMPLETE_LEVELS',
        message: `Level ${lvl} is missing. Enter all ${requiredLevels.length} required control levels before submitting.`,
        runId: null,
        qcEventId: input.qcEventId ?? null,
        attemptNo: 0,
        retriesUsed: 0,
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
        nextReportingStatus: String(assay.reporting_status ?? 'NOT_CLEARED'),
        tags: [],
        firedRules: [],
        evaluatedValues: [],
        lotWarnings,
        duplicateSlotWarning: false,
        maxAbsZ: 0,
      };
    }
  }

  const limitRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `qc_control_limit_versions` WHERE `lab_id` = ? AND `assay_id` = ? ORDER BY `effective_from` DESC',
    [input.labId, input.assayId],
  );

  const targetsByLevel: Partial<Record<1 | 2 | 3, { mean: number; sd: number }>> = {};
  const evaluatedValues: SubmitDailyQcResult['evaluatedValues'] = [];
  let maxAbsZ = 0;

  for (const obs of input.observations.slice().sort((a, b) => a.levelNo - b.levelNo)) {
    const matched = input.observations.length > 0
      ? limitRows.find((lv) =>
          obs.limitVersionId
            ? String(lv.id) === obs.limitVersionId
            : String(lv.control_lot_id) === obs.controlLotId && Number(lv.level_no) === obs.levelNo,
        )
      : undefined;

    if (!matched) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        errorCode: 'MISSING_TARGET',
        message: `No active Mean/SD target found for Level ${obs.levelNo} (control lot '${obs.controlLotId}').`,
        runId: null,
        qcEventId: input.qcEventId ?? null,
        attemptNo: 0,
        retriesUsed: 0,
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
        nextReportingStatus: 'NOT_CLEARED',
        tags: [],
        firedRules: [],
        evaluatedValues: [],
        lotWarnings,
        duplicateSlotWarning: false,
        maxAbsZ: 0,
      };
    }

    const mean = Number(matched.target_mean);
    const sd = Number(matched.target_sd);
    if (!Number.isFinite(mean) || !Number.isFinite(sd) || sd <= 0) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        errorCode: 'INVALID_SD',
        message: `Target SD for Level ${obs.levelNo} must be greater than zero.`,
        runId: null,
        qcEventId: input.qcEventId ?? null,
        attemptNo: 0,
        retriesUsed: 0,
        retriesRemaining: 0,
        escalationRequired: false,
        nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
        nextReportingStatus: 'NOT_CLEARED',
        tags: [],
        firedRules: [],
        evaluatedValues: [],
        lotWarnings,
        duplicateSlotWarning: false,
        maxAbsZ: 0,
      };
    }

    const zScore = calculateZScore(obs.value, mean, sd);
    maxAbsZ = Math.max(maxAbsZ, Math.abs(zScore));
    targetsByLevel[obs.levelNo] = { mean, sd };
    evaluatedValues.push({
      levelNo: obs.levelNo,
      value: obs.value,
      zScore,
      targetMean: mean,
      targetSd: sd,
      controlLotId: obs.controlLotId,
      targetId: String(matched.id),
    });
  }

  // 7. Extreme >5 SD outlier confirmation guard
  if (maxAbsZ > 5.0 && !input.outlierConfirmed) {
    return {
      ok: false,
      deduplicated: false,
      status: 'needs_outlier_confirmation',
      errorCode: 'OUTLIER_CONFIRMATION_REQUIRED',
      message: `Entered value is ${maxAbsZ.toFixed(2)} SD from target (> 5 SD). Confirm it is not a typing mistake before saving.`,
      runId: null,
      qcEventId: input.qcEventId ?? null,
      attemptNo: 0,
      retriesUsed: 0,
      retriesRemaining: 0,
      escalationRequired: false,
      nextLockStatus: String(assay.lock_status ?? 'IN_CONTROL'),
      nextReportingStatus: String(assay.reporting_status ?? 'NOT_CLEARED'),
      tags: [],
      firedRules: [],
      evaluatedValues,
      lotWarnings,
      duplicateSlotWarning: false,
      maxAbsZ,
    };
  }

  // 8. Load/create QC event and compute retry state
  const event = input.qcEventId
    ? (
        await queryRows<Record<string, unknown>>(
          'SELECT * FROM `qc_events` WHERE `id` = ? AND `lab_id` = ? LIMIT 1',
          [input.qcEventId, input.labId],
        )
      ).map(mapQcEventRow)[0] ??
      (await ensureTodayQcEvent({
        labId: input.labId,
        actor: input.actor,
        assayId: input.assayId,
        instrumentId: assay.instrument_id ? String(assay.instrument_id) : null,
        eventDate: runTimestampIso.slice(0, 10),
      }))
    : await ensureTodayQcEvent({
        labId: input.labId,
        actor: input.actor,
        assayId: input.assayId,
        instrumentId: assay.instrument_id ? String(assay.instrument_id) : null,
        eventDate: runTimestampIso.slice(0, 10),
      });

  const existingEventRuns = await queryRows<Record<string, unknown>>(
    "SELECT `id`, `attempt_no`, `verdict` FROM `qc_runs` WHERE `lab_id` = ? AND `qc_event_id` = ? AND `verdict` != 'BLOCKED_REPEAT' ORDER BY `attempt_no` DESC, `run_seq` DESC",
    [input.labId, event.id],
  );
  const latestEventRun = existingEventRuns[0] ?? null;
  const currentLockStatus = String(assay.lock_status ?? 'IN_CONTROL');
  const isLockedOrFailed =
    currentLockStatus === 'OUT_OF_CONTROL' ||
    event.status === 'retrying' ||
    event.status === 'escalated';

  const hasValidCorrective = isValidUnifiedCorrectiveAction(
    input.correctiveActionCode,
    input.correctiveNote,
  );

  const duplicateSlotWarning =
    existingEventRuns.length > 0 && !isLockedOrFailed && !input.postEscalationRun;

  const maxRetries =
    assay.max_retries_override !== null && assay.max_retries_override !== undefined
      ? Number(assay.max_retries_override)
      : settings.default_max_retries;

  const nextAttemptNo = latestEventRun
    ? Number(latestEventRun.attempt_no ?? existingEventRuns.length) + 1
    : 1;
  const retriesUsedIfSaved = Math.max(0, nextAttemptNo - 1);

  // Determine next run_seq
  const seqRows = await queryRows<{ max_seq: number | string | null }>(
    'SELECT COALESCE(MAX(`run_seq`), 0) AS max_seq FROM `qc_runs` WHERE `lab_id` = ? AND `assay_id` = ?',
    [input.labId, input.assayId],
  );
  const nextRunSeq = Number(seqRows[0]?.max_seq ?? 0) + 1;
  const runId = randomUUID();
  const nowSql = toMySqlDateTime(now);
  const runSql = toMySqlDateTime(runDate);
  const l1 = evaluatedValues.find((v) => v.levelNo === 1) ?? evaluatedValues[0]!;
  const l2 = evaluatedValues.find((v) => v.levelNo === 2) ?? evaluatedValues[0]!;
  const l3 = evaluatedValues.find((v) => v.levelNo === 3) ?? null;
  const triggerKind = input.triggerKind ?? event.triggerKind ?? 'scheduled';

  // Anti-"Repeat-Until-It-Passes" Hard Lock
  if (isLockedOrFailed && !hasValidCorrective && !input.postEscalationRun) {
    await repo.insertByLab(
      'qc_runs',
      [
        'id', 'lab_id', 'assay_id', 'reagent_lot_id', 'control_lot_l1_id', 'control_lot_l2_id',
        'limit_version_l1_id', 'limit_version_l2_id', 'policy_version', 'run_seq', 'run_timestamp',
        'operator_account_id', 'l1_value', 'l1_z', 'l2_value', 'l2_z', 'l3_value', 'l3_z',
        'verdict', 'warnings_json', 'rejections_json', 'error_class', 'corrective_action_code',
        'corrective_note', 'linked_capa_key', 'qc_event_id', 'session_id', 'attempt_no',
        'parent_run_id', 'calibration_id', 'client_request_id', 'trigger_kind',
        'post_escalation_run', 'comment',
      ],
      [
        runId, input.labId, input.assayId, input.reagentLotId, l1.controlLotId, l2.controlLotId,
        l1.targetId, l2.targetId, String(assay.policy_version ?? 'v1'), nextRunSeq, runSql,
        input.actor.accountId, l1.value, l1.zScore, l2.value, l2.zScore,
        l3 ? l3.value : null, l3 ? l3.zScore : null,
        'BLOCKED_REPEAT', JSON.stringify([]), JSON.stringify([]), null, null,
        null, null, event.id, null, nextAttemptNo,
        latestEventRun ? String(latestEventRun.id) : null, input.calibrationId ?? null,
        reqId, triggerKind, 0, input.comment ?? null,
      ],
    );

    await repo.audit({
      eventType: 'QC_RUN_BLOCKED_REPEAT',
      entityRef: runId,
      payload: {
        assayId: input.assayId,
        qcEventId: event.id,
        attemptNo: nextAttemptNo,
        errorCode: REPEAT_QC_BLOCKED_CODE,
      },
    });

    const retriesUsedSoFar = Math.max(0, (latestEventRun ? Number(latestEventRun.attempt_no ?? 1) : 1) - 1);
    return {
      ok: false,
      deduplicated: false,
      status: 'blocked_repeat',
      errorCode: REPEAT_QC_BLOCKED_CODE,
      message:
        'REPEAT_QC_BLOCKED: Choose what you did before re-running (for example, remixed vial, new vial, recalibrated, or maintenance).',
      runId,
      qcEventId: event.id,
      attemptNo: nextAttemptNo,
      retriesUsed: retriesUsedSoFar,
      retriesRemaining: Math.max(0, maxRetries - retriesUsedSoFar),
      escalationRequired: false,
      nextLockStatus: 'OUT_OF_CONTROL',
      nextReportingStatus: String(assay.reporting_status ?? 'NOT_CLEARED'),
      tags: [],
      firedRules: [],
      evaluatedValues,
      lotWarnings,
      duplicateSlotWarning,
      maxAbsZ,
    };
  }

  // 9. Load non-voided history for pure `evaluateRun`
  const histRows = await queryRows<Record<string, unknown>>(
    'SELECT `level_no`, `measured_value`, `z_score`, `control_lot_id`, `voided_at`, `created_at` FROM `qc_values` WHERE `lab_id` = ? AND `assay_id` = ? AND `voided_at` IS NULL AND `exclude_from_stats` = 0 ORDER BY `created_at` ASC LIMIT 200',
    [input.labId, input.assayId],
  );
  const historyPoints: RunPoint[] = histRows.map((h) => ({
    level: Number(h.level_no) as 1 | 2 | 3,
    value: Number(h.measured_value),
    z: Number(h.z_score),
    at: fromNullableMySqlDateTime(h.created_at as string | null) ?? String(h.created_at),
    controlLotId: String(h.control_lot_id),
    voided: Boolean(h.voided_at),
  }));

  const currentPoints: RunPoint[] = evaluatedValues.map((v) => ({
    level: v.levelNo,
    value: v.value,
    z: v.zScore,
    at: runTimestampIso,
    controlLotId: v.controlLotId,
  }));

  const enabledRules = normalizeRules(
    assay.active_rules_json ? String(assay.active_rules_json) : null,
    String(assay.rule_mode ?? 'CLASSIC_MULTIRULE'),
  );
  const evalOut = evaluateRun(currentPoints, historyPoints, enabledRules, {
    requiredLevels,
    targetsByLevel,
  });

  const isReject = evalOut.status === 'rejected';
  const isWarn = evalOut.status === 'warning';
  const verdict = isReject ? 'REJECT' : isWarn ? 'WARNING' : 'ACCEPT';

  let nextLockStatus = 'IN_CONTROL';
  let nextReportingStatus = 'RELEASED';
  let nextEventStatus: QcEventStatus = 'cleared';
  let escalationRequired = false;
  let retriesRemaining = Math.max(0, maxRetries - retriesUsedIfSaved);

  if (isReject) {
    nextLockStatus = 'OUT_OF_CONTROL';
    if (input.postEscalationRun) {
      nextReportingStatus = 'HOLD_QC_FAILURE';
      nextEventStatus = 'escalated';
      escalationRequired = true;
      retriesRemaining = 0;
    } else if (retriesUsedIfSaved >= maxRetries) {
      nextReportingStatus = 'HOLD_QC_FAILURE';
      nextEventStatus = 'escalated';
      escalationRequired = true;
      retriesRemaining = 0;
    } else {
      nextReportingStatus = 'NOT_CLEARED';
      nextEventStatus = 'retrying';
      retriesRemaining = maxRetries - retriesUsedIfSaved;
    }
  }

  // Persist qc_runs row
  await repo.insertByLab(
    'qc_runs',
    [
      'id', 'lab_id', 'assay_id', 'reagent_lot_id', 'control_lot_l1_id', 'control_lot_l2_id',
      'limit_version_l1_id', 'limit_version_l2_id', 'policy_version', 'run_seq', 'run_timestamp',
      'operator_account_id', 'l1_value', 'l1_z', 'l2_value', 'l2_z', 'l3_value', 'l3_z',
      'verdict', 'warnings_json', 'rejections_json', 'error_class', 'corrective_action_code',
      'corrective_note', 'linked_capa_key', 'qc_event_id', 'session_id', 'attempt_no',
      'parent_run_id', 'calibration_id', 'client_request_id', 'trigger_kind',
      'post_escalation_run', 'comment',
    ],
    [
      runId, input.labId, input.assayId, input.reagentLotId, l1.controlLotId, l2.controlLotId,
      l1.targetId, l2.targetId, String(assay.policy_version ?? 'v1'), nextRunSeq, runSql,
      input.actor.accountId, l1.value, l1.zScore, l2.value, l2.zScore,
      l3 ? l3.value : null, l3 ? l3.zScore : null,
      verdict,
      JSON.stringify(evalOut.fired.filter((f) => f.severity === 'warning')),
      JSON.stringify(evalOut.fired.filter((f) => f.severity === 'reject')),
      isReject ? 'RULE_VIOLATION' : null,
      input.correctiveActionCode ?? null,
      input.correctiveNote ?? null,
      null,
      event.id,
      null,
      nextAttemptNo,
      latestEventRun ? String(latestEventRun.id) : null,
      input.calibrationId ?? null,
      reqId,
      triggerKind,
      input.postEscalationRun ? 1 : 0,
      input.comment ?? null,
    ],
  );

  // Persist normalized qc_values rows (never mutate historical rows)
  for (const val of evaluatedValues) {
    await repo.insertByLab(
      'qc_values',
      [
        'id', 'lab_id', 'run_id', 'assay_id', 'level_no', 'control_lot_id',
        'target_id', 'measured_value', 'z_score', 'exclude_from_stats',
        'exclude_reason', 'void_reason', 'voided_by', 'voided_at', 'created_at',
      ],
      [
        randomUUID(), input.labId, runId, input.assayId, val.levelNo, val.controlLotId,
        val.targetId, val.value, val.zScore, 0, null, null, null, null, runSql,
      ],
    );
  }

  // Update event status & attempts
  if (nextEventStatus === 'cleared') {
    await executeDml(
      'UPDATE `qc_events` SET `status` = ?, `attempts_count` = ?, `cleared_at` = ?, `cleared_by` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      [nextEventStatus, nextAttemptNo, nowSql, input.actor.accountId, nowSql, event.id, input.labId],
    );
  } else {
    await executeDml(
      'UPDATE `qc_events` SET `status` = ?, `attempts_count` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      [nextEventStatus, nextAttemptNo, nowSql, event.id, input.labId],
    );
  }

  // Update assay lock & reporting status
  await executeDml(
    'UPDATE `lab_assays` SET `lock_status` = ?, `reporting_status` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
    [nextLockStatus, nextReportingStatus, nowSql, input.assayId, input.labId],
  );

  // Optional idempotent stock ledger debit
  if (input.reagentInventoryLotId) {
    await appendStockLedgerIdempotent({
      labId: input.labId,
      lotId: input.reagentInventoryLotId,
      kind: 'qc',
      deltaUnits: -evaluatedValues.length,
      refType: 'qc_run',
      refId: runId,
      actorAccountId: input.actor.accountId,
      note: `Daily QC run ${runId}`,
    });
  }
  if (input.controlInventoryLotId) {
    await appendStockLedgerIdempotent({
      labId: input.labId,
      lotId: input.controlInventoryLotId,
      kind: 'qc',
      deltaUnits: -evaluatedValues.length,
      refType: 'qc_run',
      refId: runId,
      actorAccountId: input.actor.accountId,
      note: `Daily QC control run ${runId}`,
    });
  }

  const tags = buildTagsForRun({
    attemptNo: nextAttemptNo,
    status: evalOut.status,
    triggerKind,
    postEscalationRun: Boolean(input.postEscalationRun),
  });

  await repo.audit({
    eventType: escalationRequired ? 'QC_RUN_ESCALATED_LOCKED' : `QC_RUN_${verdict}`,
    entityRef: runId,
    payload: {
      assayId: input.assayId,
      qcEventId: event.id,
      attemptNo: nextAttemptNo,
      verdict,
      firedRules: evalOut.fired.map((f) => f.rule),
      correctiveActionCode: input.correctiveActionCode ?? null,
      escalationRequired,
      tags,
    },
  });

  const message =
    evalOut.status === 'rejected'
      ? escalationRequired
        ? `Not cleared — retries exhausted (${retriesUsedIfSaved}/${maxRetries}). Assay locked (HOLD_QC_FAILURE) and escalation required.`
        : `Not cleared — ${evalOut.fired.map((f) => `${f.rule}: ${f.plainMessage}`).join(' ')} (${retriesRemaining} retry attempt(s) left).`
      : evalOut.status === 'warning'
        ? `Accepted with warning — ${evalOut.fired.map((f) => `${f.rule}: ${f.plainMessage}`).join(' ')}`
        : nextAttemptNo >= 2
          ? 'Cleared for patient testing (Passed after retry).'
          : 'Cleared for patient testing.';

  return {
    ok: !isReject,
    deduplicated: false,
    status: evalOut.status === 'rejected' ? 'rejected' : isWarn ? 'warning' : 'accepted',
    errorCode: isReject ? 'QC_RULE_REJECTED' : null,
    message,
    runId,
    qcEventId: event.id,
    attemptNo: nextAttemptNo,
    retriesUsed: retriesUsedIfSaved,
    retriesRemaining,
    escalationRequired,
    nextLockStatus,
    nextReportingStatus,
    tags,
    firedRules: evalOut.fired,
    evaluatedValues,
    lotWarnings,
    duplicateSlotWarning,
    maxAbsZ,
  };
}

/**
 * Voids a single `qc_values` point without deleting it or rewriting historical
 * verdicts of other runs. Enforces `qc.void`, non-empty reason, and strict
 * self-void prohibition on a user's own failed attempt.
 */
export async function voidQcValue(params: {
  labId: string;
  actor: ScopedActor;
  qcValueId: string;
  voidReason: string;
}): Promise<{ id: string; runId: string; voidedAt: string }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.void');

  const reason = params.voidReason.trim();
  if (reason.length < 3) {
    throw new Error('A clear void reason (at least 3 characters) is required.');
  }
  assertNoPhi({ voidReason: reason }, 'voidQcValue');

  const valRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `qc_values` WHERE `id` = ? AND `lab_id` = ? LIMIT 1',
    [params.qcValueId, params.labId],
  );
  const valRow = valRows[0];
  if (!valRow) {
    throw new Error(`QC value '${params.qcValueId}' not found in lab '${params.labId}'.`);
  }

  const runId = String(valRow.run_id);
  const runRows = await queryRows<Record<string, unknown>>(
    'SELECT `id`, `operator_account_id`, `verdict`, `assay_id` FROM `qc_runs` WHERE `id` = ? AND `lab_id` = ? LIMIT 1',
    [runId, params.labId],
  );
  const runRow = runRows[0];
  if (!runRow) {
    throw new Error(`Parent QC run '${runId}' not found.`);
  }

  // Self-void ban on own failed attempt
  const verdict = String(runRow.verdict ?? '');
  if (
    String(runRow.operator_account_id) === params.actor.accountId &&
    (verdict === 'REJECT' || verdict === 'BLOCKED_REPEAT')
  ) {
    await repo.audit({
      eventType: 'ACCESS_DENIED_SELF_VOID',
      entityRef: params.qcValueId,
      payload: {
        runId,
        verdict,
        actorAccountId: params.actor.accountId,
      },
    });
    throw new UnauthorizedActionError(
      'ACCESS_DENIED_SELF_VOID: You cannot void your own failed QC attempt.',
    );
  }

  const nowSql = toMySqlDateTime(new Date());
  const nowIso = normalizeSecondPrecisionIso(new Date());
  await executeDml(
    'UPDATE `qc_values` SET `void_reason` = ?, `voided_by` = ?, `voided_at` = ?, `exclude_from_stats` = 1, `exclude_reason` = ? WHERE `id` = ? AND `lab_id` = ?',
    [reason, params.actor.accountId, nowSql, reason, params.qcValueId, params.labId],
  );

  await repo.audit({
    eventType: 'QC_VALUE_VOIDED',
    entityRef: params.qcValueId,
    payload: {
      runId,
      assayId: String(runRow.assay_id),
      levelNo: Number(valRow.level_no),
      reason,
      voidedBy: params.actor.accountId,
    },
  });

  return { id: params.qcValueId, runId, voidedAt: nowIso };
}

/**
 * Returns full run + point history for the upgraded Levey-Jennings chart,
 * including voided flags, retry links, reagent/control/calibration event markers.
 */
export async function listQcHistoryForChart(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  limit?: number;
}): Promise<{
  runs: QcChartPointRow[];
  events: Array<{
    at: string;
    kind: 'reagent_lot' | 'control_lot' | 'calibration' | 'maintenance';
    label: string;
  }>;
}> {
  const repo = createScopedRepo(params.labId, params.actor);
  const maxRows = Math.min(1500, Math.max(10, params.limit ?? 1000));

  const runRows = await queryRows<Record<string, unknown>>(
    `SELECT * FROM \`qc_runs\` WHERE \`lab_id\` = ? AND \`assay_id\` = ? ORDER BY \`run_timestamp\` ASC, \`run_seq\` ASC LIMIT ${maxRows}`,
    [params.labId, params.assayId],
  );
  const valueRows = await repo.selectByLab<Record<string, unknown>>(
    'qc_values',
    '`assay_id` = ?',
    [params.assayId],
    '`created_at` ASC, `level_no` ASC',
  );

  const valuesByRun = new Map<string, QcChartPointRow['values']>();
  for (const v of valueRows) {
    const rid = String(v.run_id);
    const list = valuesByRun.get(rid) ?? [];
    list.push({
      id: String(v.id),
      levelNo: Number(v.level_no) as 1 | 2 | 3,
      controlLotId: String(v.control_lot_id),
      targetId: String(v.target_id),
      measuredValue: Number(v.measured_value),
      zScore: Number(v.z_score),
      excludeFromStats: Boolean(v.exclude_from_stats),
      voided: Boolean(v.voided_at),
      voidReason: v.void_reason ? String(v.void_reason) : null,
      voidedBy: v.voided_by ? String(v.voided_by) : null,
      voidedAt: fromNullableMySqlDateTime(v.voided_at as string | null),
    });
    valuesByRun.set(rid, list);
  }

  const runs: QcChartPointRow[] = [];
  const events: Array<{
    at: string;
    kind: 'reagent_lot' | 'control_lot' | 'calibration' | 'maintenance';
    label: string;
  }> = [];

  let prevReagent: string | null = null;
  let prevCtrl: string | null = null;
  let prevCal: string | null = null;

  for (const r of runRows) {
    const runId = String(r.id);
    const at = fromNullableMySqlDateTime(r.run_timestamp as string | null) ?? String(r.run_timestamp);
    const reagentLotId = String(r.reagent_lot_id);
    const ctrlLotId = String(r.control_lot_l1_id);
    const calId = r.calibration_id ? String(r.calibration_id) : null;
    const verdict = String(r.verdict);
    const attemptNo = Number(r.attempt_no ?? 1);
    const triggerKind = String(r.trigger_kind ?? 'scheduled');
    const postEscalationRun = Boolean(r.post_escalation_run);

    if (prevReagent && prevReagent !== reagentLotId) {
      events.push({ at, kind: 'reagent_lot', label: `Lot ${reagentLotId.slice(0, 8)}` });
    }
    if (prevCtrl && prevCtrl !== ctrlLotId) {
      events.push({ at, kind: 'control_lot', label: `Ctrl ${ctrlLotId.slice(0, 8)}` });
    }
    if (calId && calId !== prevCal) {
      events.push({ at, kind: 'calibration', label: `Cal ${calId.slice(0, 8)}` });
    }
    if (triggerKind === 'post_maintenance') {
      events.push({ at, kind: 'maintenance', label: 'Maint' });
    }
    prevReagent = reagentLotId;
    prevCtrl = ctrlLotId;
    if (calId) prevCal = calId;

    const warns = r.warnings_json ? (JSON.parse(String(r.warnings_json)) as FiredRuleItem[]) : [];
    const rejs = r.rejections_json ? (JSON.parse(String(r.rejections_json)) as FiredRuleItem[]) : [];
    const statusStr = verdict === 'ACCEPT' ? 'accepted' : verdict === 'WARNING' ? 'warning' : 'rejected';

    runs.push({
      runId,
      qcEventId: r.qc_event_id ? String(r.qc_event_id) : null,
      runSeq: Number(r.run_seq),
      runTimestamp: at,
      operatorAccountId: String(r.operator_account_id),
      attemptNo,
      parentRunId: r.parent_run_id ? String(r.parent_run_id) : null,
      triggerKind,
      reagentLotId,
      calibrationId: calId,
      verdict,
      correctiveActionCode: r.corrective_action_code ? String(r.corrective_action_code) : null,
      correctiveNote: r.corrective_note ? String(r.corrective_note) : null,
      comment: r.comment ? String(r.comment) : null,
      firedRules: [...rejs, ...warns],
      tags: buildTagsForRun({
        attemptNo,
        status: statusStr,
        triggerKind,
        postEscalationRun,
      }),
      values: valuesByRun.get(runId) ?? [
        {
          id: `${runId}-l1`,
          levelNo: 1,
          controlLotId: ctrlLotId,
          targetId: String(r.limit_version_l1_id),
          measuredValue: Number(r.l1_value),
          zScore: Number(r.l1_z),
          excludeFromStats: false,
          voided: false,
          voidReason: null,
          voidedBy: null,
          voidedAt: null,
        },
        {
          id: `${runId}-l2`,
          levelNo: 2,
          controlLotId: String(r.control_lot_l2_id),
          targetId: String(r.limit_version_l2_id),
          measuredValue: Number(r.l2_value),
          zScore: Number(r.l2_z),
          excludeFromStats: false,
          voided: false,
          voidReason: null,
          voidedBy: null,
          voidedAt: null,
        },
      ],
    });
  }

  return { runs, events };
}
