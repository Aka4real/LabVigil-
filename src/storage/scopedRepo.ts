import {
  appendAuditEntry,
  LabVigilTableName,
  queryRows,
  executeDml,
  SqlPrimitive,
} from './repo';
import type { UpdateQueryResponse } from '@forge/sql';

export type PresetRole =
  | 'platform_admin'
  | 'director'
  | 'deputy_director'
  | 'quality_manager'
  | 'senior_scientist'
  | 'scientist'
  | 'new_scientist'
  | 'technician'
  | 'inventory_officer';

export interface ScopedActor {
  readonly accountId: string;
  readonly labId: string;
  readonly role: PresetRole;
  readonly status: 'invited' | 'active' | 'suspended';
  readonly assignedBenches?: readonly string[];
  readonly assignedInstrumentIds?: readonly string[];
  readonly capabilityOverrides?: Readonly<Record<string, boolean>>;
  readonly isPlatformAdmin?: boolean;
  readonly supportAccessEnabled?: boolean;
  readonly supportAccessExpiresAt?: string | null;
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
  selectByLab<TRow>(
    table: LabVigilTableName,
    whereClause?: string,
    params?: readonly SqlPrimitive[],
  ): Promise<TRow[]>;
  updateByIdAndLab(
    table: LabVigilTableName,
    id: string,
    setClause: string,
    params: readonly SqlPrimitive[],
    expectedVersion?: number,
  ): Promise<UpdateQueryResponse>;
  audit(params: {
    eventId: string;
    eventType: string;
    entityRef: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
}

/**
 * M0 ScopedRepo skeleton. Expanded in M1 with full server-side `can()` checks
 * from `src/engine/rbac.ts`, membership verification, and per-lab SHA-256 chain.
 */
export function createScopedRepo(labId: string, actor: ScopedActor): ScopedRepo {
  const normalizedLabId = labId.trim();
  if (!normalizedLabId) {
    throw new CrossTenantAccessError('A non-empty labId is required to open a ScopedRepo.');
  }

  const supportActive =
    Boolean(actor.isPlatformAdmin) &&
    Boolean(actor.supportAccessEnabled) &&
    (!actor.supportAccessExpiresAt || Date.parse(actor.supportAccessExpiresAt) > Date.now());

  if (actor.labId !== normalizedLabId && !supportActive) {
    throw new CrossTenantAccessError(
      `Actor '${actor.accountId}' (lab '${actor.labId}') cannot access lab '${normalizedLabId}'.`,
    );
  }

  if (actor.status !== 'active' && !supportActive) {
    throw new UnauthorizedActionError(
      `Actor '${actor.accountId}' membership is '${actor.status}', not 'active'.`,
    );
  }

  const isReadOnlySupport = supportActive && actor.labId !== normalizedLabId;

  const assertTenant = async (resourceLabId: string, entityRef?: string): Promise<void> => {
    if (resourceLabId !== normalizedLabId) {
      await appendAuditEntry({
        eventId: `xtenant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        actorAccountId: actor.accountId,
        eventType: 'ACCESS_DENIED_CROSS_TENANT',
        entityRef: entityRef ?? resourceLabId,
        payload: {
          actorLabId: actor.labId,
          targetLabId: resourceLabId,
          role: actor.role,
        },
      }).catch(() => undefined);
      throw new CrossTenantAccessError(
        `Cross-tenant access denied: resource belongs to '${resourceLabId}', expected '${normalizedLabId}'.`,
      );
    }
  };

  return {
    labId: normalizedLabId,
    actor,
    isReadOnlySupport,
    assertTenant,
    async selectByLab<TRow>(
      table: LabVigilTableName,
      whereClause?: string,
      params: readonly SqlPrimitive[] = [],
    ): Promise<TRow[]> {
      const clause = whereClause ? ` AND (${whereClause})` : '';
      return queryRows<TRow>(
        `SELECT * FROM \`${table}\` WHERE \`lab_id\` = ?${clause}`,
        [normalizedLabId, ...params],
      );
    },
    async updateByIdAndLab(
      table: LabVigilTableName,
      id: string,
      setClause: string,
      params: readonly SqlPrimitive[],
      expectedVersion?: number,
    ): Promise<UpdateQueryResponse> {
      if (isReadOnlySupport) {
        throw new UnauthorizedActionError(
          'Platform Admin support access is strictly read-only.',
        );
      }
      if (expectedVersion !== undefined) {
        return executeDml(
          `UPDATE \`${table}\` SET ${setClause} WHERE \`id\` = ? AND \`lab_id\` = ? AND \`version\` = ?`,
          [...params, id, normalizedLabId, expectedVersion],
        );
      }
      return executeDml(
        `UPDATE \`${table}\` SET ${setClause} WHERE \`id\` = ? AND \`lab_id\` = ?`,
        [...params, id, normalizedLabId],
      );
    },
    async audit(params) {
      await appendAuditEntry({
        eventId: params.eventId,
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
