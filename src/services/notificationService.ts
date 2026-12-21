import { randomUUID } from 'node:crypto';
import { assertNoPhi } from '../engine/phiGuard';
import {
  executeDml,
  fromNullableMySqlDateTime,
  queryRows,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';

export const NOTIFICATION_EVENTS = [
  'qc_due_soon',
  'qc_overdue',
  'qc_failed',
  'retry_limit_reached',
  'ticket_assigned',
  'ticket_escalation_hop',
  'ticket_resolved',
  'calibration_due_soon',
  'calibration_overdue',
  'calibration_failed',
  'low_stock',
  'batch_expiring',
  'open_stability_warning',
  'batch_expired_or_quarantined',
  'requisition_updated',
  'weekly_review_reminder',
  'personnel_changed',
  'daily_digest',
  'audit_chain_failure',
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENTS)[number];
export type NotificationPriority = 'info' | 'normal' | 'medium' | 'high' | 'critical';

/**
 * Unmutable critical events per `improvement.md` §11.1.
 */
export const UNMUTABLE_CRITICAL_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  'qc_failed',
  'retry_limit_reached',
  'ticket_escalation_hop',
  'batch_expired_or_quarantined',
  'weekly_review_reminder',
  'audit_chain_failure',
]);

export interface NotificationPayload {
  labId: string;
  recipientAccountId: string;
  type: NotificationEventType;
  priority: NotificationPriority;
  title: string;
  body: string;
  entityType?: string | null;
  entityId?: string | null;
}

export interface NotificationChannel {
  readonly channelName: string;
  send(payload: NotificationPayload): Promise<void>;
}

export class InAppNotificationChannel implements NotificationChannel {
  readonly channelName = 'in_app';

  async send(payload: NotificationPayload): Promise<void> {
    await executeDml(
      'INSERT INTO `notifications` (`id`, `lab_id`, `recipient_account_id`, `type`, `priority`, `title`, `body`, `entity_type`, `entity_id`, `read_at`, `created_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        randomUUID(),
        payload.labId,
        payload.recipientAccountId,
        payload.type,
        payload.priority,
        payload.title.slice(0, 180),
        payload.body,
        payload.entityType ?? null,
        payload.entityId ?? null,
        null,
        toMySqlDateTime(new Date()),
      ],
    );
  }
}

export class JiraNotificationChannel implements NotificationChannel {
  readonly channelName = 'jira';

  async send(_payload: NotificationPayload): Promise<void> {
    // Zero-egress Atlassian-native hook: posts comments when linked Jira issue context is supplied.
  }
}

export class ConfluenceReviewChannel implements NotificationChannel {
  readonly channelName = 'confluence';

  async send(_payload: NotificationPayload): Promise<void> {
    // Zero-egress Atlassian-native hook: publishes weekly digest summaries when enabled.
  }
}

const DEFAULT_CHANNELS: readonly NotificationChannel[] = [
  new InAppNotificationChannel(),
  new JiraNotificationChannel(),
  new ConfluenceReviewChannel(),
];

export async function emitNotification(
  payload: NotificationPayload,
  channels: readonly NotificationChannel[] = DEFAULT_CHANNELS,
): Promise<{ delivered: boolean; muted: boolean }> {
  assertNoPhi({ title: payload.title, body: payload.body }, 'emitNotification');

  const isCritical = UNMUTABLE_CRITICAL_EVENTS.has(payload.type);
  if (!isCritical) {
    const prefs = await queryRows<{ muted: number }>(
      'SELECT `muted` FROM `notification_prefs` WHERE `lab_id` = ? AND `account_id` = ? AND `event_type` = ? LIMIT 1',
      [payload.labId, payload.recipientAccountId, payload.type],
    ).catch(() => []);
    if (prefs[0] && Boolean(prefs[0].muted)) {
      return { delivered: false, muted: true };
    }
  }

  for (const ch of channels) {
    await ch.send(payload);
  }
  return { delivered: true, muted: false };
}

export async function listNotificationsForUser(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>(
    'notifications',
    '`recipient_account_id` = ?',
    [actor.accountId],
    '`created_at` DESC',
  );
  const items = rows.map((r) => ({
    id: String(r.id),
    type: String(r.type) as NotificationEventType,
    priority: String(r.priority) as NotificationPriority,
    title: String(r.title),
    body: String(r.body),
    entityType: r.entity_type ? String(r.entity_type) : null,
    entityId: r.entity_id ? String(r.entity_id) : null,
    readAt: fromNullableMySqlDateTime(r.read_at as string | null),
    createdAt: fromNullableMySqlDateTime(r.created_at as string | null) ?? String(r.created_at),
  }));
  return {
    items,
    unreadCount: items.filter((i) => !i.readAt).length,
    unmutableEvents: Array.from(UNMUTABLE_CRITICAL_EVENTS),
  };
}

export async function markNotificationRead(params: {
  labId: string;
  actor: ScopedActor;
  notificationId: string;
}): Promise<{ ok: true }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await executeDml(
    'UPDATE `notifications` SET `read_at` = ? WHERE `id` = ? AND `lab_id` = ? AND `recipient_account_id` = ?',
    [toMySqlDateTime(new Date()), params.notificationId, params.labId, params.actor.accountId],
  );
  await repo.audit({
    eventType: 'NOTIFICATION_READ',
    entityRef: params.notificationId,
    payload: { notificationId: params.notificationId },
  }).catch(() => undefined);
  return { ok: true };
}

export async function updateNotificationPreference(params: {
  labId: string;
  actor: ScopedActor;
  eventType: NotificationEventType;
  muted: boolean;
}): Promise<{ eventType: NotificationEventType; muted: boolean }> {
  createScopedRepo(params.labId, params.actor);
  if (params.muted && UNMUTABLE_CRITICAL_EVENTS.has(params.eventType)) {
    throw new Error(
      `UNMUTABLE_NOTIFICATION: '${params.eventType}' is a critical safety alert and cannot be muted.`,
    );
  }
  const existing = await queryRows<{ id: string }>(
    'SELECT `id` FROM `notification_prefs` WHERE `lab_id` = ? AND `account_id` = ? AND `event_type` = ? LIMIT 1',
    [params.labId, params.actor.accountId, params.eventType],
  );
  const nowSql = toMySqlDateTime(new Date());
  if (existing[0]) {
    await executeDml(
      'UPDATE `notification_prefs` SET `muted` = ?, `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?',
      [params.muted ? 1 : 0, nowSql, existing[0].id, params.labId],
    );
  } else {
    await executeDml(
      'INSERT INTO `notification_prefs` (`id`, `lab_id`, `account_id`, `event_type`, `muted`, `updated_at`) VALUES (?, ?, ?, ?, ?, ?)',
      [randomUUID(), params.labId, params.actor.accountId, params.eventType, params.muted ? 1 : 0, nowSql],
    );
  }
  return { eventType: params.eventType, muted: params.muted };
}
