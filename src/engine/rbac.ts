/**
 * Pure Role-Based Access Control (RBAC) & Governance Engine (`src/engine/rbac.ts`).
 * Zero `@forge/*`, React, DOM, or database imports.
 *
 * Implements the unified 9-role hierarchy decoupled from 23 granular capabilities
 * per `improvement.md` Sections 3.5 and 3.6.
 */

export const PRESET_ROLES = [
  'platform_admin',
  'director',
  'deputy_director',
  'quality_manager',
  'senior_scientist',
  'scientist',
  'new_scientist',
  'technician',
  'inventory_officer',
] as const;

export type PresetRole = (typeof PRESET_ROLES)[number];

export const CAPABILITIES = [
  'qc.perform',
  'qc.retry',
  'qc.escalate',
  'qc.void',
  'qc.investigate',
  'qc.close_ticket',
  'qc.approve_critical',
  'qc.review_weekly',
  'calibration.record',
  'calibration.countersign',
  'equipment.manage',
  'assay.manage',
  'qc_policy.propose',
  'qc_policy.approve',
  'inventory.receive',
  'inventory.release_lot',
  'inventory.adjust',
  'inventory.requisition_create',
  'inventory.requisition_approve',
  'personnel.manage',
  'audit.view',
  'reports.export',
  'settings.manage',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type PermissionMode =
  | 'allow'
  | 'deny'
  | 'countersign_required'
  | 'l1_only'
  | 'delegated'
  | 'view_only'
  | 'reorder_only'
  | 'validate_qty'
  | 'inventory_only'
  | 'up_to_qm'
  | 'configurable';

export interface RoleDelegation {
  readonly id: string;
  readonly labId: string;
  readonly fromUser: string;
  readonly toUser: string;
  readonly scope: readonly Capability[];
  readonly startsAt: string; // ISO-8601 UTC
  readonly endsAt: string; // ISO-8601 UTC
  readonly revokedAt?: string | null;
}

export interface RbacActor {
  readonly accountId: string;
  readonly labId: string;
  readonly role: PresetRole;
  readonly status: 'invited' | 'active' | 'suspended';
  readonly assignedBenches?: readonly string[];
  readonly assignedInstrumentIds?: readonly string[];
  readonly capabilityOverrides?: Readonly<Partial<Record<Capability, boolean>>>;
  readonly delegations?: readonly RoleDelegation[];
  readonly isPlatformAdmin?: boolean;
  readonly supportAccessEnabled?: boolean;
  readonly supportAccessExpiresAt?: string | null;
}

export interface RbacResource {
  readonly labId: string;
  readonly instrumentId?: string | null;
  readonly department?: string | null;
  readonly ticketSeverity?: 'low' | 'medium' | 'high' | 'critical' | null;
  readonly ticketRaisedBy?: string | null;
  readonly runPerformedBy?: string | null;
  readonly runVerdict?: 'accepted' | 'warning' | 'rejected' | 'blocked_repeat' | 'voided' | null;
  readonly targetRole?: PresetRole | null;
  readonly reportCategory?: 'inventory' | 'qc' | 'audit' | 'general' | null;
  readonly requisitionAction?: 'reorder' | 'create_submit' | 'validate_qty' | 'approve' | null;
  readonly readOnly?: boolean;
}

export interface RbacDecision {
  readonly allowed: boolean;
  readonly mode: PermissionMode;
  readonly requiresCountersign: boolean;
  readonly reason: string;
  readonly auditEventType?:
    | 'ACCESS_DENIED_CROSS_TENANT'
    | 'ACCESS_DENIED_CAPABILITY'
    | 'ACCESS_DENIED_SELF_VOID'
    | 'ACCESS_DENIED_ROLE_HIERARCHY';
}

export const ROLE_RANK: Readonly<Record<PresetRole, number>> = {
  platform_admin: 0, // Outside lab operational authority
  technician: 10,
  new_scientist: 20,
  inventory_officer: 25,
  scientist: 30,
  senior_scientist: 40,
  quality_manager: 50,
  deputy_director: 60,
  director: 70,
};

export const ROLE_LABELS: Readonly<Record<PresetRole, string>> = {
  platform_admin: 'Platform Admin',
  director: 'Laboratory Director',
  deputy_director: 'Deputy Director',
  quality_manager: 'Quality Manager',
  senior_scientist: 'Senior Medical Laboratory Scientist',
  scientist: 'Medical Laboratory Scientist',
  new_scientist: 'New Scientist / Intern',
  technician: 'Laboratory Technician',
  inventory_officer: 'Laboratory Inventory Officer',
};

/**
 * Default permission matrix matching `improvement.md` Section 3.5 exactly.
 * Directors may customize via `capabilityOverrides` or `role_definitions`.
 */
export const DEFAULT_ROLE_MATRIX: Readonly<
  Record<PresetRole, Readonly<Record<Capability, PermissionMode>>>
> = {
  platform_admin: {
    'qc.perform': 'deny',
    'qc.retry': 'deny',
    'qc.escalate': 'deny',
    'qc.void': 'deny',
    'qc.investigate': 'deny',
    'qc.close_ticket': 'deny',
    'qc.approve_critical': 'deny',
    'qc.review_weekly': 'deny',
    'calibration.record': 'deny',
    'calibration.countersign': 'deny',
    'equipment.manage': 'deny',
    'assay.manage': 'deny',
    'qc_policy.propose': 'deny',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'deny',
    'inventory.release_lot': 'deny',
    'inventory.adjust': 'deny',
    'inventory.requisition_create': 'deny',
    'inventory.requisition_approve': 'deny',
    'personnel.manage': 'deny',
    'audit.view': 'deny',
    'reports.export': 'deny',
    'settings.manage': 'deny',
  },
  technician: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'deny',
    'qc.investigate': 'deny',
    'qc.close_ticket': 'deny',
    'qc.approve_critical': 'deny',
    'qc.review_weekly': 'deny',
    'calibration.record': 'countersign_required',
    'calibration.countersign': 'deny',
    'equipment.manage': 'deny',
    'assay.manage': 'deny',
    'qc_policy.propose': 'deny',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'deny',
    'inventory.adjust': 'configurable',
    'inventory.requisition_create': 'reorder_only',
    'inventory.requisition_approve': 'deny',
    'personnel.manage': 'deny',
    'audit.view': 'deny',
    'reports.export': 'deny',
    'settings.manage': 'deny',
  },
  new_scientist: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'deny',
    'qc.investigate': 'deny',
    'qc.close_ticket': 'deny',
    'qc.approve_critical': 'deny',
    'qc.review_weekly': 'deny',
    'calibration.record': 'countersign_required',
    'calibration.countersign': 'deny',
    'equipment.manage': 'deny',
    'assay.manage': 'deny',
    'qc_policy.propose': 'deny',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'deny',
    'inventory.adjust': 'deny',
    'inventory.requisition_create': 'reorder_only',
    'inventory.requisition_approve': 'deny',
    'personnel.manage': 'deny',
    'audit.view': 'deny',
    'reports.export': 'deny',
    'settings.manage': 'deny',
  },
  inventory_officer: {
    'qc.perform': 'configurable',
    'qc.retry': 'deny',
    'qc.escalate': 'allow',
    'qc.void': 'deny',
    'qc.investigate': 'deny',
    'qc.close_ticket': 'deny',
    'qc.approve_critical': 'deny',
    'qc.review_weekly': 'deny',
    'calibration.record': 'deny',
    'calibration.countersign': 'deny',
    'equipment.manage': 'deny',
    'assay.manage': 'deny',
    'qc_policy.propose': 'deny',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'configurable',
    'inventory.adjust': 'allow',
    'inventory.requisition_create': 'allow',
    'inventory.requisition_approve': 'deny',
    'personnel.manage': 'deny',
    'audit.view': 'deny',
    'reports.export': 'inventory_only',
    'settings.manage': 'deny',
  },
  scientist: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'deny',
    'qc.investigate': 'allow',
    'qc.close_ticket': 'configurable',
    'qc.approve_critical': 'deny',
    'qc.review_weekly': 'deny',
    'calibration.record': 'allow',
    'calibration.countersign': 'allow',
    'equipment.manage': 'configurable',
    'assay.manage': 'deny',
    'qc_policy.propose': 'deny',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'allow',
    'inventory.adjust': 'configurable',
    'inventory.requisition_create': 'reorder_only',
    'inventory.requisition_approve': 'deny',
    'personnel.manage': 'deny',
    'audit.view': 'deny',
    'reports.export': 'allow',
    'settings.manage': 'deny',
  },
  senior_scientist: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'allow',
    'qc.investigate': 'allow',
    'qc.close_ticket': 'l1_only',
    'qc.approve_critical': 'configurable',
    'qc.review_weekly': 'view_only',
    'calibration.record': 'allow',
    'calibration.countersign': 'allow',
    'equipment.manage': 'allow',
    'assay.manage': 'allow',
    'qc_policy.propose': 'allow',
    'qc_policy.approve': 'deny',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'allow',
    'inventory.adjust': 'allow',
    'inventory.requisition_create': 'allow',
    'inventory.requisition_approve': 'validate_qty',
    'personnel.manage': 'configurable',
    'audit.view': 'deny',
    'reports.export': 'allow',
    'settings.manage': 'deny',
  },
  quality_manager: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'allow',
    'qc.investigate': 'allow',
    'qc.close_ticket': 'l1_only',
    'qc.approve_critical': 'allow',
    'qc.review_weekly': 'configurable',
    'calibration.record': 'allow',
    'calibration.countersign': 'allow',
    'equipment.manage': 'allow',
    'assay.manage': 'allow',
    'qc_policy.propose': 'allow',
    'qc_policy.approve': 'allow',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'allow',
    'inventory.adjust': 'allow',
    'inventory.requisition_create': 'allow',
    'inventory.requisition_approve': 'configurable',
    'personnel.manage': 'configurable',
    'audit.view': 'allow',
    'reports.export': 'allow',
    'settings.manage': 'configurable',
  },
  deputy_director: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'allow',
    'qc.investigate': 'allow',
    'qc.close_ticket': 'allow',
    'qc.approve_critical': 'allow',
    'qc.review_weekly': 'delegated',
    'calibration.record': 'allow',
    'calibration.countersign': 'allow',
    'equipment.manage': 'allow',
    'assay.manage': 'allow',
    'qc_policy.propose': 'allow',
    'qc_policy.approve': 'allow',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'allow',
    'inventory.adjust': 'allow',
    'inventory.requisition_create': 'allow',
    'inventory.requisition_approve': 'allow',
    'personnel.manage': 'up_to_qm',
    'audit.view': 'allow',
    'reports.export': 'allow',
    'settings.manage': 'allow',
  },
  director: {
    'qc.perform': 'allow',
    'qc.retry': 'allow',
    'qc.escalate': 'allow',
    'qc.void': 'allow',
    'qc.investigate': 'allow',
    'qc.close_ticket': 'allow',
    'qc.approve_critical': 'allow',
    'qc.review_weekly': 'allow',
    'calibration.record': 'allow',
    'calibration.countersign': 'allow',
    'equipment.manage': 'allow',
    'assay.manage': 'allow',
    'qc_policy.propose': 'allow',
    'qc_policy.approve': 'allow',
    'inventory.receive': 'allow',
    'inventory.release_lot': 'allow',
    'inventory.adjust': 'allow',
    'inventory.requisition_create': 'allow',
    'inventory.requisition_approve': 'allow',
    'personnel.manage': 'allow',
    'audit.view': 'allow',
    'reports.export': 'allow',
    'settings.manage': 'allow',
  },
};

