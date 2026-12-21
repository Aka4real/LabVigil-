import { randomUUID } from 'node:crypto';
import { InvestigationResult } from '../engine/investigator';
import { assertNoPhi } from '../engine/phiGuard';
import { checkSelfClosureWarning, ROLE_RANK } from '../engine/rbac';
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
import { runFailureInvestigationForAssay } from './calibrationService';
import { SubmitDailyQcInput, submitDailyQcRun } from './dailyQcService';
import { DEFAULT_LAB_SETTINGS, LabSettings } from './onboardingService';

export type TicketType =
  | 'qc_failure'
  | 'calibration_failure'
  | 'stock_request'
  | 'instrument_issue'
  | 'other';

export type TicketSeverity = 'low' | 'medium' | 'high' | 'critical';

export type TicketStatus =
  | 'open'
  | 'acknowledged'
  | 'investigating'
  | 'resolved'
  | 'closed'
  | 'reopened';

export type ConfirmedRootCauseCategory =
  | 'reagent'
  | 'control_material'
  | 'calibration'
  | 'instrument'
  | 'technique'
  | 'environment'
  | 'other';

export interface PatientImpactReview {
  needsReview: 'yes' | 'no';
  notes: string;
  countReviewed: number;
  countRepeated: number;
}

export const TROUBLESHOOTING_CHECKLIST = [
  {
    code: 'A',
    category: 'Reagent-related',
    items: ['Expired', 'Incorrect storage', 'Contamination', 'Deterioration', 'Incorrect preparation', 'Reagent lot change', 'Insufficient volume'],
  },
  {
    code: 'B',
    category: 'QC material-related',
    items: ['Expired', 'Incorrect reconstitution', 'Improper storage', 'Stability exceeded', 'Incorrect handling', 'New QC lot introduced', 'Material deterioration'],
  },
  {
    code: 'C',
    category: 'Calibration-related',
    items: ['Calibration failure', 'Incorrect calibrator', 'Calibrator lot problem', 'Calibration overdue', 'Calibration performed incorrectly'],
  },
  {
    code: 'D',
    category: 'Equipment-related',
    items: ['Malfunction', 'Temperature instability', 'Probe obstruction', 'Pipetting problem', 'Maintenance issue', 'Instrument error'],
  },
  {
    code: 'E',
    category: 'Human / procedural',
    items: ['Incorrect preparation', 'Wrong material selected', 'Data-entry error', 'SOP not followed', 'Operator error'],
  },
  {
    code: 'F',
    category: 'Unknown / other',
    items: ['Undetermined after investigation', 'Other documented factor'],
  },
] as const;

