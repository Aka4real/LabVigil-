import { randomUUID } from 'node:crypto';
import type { UpdateQueryResponse } from '@forge/sql';
import {
  can,
  Capability,
  PresetRole,
  RbacActor,
  RbacResource,
  RoleDelegation,
} from '../engine/rbac';
import {
  ALLOWED_TABLES,
  appendAuditEntry,
  executeDml,
  LabVigilTableName,
  queryRows,
  SqlPrimitive,
  OptimisticLockConflictError,
  batchInsert,
} from './repo';

export type { PresetRole };

export const GLOBAL_TABLES: ReadonlySet<string> = new Set([
  'labs',
  'platform_admins',
  'user_accounts',
  'auth_sessions',
]);

export function getTenantScopedTables(): LabVigilTableName[] {
  return ALLOWED_TABLES.filter((t) => !GLOBAL_TABLES.has(t));
}

function assertTenantScopedTable(table: LabVigilTableName): void {
  if (GLOBAL_TABLES.has(table)) {
    throw new Error(
      `Table '${table}' is a global table without a lab_id column; query it via global helpers instead of ScopedRepo.`,
    );
  }
}

export interface ScopedActor extends RbacActor {
  readonly displayName?: string;
}

export class CrossTenantAccessError extends Error {
  readonly code = 'ACCESS_DENIED_CROSS_TENANT' as const;
  readonly statusCode = 403 as const;

  constructor(message: string) {
    super(message);
    this.name = 'CrossTenantAccessError';
  }
}

export class UnauthorizedActionError extends Error {
  readonly code = 'ACCESS_DENIED_CAPABILITY' as const;
  readonly statusCode = 403 as const;

  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedActionError';
  }
}