export function isDelegationActive(
  delegations: readonly RoleDelegation[] | undefined,
  actorAccountId: string,
  labId: string,
  capability: Capability,
  nowIso: string = new Date().toISOString(),
): boolean {
  if (!delegations || delegations.length === 0) return false;
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) return false;

  return delegations.some((d) => {
    if (d.labId !== labId) return false;
    if (d.toUser !== actorAccountId) return false;
    if (d.revokedAt) return false;
    if (!d.scope.includes(capability)) return false;
    const startMs = Date.parse(d.startsAt);
    const endMs = Date.parse(d.endsAt);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
    return nowMs >= startMs && nowMs <= endMs;
  });
}

export function isWithinBenchScope(
  actor: RbacActor,
  instrumentId?: string | null,
  department?: string | null,
): boolean {
  if (
    actor.role === 'director' ||
    actor.role === 'deputy_director' ||
    actor.role === 'quality_manager' ||
    actor.role === 'inventory_officer'
  ) {
    return true;
  }

  const hasInstrumentScope =
    Array.isArray(actor.assignedInstrumentIds) && actor.assignedInstrumentIds.length > 0;
  const hasBenchScope =
    Array.isArray(actor.assignedBenches) && actor.assignedBenches.length > 0;

  if (!hasInstrumentScope && !hasBenchScope) {
    return true;
  }

  if (instrumentId && hasInstrumentScope) {
    if (actor.assignedInstrumentIds!.includes(instrumentId)) {
      return true;
    }
    return false;
  }

  if (department && hasBenchScope) {
    return actor.assignedBenches!.some(
      (b) => b.toLowerCase() === department.toLowerCase(),
    );
  }

  return true;
}