export interface TicketRecord {
  id: string;
  labId: string;
  number: string;
  type: TicketType;
  severity: TicketSeverity;
  status: TicketStatus;
  title: string;
  assayId: string | null;
  instrumentId: string | null;
  qcEventId: string | null;
  lotId: string | null;
  linkedCapaKey: string | null;
  jiraIssueKey: string | null;
  raisedBy: string;
  assignedTo: string | null;
  escalationLevel: number;
  ackDueAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  checklist: Record<string, boolean>;
  suspectedRootCause: string | null;
  suspects: InvestigationResult | null;
  rootCause: ConfirmedRootCauseCategory | null;
  rootCauseNote: string | null;
  correctiveAction: string | null;
  preventiveAction: string | null;
  preventiveOwner: string | null;
  targetCompletionDate: string | null;
  repeatQcRunId: string | null;
  repeatQcVerified: boolean;
  effectivenessVerified: boolean;
  patientImpact: PatientImpactReview | null;
  selfClosureWarning: boolean;
  version: number;
  createdAt: string;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTicket(row: Record<string, unknown>): TicketRecord {
  return {
    id: String(row.id),
    labId: String(row.lab_id),
    number: String(row.number),
    type: String(row.type) as TicketType,
    severity: String(row.severity) as TicketSeverity,
    status: String(row.status) as TicketStatus,
    title: String(row.title),
    assayId: row.assay_id ? String(row.assay_id) : null,
    instrumentId: row.instrument_id ? String(row.instrument_id) : null,
    qcEventId: row.qc_event_id ? String(row.qc_event_id) : null,
    lotId: row.lot_id ? String(row.lot_id) : null,
    linkedCapaKey: row.linked_capa_key ? String(row.linked_capa_key) : null,
    jiraIssueKey: row.jira_issue_key ? String(row.jira_issue_key) : null,
    raisedBy: String(row.raised_by),
    assignedTo: row.assigned_to ? String(row.assigned_to) : null,
    escalationLevel: Number(row.escalation_level ?? 0),
    ackDueAt: fromNullableMySqlDateTime(row.ack_due_at as string | null),
    acknowledgedAt: fromNullableMySqlDateTime(row.acknowledged_at as string | null),
    resolvedAt: fromNullableMySqlDateTime(row.resolved_at as string | null),
    closedAt: fromNullableMySqlDateTime(row.closed_at as string | null),
    checklist: safeJsonParse<Record<string, boolean>>(row.checklist_json, {}),
    suspectedRootCause: row.suspected_root_cause ? String(row.suspected_root_cause) : null,
    suspects: safeJsonParse<InvestigationResult | null>(row.suspects_json, null),
    rootCause: row.root_cause ? (String(row.root_cause) as ConfirmedRootCauseCategory) : null,
    rootCauseNote: row.root_cause_note ? String(row.root_cause_note) : null,
    correctiveAction: row.corrective_action ? String(row.corrective_action) : null,
    preventiveAction: row.preventive_action ? String(row.preventive_action) : null,
    preventiveOwner: row.preventive_owner ? String(row.preventive_owner) : null,
    targetCompletionDate: row.target_completion_date ? String(row.target_completion_date).slice(0, 10) : null,
    repeatQcRunId: row.repeat_qc_run_id ? String(row.repeat_qc_run_id) : null,
    repeatQcVerified: Boolean(row.repeat_qc_verified),
    effectivenessVerified: Boolean(row.effectiveness_verified),
    patientImpact: safeJsonParse<PatientImpactReview | null>(row.patient_impact_json, null),
    selfClosureWarning: Boolean(row.self_closure_warning),
    version: Number(row.version ?? 1),
    createdAt: fromNullableMySqlDateTime(row.created_at as string | null) ?? String(row.created_at),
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

async function pickRoundRobinAssignee(
  labId: string,
  instrumentId: string | null,
  escalationLevel: number,
): Promise<string | null> {
  const members = await queryRows<{ user_id: string; role: string; status: string }>(
    "SELECT `user_id`, `role`, `status` FROM `lab_memberships` WHERE `lab_id` = ? AND `status` = 'active'",
    [labId],
  );
  if (escalationLevel >= 2) {
    return members.find((m) => m.role === 'director')?.user_id ?? null;
  }
  if (escalationLevel === 1) {
    return (
      members.find((m) => m.role === 'deputy_director')?.user_id ??
      members.find((m) => m.role === 'director')?.user_id ??
      null
    );
  }
  // Level 0: senior_scientist on instrument (round-robin by open ticket count) -> dep dir -> dir
  let seniors = members.filter((m) => m.role === 'senior_scientist');
  if (instrumentId && seniors.length > 0) {
    const staff = await queryRows<{ account_id: string }>(
      'SELECT `account_id` FROM `instrument_staff` WHERE `lab_id` = ? AND `instrument_id` = ?',
      [labId, instrumentId],
    );
    const assignedSet = new Set(staff.map((s) => s.account_id));
    const filtered = seniors.filter((s) => assignedSet.has(s.user_id));
    if (filtered.length > 0) seniors = filtered;
  }
  if (seniors.length > 0) {
    const openTickets = await queryRows<{ assigned_to: string | null }>(
      "SELECT `assigned_to` FROM `tickets` WHERE `lab_id` = ? AND `status` IN ('open', 'acknowledged', 'investigating', 'reopened')",
      [labId],
    );
    const loadMap = new Map<string, number>();
    for (const s of seniors) loadMap.set(s.user_id, 0);
    for (const t of openTickets) {
      if (t.assigned_to && loadMap.has(t.assigned_to)) {
        loadMap.set(t.assigned_to, (loadMap.get(t.assigned_to) ?? 0) + 1);
      }
    }
    seniors.sort((a, b) => (loadMap.get(a.user_id) ?? 0) - (loadMap.get(b.user_id) ?? 0));
    return seniors[0]!.user_id;
  }
  return (
    members.find((m) => m.role === 'deputy_director')?.user_id ??
    members.find((m) => m.role === 'director')?.user_id ??
    null
  );
}

async function appendTicketEvent(
  labId: string,
  ticketId: string,
  eventType: string,
  actorAccountId: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await executeDml(
    'INSERT INTO `ticket_events` (`id`, `lab_id`, `ticket_id`, `event_type`, `actor_account_id`, `detail_json`, `created_at`) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [randomUUID(), labId, ticketId, eventType, actorAccountId, JSON.stringify(detail), toMySqlDateTime(new Date())],
  );
}

export async function createTicket(params: {
  labId: string;
  actor: ScopedActor;
  type: TicketType;
  severity?: TicketSeverity;
  title: string;
  assayId?: string | null;
  instrumentId?: string | null;
  qcEventId?: string | null;
  lotId?: string | null;
  linkedCapaKey?: string | null;
  jiraIssueKey?: string | null;
}): Promise<TicketRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  if (params.type === 'stock_request') {
    await repo.requireCapability('inventory.requisition_create');
  } else {
    await repo.requireCapability('qc.escalate');
  }
  assertNoPhi({ title: params.title }, 'createTicket');

  const settings = await loadLabSettings(params.labId);
  const now = new Date();
  const ackDueAt = new Date(now.getTime() + settings.ticket_ack_minutes * 60_000);
  const countRows = await queryRows<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM `tickets` WHERE `lab_id` = ?',
    [params.labId],
  );
  const number = `TKT-${String(Number(countRows[0]?.cnt ?? 0) + 1).padStart(4, '0')}`;
  const id = randomUUID();
  const severity: TicketSeverity = params.severity ?? (params.type === 'qc_failure' ? 'high' : 'medium');
  const assignedTo = await pickRoundRobinAssignee(params.labId, params.instrumentId ?? null, 0);

  let suspects: InvestigationResult | null = null;
  if (params.type === 'qc_failure' && params.assayId) {
    suspects = await runFailureInvestigationForAssay({
      labId: params.labId,
      actor: params.actor,
      assayId: params.assayId,
    }).catch(() => null);
  }

  const nowSql = toMySqlDateTime(now);
  await repo.insertByLab(
    'tickets',
    [
      'id', 'lab_id', 'number', 'type', 'severity', 'status', 'title',
      'assay_id', 'instrument_id', 'qc_event_id', 'lot_id', 'linked_capa_key',
      'jira_issue_key', 'raised_by', 'assigned_to', 'escalation_level',
      'ack_due_at', 'acknowledged_at', 'resolved_at', 'closed_at',
      'checklist_json', 'suspected_root_cause', 'suspects_json', 'root_cause',
      'root_cause_note', 'corrective_action', 'preventive_action',
      'preventive_owner', 'target_completion_date', 'repeat_qc_run_id',
      'repeat_qc_verified', 'effectiveness_verified', 'patient_impact_json',
      'self_closure_warning', 'version', 'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, number, params.type, severity, 'open', params.title.trim(),
      params.assayId ?? null, params.instrumentId ?? null, params.qcEventId ?? null,
      params.lotId ?? null, params.linkedCapaKey ?? null, params.jiraIssueKey ?? null,
      params.actor.accountId, assignedTo, 0, toMySqlDateTime(ackDueAt),
      null, null, null, JSON.stringify({}),
      suspects?.suspects[0]?.category ?? null,
      suspects ? JSON.stringify(suspects) : null,
      null, null, null, null, null, null, null, 0, 0, null, 0, 1,
      nowSql, params.actor.accountId, nowSql,
    ],
  );

  await appendTicketEvent(params.labId, id, 'CREATED', params.actor.accountId, {
    number,
    type: params.type,
    severity,
    assignedTo,
  });

  await repo.audit({
    eventType: 'TICKET_CREATED',
    entityRef: id,
    payload: { number, type: params.type, severity, assignedTo, jiraIssueKey: params.jiraIssueKey ?? null },
  });

  return {
    id,
    labId: params.labId,
    number,
    type: params.type,
    severity,
    status: 'open',
    title: params.title.trim(),
    assayId: params.assayId ?? null,
    instrumentId: params.instrumentId ?? null,
    qcEventId: params.qcEventId ?? null,
    lotId: params.lotId ?? null,
    linkedCapaKey: params.linkedCapaKey ?? null,
    jiraIssueKey: params.jiraIssueKey ?? null,
    raisedBy: params.actor.accountId,
    assignedTo,
    escalationLevel: 0,
    ackDueAt: normalizeSecondPrecisionIso(ackDueAt),
    acknowledgedAt: null,
    resolvedAt: null,
    closedAt: null,
    checklist: {},
    suspectedRootCause: suspects?.suspects[0]?.category ?? null,
    suspects,
    rootCause: null,
    rootCauseNote: null,
    correctiveAction: null,
    preventiveAction: null,
    preventiveOwner: null,
    targetCompletionDate: null,
    repeatQcRunId: null,
    repeatQcVerified: false,
    effectivenessVerified: false,
    patientImpact: null,
    selfClosureWarning: false,
    version: 1,
    createdAt: normalizeSecondPrecisionIso(now),
  };
}

export async function acknowledgeTicket(params: {
  labId: string;
  actor: ScopedActor;
  ticketId: string;
}): Promise<TicketRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.investigate');
  const rows = await repo.selectByLab<Record<string, unknown>>('tickets', '`id` = ?', [params.ticketId]);
  if (!rows[0]) throw new Error(`Ticket '${params.ticketId}' not found.`);
  const t = mapTicket(rows[0]);
  const now = new Date();
  const nowSql = toMySqlDateTime(now);
  await repo.updateByIdAndLab(
    'tickets',
    t.id,
    "`status` = 'acknowledged', `acknowledged_at` = ?, `updated_at` = ?",
    [nowSql, nowSql],
    t.version,
  );
  await appendTicketEvent(params.labId, t.id, 'ACKNOWLEDGED', params.actor.accountId, {});
  await repo.audit({ eventType: 'TICKET_ACKNOWLEDGED', entityRef: t.id, payload: { number: t.number } });
  return { ...t, status: 'acknowledged', acknowledgedAt: normalizeSecondPrecisionIso(now), version: t.version + 1 };
}

