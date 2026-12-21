import { describe, expect, it } from 'vitest';
import {
  assertNotLastDirector,
  can,
  CAPABILITIES,
  checkSelfClosureWarning,
  DEFAULT_ROLE_MATRIX,
  getEffectiveCapabilities,
  PRESET_ROLES,
  PresetRole,
  RbacActor,
} from '../../src/engine/rbac';

const LAB_A = 'lab-a';
const LAB_B = 'lab-b';

function actorFor(role: PresetRole, overrides: Partial<RbacActor> = {}): RbacActor {
  return {
    accountId: `acc-${role}`,
    labId: LAB_A,
    role,
    status: 'active',
    ...overrides,
  };
}

describe('RBAC Engine — Full 23 × 9 Matrix & Invariants (src/engine/rbac.ts)', () => {
  it('defines all 9 preset roles and 23 granular capabilities', () => {
    expect(PRESET_ROLES).toHaveLength(9);
    expect(CAPABILITIES).toHaveLength(23);
  });

  it('matches every row × role cell of Section 3.5 default permission matrix', () => {
    for (const role of PRESET_ROLES) {
      for (const cap of CAPABILITIES) {
        const mode = DEFAULT_ROLE_MATRIX[role][cap];
        const decision = can(actorFor(role), cap, { labId: LAB_A });

        if (mode === 'allow' || mode === 'countersign_required' || mode === 'l1_only' || mode === 'reorder_only' || mode === 'up_to_qm') {
          expect(decision.allowed, `${role} -> ${cap} (${mode})`).toBe(true);
        } else {
          expect(decision.allowed, `${role} -> ${cap} (${mode})`).toBe(false);
        }

        if (mode === 'countersign_required') {
          expect(decision.requiresCountersign).toBe(true);
        }
      }
    }
  });

  it('enforces strict tenant isolation and opt-in read-only platform support access', () => {
    const dirA = actorFor('director');
    const cross = can(dirA, 'qc.perform', { labId: LAB_B });
    expect(cross.allowed).toBe(false);
    expect(cross.auditEventType).toBe('ACCESS_DENIED_CROSS_TENANT');

    // Platform Admin without opt-in support cannot read Lab B
    const adminNoOpt = actorFor('platform_admin', {
      labId: 'platform',
      isPlatformAdmin: true,
      supportAccessEnabled: false,
    });
    expect(can(adminNoOpt, 'audit.view', { labId: LAB_B, readOnly: true }).allowed).toBe(false);

    // Platform Admin with active opt-in gets read-only only
    const adminOpt = actorFor('platform_admin', {
      labId: 'platform',
      isPlatformAdmin: true,
      supportAccessEnabled: true,
      supportAccessExpiresAt: '2099-01-01T00:00:00Z',
    });
    expect(can(adminOpt, 'audit.view', { labId: LAB_B, readOnly: true }).allowed).toBe(true);
    expect(can(adminOpt, 'qc.perform', { labId: LAB_B, readOnly: false }).allowed).toBe(false);

    // Expired opt-in is denied
    const adminExpired = actorFor('platform_admin', {
      labId: 'platform',
      isPlatformAdmin: true,
      supportAccessEnabled: true,
      supportAccessExpiresAt: '2020-01-01T00:00:00Z',
    });
    expect(can(adminExpired, 'audit.view', { labId: LAB_B, readOnly: true }).allowed).toBe(false);
  });

  it('blocks suspended or invited users from all capabilities', () => {
    expect(can(actorFor('director', { status: 'suspended' }), 'qc.perform', { labId: LAB_A }).allowed).toBe(false);
    expect(can(actorFor('scientist', { status: 'invited' }), 'qc.perform', { labId: LAB_A }).allowed).toBe(false);
  });

  it('blocks Technicians and New Scientists from approving requisitions or releasing lots', () => {
    for (const role of ['technician', 'new_scientist'] as const) {
      expect(can(actorFor(role), 'inventory.requisition_approve', { labId: LAB_A }).allowed).toBe(false);
      expect(can(actorFor(role), 'inventory.release_lot', { labId: LAB_A }).allowed).toBe(false);
      expect(
        can(actorFor(role), 'inventory.requisition_create', {
          labId: LAB_A,
          requisitionAction: 'create_submit',
        }).allowed,
      ).toBe(false);
      expect(
        can(actorFor(role), 'inventory.requisition_create', {
          labId: LAB_A,
          requisitionAction: 'reorder',
        }).allowed,
      ).toBe(true);
    }
  });

  it('enforces self-void ban on failed QC attempts even for Director', () => {
    const dir = actorFor('director');
    const selfVoid = can(dir, 'qc.void', {
      labId: LAB_A,
      runPerformedBy: dir.accountId,
      runVerdict: 'rejected',
    });
    expect(selfVoid.allowed).toBe(false);
    expect(selfVoid.auditEventType).toBe('ACCESS_DENIED_SELF_VOID');

    // Allowed when voiding someone else's failed attempt
    expect(
      can(dir, 'qc.void', {
        labId: LAB_A,
        runPerformedBy: 'other-user',
        runVerdict: 'rejected',
      }).allowed,
    ).toBe(true);
  });

  it('enforces L1-only ticket closing for Senior Scientist & Quality Manager', () => {
    for (const role of ['senior_scientist', 'quality_manager'] as const) {
      expect(
        can(actorFor(role), 'qc.close_ticket', { labId: LAB_A, ticketSeverity: 'high' }).allowed,
      ).toBe(true);
      expect(
        can(actorFor(role), 'qc.close_ticket', { labId: LAB_A, ticketSeverity: 'critical' }).allowed,
      ).toBe(false);
    }
    expect(
      can(actorFor('director'), 'qc.close_ticket', { labId: LAB_A, ticketSeverity: 'critical' }).allowed,
    ).toBe(true);
  });

  it('enforces Deputy Director hierarchy and last-Director protection', () => {
    const deputy = actorFor('deputy_director');
    expect(
      can(deputy, 'personnel.manage', { labId: LAB_A, targetRole: 'director' }).allowed,
    ).toBe(false);
    expect(
      can(deputy, 'personnel.manage', { labId: LAB_A, targetRole: 'deputy_director' }).allowed,
    ).toBe(false);
    expect(
      can(deputy, 'personnel.manage', { labId: LAB_A, targetRole: 'senior_scientist' }).allowed,
    ).toBe(true);

    expect(
      assertNotLastDirector(['dir-1'], 'dir-1', { role: 'deputy_director' }).allowed,
    ).toBe(false);
    expect(
      assertNotLastDirector(['dir-1'], 'dir-1', { status: 'suspended' }).allowed,
    ).toBe(false);
    expect(
      assertNotLastDirector(['dir-1', 'dir-2'], 'dir-1', { role: 'deputy_director' }).allowed,
    ).toBe(true);
  });

  it('supports time-bounded Director delegation for Deputy Director weekly sign-off', () => {
    const deputy = actorFor('deputy_director', {
      delegations: [
        {
          id: 'del-1',
          labId: LAB_A,
          fromUser: 'dir-1',
          toUser: 'acc-deputy_director',
          scope: ['qc.review_weekly'],
          startsAt: '2026-12-20T00:00:00Z',
          endsAt: '2026-12-27T23:59:59Z',
        },
      ],
    });
    expect(
      can(deputy, 'qc.review_weekly', { labId: LAB_A }, { nowIso: '2026-12-21T10:00:00Z' }).allowed,
    ).toBe(true);
    expect(
      can(deputy, 'qc.review_weekly', { labId: LAB_A }, { nowIso: '2026-12-29T10:00:00Z' }).allowed,
    ).toBe(false);
  });

  it('enforces validate_qty, inventory_only export, bench scoping, overrides, and self-closure soft warning', () => {
    expect(
      can(actorFor('senior_scientist'), 'inventory.requisition_approve', {
        labId: LAB_A,
        requisitionAction: 'validate_qty',
      }).allowed,
    ).toBe(true);
    expect(
      can(actorFor('senior_scientist'), 'inventory.requisition_approve', {
        labId: LAB_A,
        requisitionAction: 'approve',
      }).allowed,
    ).toBe(false);

    expect(
      can(actorFor('inventory_officer'), 'reports.export', {
        labId: LAB_A,
        reportCategory: 'inventory',
      }).allowed,
    ).toBe(true);
    expect(
      can(actorFor('inventory_officer'), 'reports.export', {
        labId: LAB_A,
        reportCategory: 'qc',
      }).allowed,
    ).toBe(false);

    const scopedSci = actorFor('scientist', {
      assignedInstrumentIds: ['inst-selectra'],
      assignedBenches: ['Chemical Pathology'],
    });
    expect(
      can(scopedSci, 'qc.perform', { labId: LAB_A, instrumentId: 'inst-selectra' }).allowed,
    ).toBe(true);
    expect(
      can(scopedSci, 'qc.perform', { labId: LAB_A, instrumentId: 'inst-autobio' }).allowed,
    ).toBe(false);

    const customTech = actorFor('technician', {
      capabilityOverrides: { 'inventory.adjust': true, 'qc.perform': false },
    });
    expect(can(customTech, 'inventory.adjust', { labId: LAB_A }).allowed).toBe(true);
    expect(can(customTech, 'qc.perform', { labId: LAB_A }).allowed).toBe(false);

    const warn = checkSelfClosureWarning('u-1', 'u-1', false);
    expect(warn.warn).toBe(true);
    expect(checkSelfClosureWarning('u-1', 'u-1', true).warn).toBe(false);

    expect(getEffectiveCapabilities(actorFor('director')).length).toBe(23);
    expect(getEffectiveCapabilities(actorFor('platform_admin')).length).toBe(0);
  });
});