export function canManageTargetRole(actorRole: PresetRole, targetRole: PresetRole): boolean {
  if (targetRole === 'platform_admin') return false;
  if (actorRole === 'director') return true;
  if (actorRole === 'deputy_director') {
    return targetRole !== 'director' && targetRole !== 'deputy_director';
  }
  return false;
}

export function assertNotLastDirector(
  activeDirectorAccountIds: readonly string[],
  targetAccountId: string,
  nextRoleOrStatus: { role?: PresetRole; status?: 'invited' | 'active' | 'suspended' },
): { allowed: boolean; reason: string } {
  const isRemovingDirector =
    activeDirectorAccountIds.includes(targetAccountId) &&
    ((nextRoleOrStatus.role !== undefined && nextRoleOrStatus.role !== 'director') ||
      (nextRoleOrStatus.status !== undefined && nextRoleOrStatus.status !== 'active'));

  if (isRemovingDirector && activeDirectorAccountIds.length <= 1) {
    return {
      allowed: false,
      reason: 'The last active Laboratory Director cannot be demoted, suspended, or removed.',
    };
  }
  return { allowed: true, reason: 'Director count constraint satisfied.' };
}

export function checkSelfClosureWarning(
  ticketRaisedBy: string | null | undefined,
  actorAccountId: string,
  hasSecondReviewer: boolean,
): { warn: boolean; message: string | null } {
  if (ticketRaisedBy && ticketRaisedBy === actorAccountId && !hasSecondReviewer) {
    return {
      warn: true,
      message:
        'Soft governance warning: you raised this ticket and no second reviewer has commented or approved. Document justification before closing.',
    };
  }
  return { warn: false, message: null };
}