export async function addTicketComment(params: {
  labId: string;
  actor: ScopedActor;
  ticketId: string;
  body: string;
}): Promise<{ id: string; createdAt: string }> {
  const repo = createScopedRepo(params.labId, params.actor);
  assertNoPhi({ body: params.body }, 'addTicketComment');
  const id = randomUUID();
  const now = new Date();
  await repo.insertByLab(
    'ticket_comments',
    ['id', 'lab_id', 'ticket_id', 'author_account_id', 'body', 'created_at'],
    [id, params.labId, params.ticketId, params.actor.accountId, params.body.trim(), toMySqlDateTime(now)],
  );
  await appendTicketEvent(params.labId, params.ticketId, 'COMMENT_ADDED', params.actor.accountId, { commentId: id });
  await repo.audit({ eventType: 'TICKET_COMMENT_ADDED', entityRef: params.ticketId, payload: { commentId: id } });
  return { id, createdAt: normalizeSecondPrecisionIso(now) };
}

export async function updateTicketInvestigation(params: {
  labId: string;
  actor: ScopedActor;
  ticketId: string;
  checklist?: Record<string, boolean>;
  suspectedRootCause?: string | null;
  rootCause?: ConfirmedRootCauseCategory | null;
  rootCauseNote?: string | null;
  correctiveAction?: string | null;
  preventiveAction?: string | null;
  preventiveOwner?: string | null;
  targetCompletionDate?: string | null;
  effectivenessVerified?: boolean;
  patientImpact?: PatientImpactReview | null;
}): Promise<TicketRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc.investigate');
  assertNoPhi(
    {
      rootCauseNote: params.rootCauseNote ?? '',
      correctiveAction: params.correctiveAction ?? '',
      preventiveAction: params.preventiveAction ?? '',
      patientImpactNotes: params.patientImpact?.notes ?? '',
    },
    'updateTicketInvestigation',
  );

  const rows = await repo.selectByLab<Record<string, unknown>>('tickets', '`id` = ?', [params.ticketId]);
  if (!rows[0]) throw new Error(`Ticket '${params.ticketId}' not found.`);
  const t = mapTicket(rows[0]);
  const nextChecklist = params.checklist ?? t.checklist;
  const nextRootCause = params.rootCause !== undefined ? params.rootCause : t.rootCause;
  const nextRootCauseNote = params.rootCauseNote !== undefined ? params.rootCauseNote : t.rootCauseNote;
  const nextCorrective = params.correctiveAction !== undefined ? params.correctiveAction : t.correctiveAction;
  const nextPreventive = params.preventiveAction !== undefined ? params.preventiveAction : t.preventiveAction;
  const nextOwner = params.preventiveOwner !== undefined ? params.preventiveOwner : t.preventiveOwner;
  const nextTarget = params.targetCompletionDate !== undefined ? params.targetCompletionDate : t.targetCompletionDate;
  const nextEff = params.effectivenessVerified !== undefined ? params.effectivenessVerified : t.effectivenessVerified;
  const nextImpact = params.patientImpact !== undefined ? params.patientImpact : t.patientImpact;
  const nextStatus: TicketStatus =
    t.status === 'open' || t.status === 'acknowledged' ? 'investigating' : t.status;
  const nowSql = toMySqlDateTime(new Date());

  await repo.updateByIdAndLab(
    'tickets',
    t.id,
    '`status` = ?, `checklist_json` = ?, `suspected_root_cause` = ?, `root_cause` = ?, `root_cause_note` = ?, `corrective_action` = ?, `preventive_action` = ?, `preventive_owner` = ?, `target_completion_date` = ?, `effectiveness_verified` = ?, `patient_impact_json` = ?, `updated_at` = ?',
    [
      nextStatus,
      JSON.stringify(nextChecklist),
      params.suspectedRootCause !== undefined ? params.suspectedRootCause : t.suspectedRootCause,
      nextRootCause,
      nextRootCauseNote,
      nextCorrective,
      nextPreventive,
      nextOwner,
      nextTarget ? toMySqlDate(nextTarget) : null,
      nextEff ? 1 : 0,
      nextImpact ? JSON.stringify(nextImpact) : null,
      nowSql,
    ],
    t.version,
  );

  await appendTicketEvent(params.labId, t.id, 'INVESTIGATION_UPDATED', params.actor.accountId, {
    rootCause: nextRootCause,
    hasPatientImpact: Boolean(nextImpact),
  });
  await repo.audit({
    eventType: 'TICKET_INVESTIGATION_UPDATED',
    entityRef: t.id,
    payload: { number: t.number, rootCause: nextRootCause },
  });

  return {
    ...t,
    status: nextStatus,
    checklist: nextChecklist,
    rootCause: nextRootCause,
    rootCauseNote: nextRootCauseNote,
    correctiveAction: nextCorrective,
    preventiveAction: nextPreventive,
    preventiveOwner: nextOwner,
    targetCompletionDate: nextTarget,
    effectivenessVerified: nextEff,
    patientImpact: nextImpact,
    version: t.version + 1,
  };
}