export interface ScopedRepo {
  readonly labId: string;
  readonly actor: ScopedActor;
  readonly isReadOnlySupport: boolean;
  assertTenant(resourceLabId: string, entityRef?: string): Promise<void>;
  requireCapability(
    capability: Capability,
    resource?: Partial<RbacResource>,
  ): Promise<{ requiresCountersign: boolean; mode: string }>;
  selectByLab<TRow>(
    table: LabVigilTableName,
    whereClause?: string,
    params?: readonly SqlPrimitive[],
    orderBy?: string,
  ): Promise<TRow[]>;
  insertByLab(
    table: LabVigilTableName,
    columns: readonly string[],
    rowValues: readonly SqlPrimitive[],
  ): Promise<void>;
  updateByIdAndLab(
    table: LabVigilTableName,
    id: string,
    setClause: string,
    params: readonly SqlPrimitive[],
    expectedVersion?: number,
  ): Promise<UpdateQueryResponse>;
  audit(params: {
    eventId?: string;
    eventType: string;
    entityRef: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
}

/**
 * Mandatory tenant-scoped, RBAC-enforced Forge SQL repository wrapper.
 * Every read injects `WHERE lab_id = ?`, every write enforces `can()` and
 * blocks read-only Platform Admin support access, and every denied cross-tenant
 * or unauthorized action writes a Zero-PHI audit event.
 */
export function createScopedRepo(labId: string, actor: ScopedActor): ScopedRepo {
  const normalizedLabId = labId.trim();
  if (!normalizedLabId) {
    throw new CrossTenantAccessError('A non-empty labId is required to open a ScopedRepo.');
  }

  const supportDecision = can(actor, 'audit.view', {
    labId: normalizedLabId,
    readOnly: true,
  });

  if (actor.labId !== normalizedLabId && !supportDecision.allowed) {
    throw new CrossTenantAccessError(
      `Actor '${actor.accountId}' (lab '${actor.labId}') cannot access lab '${normalizedLabId}'.`,
    );
  }

  const isReadOnlySupport = Boolean(actor.isPlatformAdmin) && actor.labId !== normalizedLabId;

  if (!isReadOnlySupport && actor.status !== 'active') {
    throw new UnauthorizedActionError(
      `Actor '${actor.accountId}' membership is '${actor.status}', not 'active'.`,
    );
  }

  const logDenial = async (
    eventType: string,
    entityRef: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    await appendAuditEntry({
      eventId: randomUUID(),
      actorAccountId: actor.accountId,
      eventType,
      entityRef,
      payload: {
        ...payload,
        actorLabId: actor.labId,
        targetLabId: normalizedLabId,
        roleAtAction: actor.role,
      },
    }).catch(() => undefined);
  };

  const assertTenant = async (resourceLabId: string, entityRef?: string): Promise<void> => {
    if (resourceLabId !== normalizedLabId) {
      await logDenial('ACCESS_DENIED_CROSS_TENANT', entityRef ?? resourceLabId, {
        resourceLabId,
      });
      throw new CrossTenantAccessError(
        `Cross-tenant access denied: resource belongs to '${resourceLabId}', expected '${normalizedLabId}'.`,
      );
    }
  };

  const requireCapability = async (
    capability: Capability,
    resource: Partial<RbacResource> = {},
  ): Promise<{ requiresCountersign: boolean; mode: string }> => {
    const fullResource: RbacResource = {
      ...resource,
      labId: resource.labId ?? normalizedLabId,
    };
    const decision = can(actor, capability, fullResource);
    if (!decision.allowed) {
      const eventType = decision.auditEventType ?? 'ACCESS_DENIED_CAPABILITY';
      await logDenial(eventType, `${capability}:${fullResource.labId}`, {
        capability,
        reason: decision.reason,
      });
      if (eventType === 'ACCESS_DENIED_CROSS_TENANT') {
        throw new CrossTenantAccessError(decision.reason);
      }
      throw new UnauthorizedActionError(decision.reason);
    }
    return { requiresCountersign: decision.requiresCountersign, mode: decision.mode };
  };

  return {
    labId: normalizedLabId,
    actor,
    isReadOnlySupport,
    assertTenant,
    requireCapability,
    async selectByLab<TRow>(
      table: LabVigilTableName,
      whereClause?: string,
      params: readonly SqlPrimitive[] = [],
      orderBy?: string,
    ): Promise<TRow[]> {
      assertTenantScopedTable(table);
      const clause = whereClause ? ` AND (${whereClause})` : '';
      const orderSql = orderBy ? ` ORDER BY ${orderBy}` : '';
      return queryRows<TRow>(
        `SELECT * FROM \`${table}\` WHERE \`lab_id\` = ?${clause}${orderSql}`,
        [normalizedLabId, ...params],
      );
    },
    async insertByLab(
      table: LabVigilTableName,
      columns: readonly string[],
      rowValues: readonly SqlPrimitive[],
    ): Promise<void> {
      assertTenantScopedTable(table);
      if (isReadOnlySupport) {
        await logDenial('ACCESS_DENIED_CAPABILITY', `${table}:insert`, {
          reason: 'Platform Admin read-only support cannot mutate records.',
        });
        throw new UnauthorizedActionError('Platform Admin support access is strictly read-only.');
      }
      const hasLabId = columns.includes('lab_id');
      const finalCols = hasLabId ? columns : ['lab_id', ...columns];
      const finalVals = hasLabId ? rowValues : [normalizedLabId, ...rowValues];
      if (hasLabId) {
        const idx = columns.indexOf('lab_id');
        if (rowValues[idx] !== normalizedLabId) {
          await assertTenant(String(rowValues[idx] ?? ''), `${table}:insert`);
        }
      }
      await batchInsert(table, finalCols, [finalVals]);
    },
    async updateByIdAndLab(
      table: LabVigilTableName,
      id: string,
      setClause: string,
      params: readonly SqlPrimitive[],
      expectedVersion?: number,
    ): Promise<UpdateQueryResponse> {
      assertTenantScopedTable(table);
      if (isReadOnlySupport) {
        await logDenial('ACCESS_DENIED_CAPABILITY', `${table}:${id}`, {
          reason: 'Platform Admin read-only support cannot mutate records.',
        });
        throw new UnauthorizedActionError('Platform Admin support access is strictly read-only.');
      }
      if (expectedVersion !== undefined) {
        const res = await executeDml(
          `UPDATE \`${table}\` SET ${setClause}, \`version\` = \`version\` + 1 WHERE \`id\` = ? AND \`lab_id\` = ? AND \`version\` = ?`,
          [...params, id, normalizedLabId, expectedVersion],
        );
        if (res.affectedRows === 0) {
          throw new OptimisticLockConflictError(table, id, expectedVersion);
        }
        return res;
      }
      return executeDml(
        `UPDATE \`${table}\` SET ${setClause} WHERE \`id\` = ? AND \`lab_id\` = ?`,
        [...params, id, normalizedLabId],
      );
    },
    async audit(params) {
      await appendAuditEntry({
        eventId: params.eventId ?? randomUUID(),
        actorAccountId: actor.accountId,
        eventType: params.eventType,
        entityRef: params.entityRef,
        payload: {
          ...params.payload,
          labId: normalizedLabId,
          roleAtAction: actor.role,
        },
      });
    },
  };
}

/**
 * Loads active delegations for an actor inside a lab from Forge SQL.
 */
export async function loadActiveDelegationsForUser(
  labId: string,
  accountId: string,
): Promise<RoleDelegation[]> {
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `role_delegations` WHERE `lab_id` = ? AND `to_user` = ? AND `revoked_at` IS NULL',
    [labId, accountId],
  );
  return rows.map((r) => {
    let scope: Capability[] = [];
    try {
      scope = JSON.parse(String(r.scope_json ?? '[]')) as Capability[];
    } catch {
      scope = [];
    }
    return {
      id: String(r.id),
      labId: String(r.lab_id),
      fromUser: String(r.from_user),
      toUser: String(r.to_user),
      scope,
      startsAt: String(r.starts_at),
      endsAt: String(r.ends_at),
      revokedAt: r.revoked_at ? String(r.revoked_at) : null,
    };
  });
}