/**
 * Evaluates server-side authorization for any capability inside a tenant.
 */
export function can(
  actor: RbacActor,
  capability: Capability,
  resource: RbacResource,
  options?: { nowIso?: string },
): RbacDecision {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);

  // 1. Platform Admin opt-in read-only support access vs tenant boundary
  const supportActive =
    Boolean(actor.isPlatformAdmin) &&
    Boolean(actor.supportAccessEnabled) &&
    (!actor.supportAccessExpiresAt ||
      (!Number.isNaN(nowMs) && Date.parse(actor.supportAccessExpiresAt) > nowMs));

  if (actor.labId !== resource.labId) {
    if (supportActive && resource.readOnly) {
      return {
        allowed: true,
        mode: 'view_only',
        requiresCountersign: false,
        reason: 'Opt-in read-only Platform Admin support access active.',
      };
    }
    return {
      allowed: false,
      mode: 'deny',
      requiresCountersign: false,
      reason: `Cross-tenant access denied: actor belongs to '${actor.labId}', resource belongs to '${resource.labId}'.`,
      auditEventType: 'ACCESS_DENIED_CROSS_TENANT',
    };
  }

  // 2. Active membership requirement
  if (actor.status !== 'active') {
    return {
      allowed: false,
      mode: 'deny',
      requiresCountersign: false,
      reason: `Membership status is '${actor.status}'. Only active members can perform actions.`,
      auditEventType: 'ACCESS_DENIED_CAPABILITY',
    };
  }

  // 3. Hard separation-of-duty rules BEFORE checking role overrides
  if (capability === 'qc.void' && resource.runPerformedBy === actor.accountId) {
    if (resource.runVerdict === 'rejected' || resource.runVerdict === 'blocked_repeat' || !resource.runVerdict) {
      return {
        allowed: false,
        mode: 'deny',
        requiresCountersign: false,
        reason: 'You cannot void your own failed QC attempt. Ask another Senior Scientist or above.',
        auditEventType: 'ACCESS_DENIED_SELF_VOID',
      };
    }
  }

  if (capability === 'personnel.manage' && resource.targetRole) {
    if (actor.role === 'deputy_director' && !canManageTargetRole(actor.role, resource.targetRole)) {
      return {
        allowed: false,
        mode: 'deny',
        requiresCountersign: false,
        reason: `Deputy Directors cannot create, demote, or remove '${resource.targetRole}' accounts.`,
        auditEventType: 'ACCESS_DENIED_ROLE_HIERARCHY',
      };
    }
    if (actor.role === 'director' && resource.targetRole === 'platform_admin') {
      return {
        allowed: false,
        mode: 'deny',
        requiresCountersign: false,
        reason: 'Directors cannot assign the platform_admin role.',
        auditEventType: 'ACCESS_DENIED_ROLE_HIERARCHY',
      };
    }
  }

  // 4. Platform admin never mutates clinical QC records even inside matching labId
  if (actor.role === 'platform_admin') {
    return {
      allowed: false,
      mode: 'deny',
      requiresCountersign: false,
      reason: 'Platform Admin accounts are strictly separated from laboratory clinical operations.',
      auditEventType: 'ACCESS_DENIED_CAPABILITY',
    };
  }

  // 5. Bench / instrument scoping for bench-level roles
  if (
    (capability === 'qc.perform' || capability === 'qc.retry' || capability === 'calibration.record') &&
    !isWithinBenchScope(actor, resource.instrumentId, resource.department)
  ) {
    return {
      allowed: false,
      mode: 'deny',
      requiresCountersign: false,
      reason: 'Action is outside your assigned bench or instrument scope.',
      auditEventType: 'ACCESS_DENIED_CAPABILITY',
    };
  }

  // 6. Director-configurable explicit overrides (allow/deny)
  const override = actor.capabilityOverrides?.[capability];
  if (override === false) {
    return {
      allowed: false,
      mode: 'deny',
      requiresCountersign: false,
      reason: `Capability '${capability}' explicitly disabled for this account.`,
      auditEventType: 'ACCESS_DENIED_CAPABILITY',
    };
  }

  const baseMode = DEFAULT_ROLE_MATRIX[actor.role][capability];

  if (override === true) {
    const needsCountersign =
      capability === 'calibration.record' &&
      (actor.role === 'technician' || actor.role === 'new_scientist');
    return {
      allowed: true,
      mode: 'allow',
      requiresCountersign: needsCountersign,
      reason: `Capability '${capability}' explicitly enabled via custom override.`,
    };
  }

  // 7. Interpret base permission mode
  switch (baseMode) {
    case 'allow':
      return {
        allowed: true,
        mode: 'allow',
        requiresCountersign: false,
        reason: `Allowed for role '${actor.role}'.`,
      };

    case 'countersign_required':
      return {
        allowed: true,
        mode: 'countersign_required',
        requiresCountersign: true,
        reason: `Allowed for '${actor.role}' — sits as pending_review until a Scientist or above countersigns.`,
      };

    case 'l1_only':
      if (resource.ticketSeverity === 'critical') {
        return {
          allowed: false,
          mode: 'l1_only',
          requiresCountersign: false,
          reason: 'Critical tickets require verification and closure by a Quality Manager, Deputy Director, or Director.',
          auditEventType: 'ACCESS_DENIED_CAPABILITY',
        };
      }
      return {
        allowed: true,
        mode: 'l1_only',
        requiresCountersign: false,
        reason: `Allowed for '${actor.role}' on low, medium, and high severity tickets.`,
      };

    case 'delegated':
      if (isDelegationActive(actor.delegations, actor.accountId, resource.labId, capability, nowIso)) {
        return {
          allowed: true,
          mode: 'delegated',
          requiresCountersign: false,
          reason: `Allowed via active time-bounded Director delegation.`,
        };
      }
      return {
        allowed: false,
        mode: 'delegated',
        requiresCountersign: false,
        reason: `Requires active Director delegation for '${capability}'.`,
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };

    case 'reorder_only':
      if (resource.requisitionAction === 'reorder' || !resource.requisitionAction) {
        return {
          allowed: true,
          mode: 'reorder_only',
          requiresCountersign: false,
          reason: `Role '${actor.role}' may raise low-stock reorder requests.`,
        };
      }
      return {
        allowed: false,
        mode: 'reorder_only',
        requiresCountersign: false,
        reason: `Role '${actor.role}' can raise reorder requests only; Senior Scientist+ must create/submit formal requisitions.`,
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };

    case 'validate_qty':
      if (resource.requisitionAction === 'validate_qty') {
        return {
          allowed: true,
          mode: 'validate_qty',
          requiresCountersign: false,
          reason: `Senior Scientists may validate requisition quantities before Director approval.`,
        };
      }
      return {
        allowed: false,
        mode: 'validate_qty',
        requiresCountersign: false,
        reason: `Role '${actor.role}' may validate quantities only; Deputy Director or Director must approve.`,
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };

    case 'inventory_only':
      if (resource.reportCategory === 'inventory') {
        return {
          allowed: true,
          mode: 'inventory_only',
          requiresCountersign: false,
          reason: 'Inventory Officers may export inventory reports.',
        };
      }
      return {
        allowed: false,
        mode: 'inventory_only',
        requiresCountersign: false,
        reason: 'Inventory Officers may export inventory reports only.',
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };

    case 'up_to_qm':
      if (!resource.targetRole || canManageTargetRole(actor.role, resource.targetRole)) {
        return {
          allowed: true,
          mode: 'up_to_qm',
          requiresCountersign: false,
          reason: 'Deputy Director may manage roles up to Quality Manager / Senior Scientist.',
        };
      }
      return {
        allowed: false,
        mode: 'up_to_qm',
        requiresCountersign: false,
        reason: `Deputy Directors cannot assign or modify '${resource.targetRole}' accounts.`,
        auditEventType: 'ACCESS_DENIED_ROLE_HIERARCHY',
      };

    case 'view_only':
      if (resource.readOnly) {
        return {
          allowed: true,
          mode: 'view_only',
          requiresCountersign: false,
          reason: `View-only access permitted for '${actor.role}'.`,
        };
      }
      return {
        allowed: false,
        mode: 'view_only',
        requiresCountersign: false,
        reason: `Role '${actor.role}' has view-only access for '${capability}'.`,
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };

    case 'configurable':
    case 'deny':
    default:
      return {
        allowed: false,
        mode: baseMode,
        requiresCountersign: false,
        reason: `Role '${actor.role}' is not authorized for '${capability}'.`,
        auditEventType: 'ACCESS_DENIED_CAPABILITY',
      };
  }
}

export function getEffectiveCapabilities(
  actor: RbacActor,
  options?: { nowIso?: string },
): Capability[] {
  return CAPABILITIES.filter(
    (cap) => can(actor, cap, { labId: actor.labId }, options).allowed,
  );
}