/**
 * Post-escalation recovery QC submitted strictly from the ticket page.
 * Exempt from `max_retries`. Allowed for the ticket assignee or Senior Scientist+.
 */
export async function submitPostEscalationQcFromTicket(params: {
  labId: string;
  actor: ScopedActor;
  ticketId: string;
  qcInput: Omit<SubmitDailyQcInput, 'labId' | 'actor' | 'postEscalationRun'>;
}) {
  const repo = createScopedRepo(params.labId, params.actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('tickets', '`id` = ?', [params.ticketId]);
  if (!rows[0]) throw new Error(`Ticket '${params.ticketId}' not found.`);
  const t = mapTicket(rows[0]);

  const isAssignee = t.assignedTo === params.actor.accountId;
  const isSeniorPlus = ROLE_RANK[params.actor.role] >= ROLE_RANK.senior_scientist;
  if (!isAssignee && !isSeniorPlus) {
    throw new UnauthorizedActionError(
      'Only the ticket assignee or Senior Scientist+ may submit post-escalation recovery QC.',
    );
  }

  const res = await submitDailyQcRun({
    ...params.qcInput,
    labId: params.labId,
    actor: params.actor,
    postEscalationRun: true,
  });

  if (res.ok && res.runId) {
    await executeDml(
      'UPDATE `tickets` SET `repeat_qc_run_id` = ?, `repeat_qc_verified` = 1, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      [res.runId, toMySqlDateTime(new Date()), t.id, params.labId],
    );
  }

  await appendTicketEvent(params.labId, t.id, 'POST_ESCALATION_QC', params.actor.accountId, {
    runId: res.runId,
    status: res.status,
    attemptNo: res.attemptNo,
  });

  return res;
}

/**
 * Closes a ticket and unlocks the assay explicitly separating:
 * `investigationResolved`, `qcAcceptable`, and `assayClearedForRoutineUse`.
 */
export async function resolveAndCloseTicket(params: {
  labId: string;
  actor: ScopedActor;
  ticketId: string;
  secondReviewerId?: string | null;
}): Promise<{
  ticket: TicketRecord;
  investigationResolved: true;
  qcAcceptable: boolean;
  assayClearedForRoutineUse: boolean;
  selfClosureWarning: boolean;
}> {
  const repo = createScopedRepo(params.labId, params.actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('tickets', '`id` = ?', [params.ticketId]);
  if (!rows[0]) throw new Error(`Ticket '${params.ticketId}' not found.`);
  const t = mapTicket(rows[0]);

  if (t.severity === 'critical') {
    await repo.requireCapability('qc.approve_critical', { ticketSeverity: 'critical' });
  } else {
    await repo.requireCapability('qc.close_ticket', { ticketSeverity: t.severity });
  }

  if (t.type === 'qc_failure') {
    if (!t.rootCause) throw new Error('Select a confirmed root-cause category before closing.');
    if (!t.correctiveAction || t.correctiveAction.trim().length < 5) {
      throw new Error('Record a substantive corrective action before closing.');
    }
    if (!t.repeatQcVerified) {
      throw new Error('A passing post-escalation recovery QC run is required before closing.');
    }
    if (!t.patientImpact) {
      throw new Error('Complete the mandatory Patient-Impact Review before closing.');
    }
  }

  const selfCheck = checkSelfClosureWarning(
    t.raisedBy,
    params.actor.accountId,
    Boolean(params.secondReviewerId),
  );
  const now = new Date();
  const nowSql = toMySqlDateTime(now);

  await repo.updateByIdAndLab(
    'tickets',
    t.id,
    "`status` = 'closed', `resolved_at` = COALESCE(`resolved_at`, ?), `closed_at` = ?, `self_closure_warning` = ?, `updated_at` = ?",
    [nowSql, nowSql, selfCheck.warn ? 1 : 0, nowSql],
    t.version,
  );

  let assayCleared = false;
  if (t.assayId && t.repeatQcVerified) {
    await executeDml(
      "UPDATE `lab_assays` SET `lock_status` = 'IN_CONTROL', `reporting_status` = 'RELEASED', `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?",
      [nowSql, t.assayId, params.labId],
    );
    assayCleared = true;
  }

  await appendTicketEvent(params.labId, t.id, 'CLOSED', params.actor.accountId, {
    selfClosureWarning: selfCheck.warn,
    assayCleared,
  });
  await repo.audit({
    eventType: selfCheck.warn ? 'TICKET_CLOSED_SELF_WARNING' : 'TICKET_CLOSED',
    entityRef: t.id,
    payload: {
      number: t.number,
      severity: t.severity,
      rootCause: t.rootCause,
      selfClosureWarning: selfCheck.warn,
      assayCleared,
    },
  });

  return {
    ticket: {
      ...t,
      status: 'closed',
      resolvedAt: t.resolvedAt ?? normalizeSecondPrecisionIso(now),
      closedAt: normalizeSecondPrecisionIso(now),
      selfClosureWarning: selfCheck.warn,
      version: t.version + 1,
    },
    investigationResolved: true,
    qcAcceptable: t.repeatQcVerified,
    assayClearedForRoutineUse: assayCleared,
    selfClosureWarning: selfCheck.warn,
  };
}

/**
 * 60-minute escalation SLA hop worker:
 * `escalation_level` 0 (Sr Sci) -> 1 (Dep Dir) -> 2 (Dir).
 */
export async function escalateOverdueTicketsForLab(params: {
  labId: string;
  nowIso?: string;
}): Promise<{ escalatedCount: number; ticketIds: string[] }> {
  const settings = await loadLabSettings(params.labId);
  const now = params.nowIso ? new Date(params.nowIso) : new Date();
  const nowSql = toMySqlDateTime(now);
  const rows = await queryRows<Record<string, unknown>>(
    "SELECT * FROM `tickets` WHERE `lab_id` = ? AND `status` = 'open' AND `escalation_level` < 2 AND `ack_due_at` IS NOT NULL AND `ack_due_at` <= ?",
    [params.labId, nowSql],
  );
  const escalatedIds: string[] = [];

  for (const row of rows) {
    const t = mapTicket(row);
    const nextLevel = t.escalationLevel + 1;
    const nextAssignee = await pickRoundRobinAssignee(params.labId, t.instrumentId, nextLevel);
    const nextAckDue = new Date(now.getTime() + settings.ticket_ack_minutes * 60_000);
    await executeDml(
      'UPDATE `tickets` SET `escalation_level` = ?, `assigned_to` = ?, `ack_due_at` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      [nextLevel, nextAssignee, toMySqlDateTime(nextAckDue), nowSql, t.id, params.labId],
    );
    await appendTicketEvent(params.labId, t.id, 'SLA_ESCALATION_HOP', 'system-ticket-timers', {
      previousLevel: t.escalationLevel,
      nextLevel,
      nextAssignee,
    });
    escalatedIds.push(t.id);
  }
  return { escalatedCount: escalatedIds.length, ticketIds: escalatedIds };
}

export async function listTicketsForLab(
  labId: string,
  actor: ScopedActor,
  statusFilter?: string,
): Promise<TicketRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = statusFilter
    ? await repo.selectByLab<Record<string, unknown>>('tickets', '`status` = ?', [statusFilter], '`created_at` DESC')
    : await repo.selectByLab<Record<string, unknown>>('tickets', undefined, [], '`created_at` DESC');
  return rows.map(mapTicket);
}

export async function getTicketDetail(
  labId: string,
  actor: ScopedActor,
  ticketId: string,
): Promise<{
  ticket: TicketRecord;
  comments: Array<{ id: string; authorAccountId: string; body: string; createdAt: string }>;
  events: Array<{ id: string; eventType: string; actorAccountId: string; detail: Record<string, unknown>; createdAt: string }>;
  checklistCatalog: typeof TROUBLESHOOTING_CHECKLIST;
}> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('tickets', '`id` = ?', [ticketId]);
  if (!rows[0]) throw new Error(`Ticket '${ticketId}' not found.`);
  const comments = await repo.selectByLab<Record<string, unknown>>('ticket_comments', '`ticket_id` = ?', [ticketId], '`created_at` ASC');
  const events = await repo.selectByLab<Record<string, unknown>>('ticket_events', '`ticket_id` = ?', [ticketId], '`created_at` ASC');
  return {
    ticket: mapTicket(rows[0]),
    comments: comments.map((c) => ({
      id: String(c.id),
      authorAccountId: String(c.author_account_id),
      body: String(c.body),
      createdAt: fromNullableMySqlDateTime(c.created_at as string | null) ?? String(c.created_at),
    })),
    events: events.map((e) => ({
      id: String(e.id),
      eventType: String(e.event_type),
      actorAccountId: String(e.actor_account_id),
      detail: safeJsonParse<Record<string, unknown>>(e.detail_json, {}),
      createdAt: fromNullableMySqlDateTime(e.created_at as string | null) ?? String(e.created_at),
    })),
    checklistCatalog: TROUBLESHOOTING_CHECKLIST,
  };
}
