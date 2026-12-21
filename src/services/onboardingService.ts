import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import api, { route } from '@forge/api';
import {
  assertNotLastDirector,
  Capability,
  CAPABILITIES,
  PRESET_ROLES,
  PresetRole,
  RoleDelegation,
} from '../engine/rbac';
import { assertNoPhi } from '../engine/phiGuard';
import {
  appendAuditEntry,
  batchInsert,
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  OptimisticLockConflictError,
  queryRows,
  toMySqlDateTime,
} from '../storage/repo';
import {
  createScopedRepo,
  CrossTenantAccessError,
  loadActiveDelegationsForUser,
  ScopedActor,
  UnauthorizedActionError,
} from '../storage/scopedRepo';
import { hashSignoffPin, verifySignoffPinState } from './pinCrypto';

export type LabLifecycleStatus = 'invited' | 'onboarding' | 'live' | 'suspended' | 'archived';

export interface LabSettings {
  week_start_day: 'monday' | 'sunday' | 'saturday';
  qc_cutoff_time: string;
  default_max_retries: number;
  early_escalation_enabled: boolean;
  ticket_ack_minutes: number;
  review_due_days: number;
  alert_pct_1: number;
  alert_pct_2: number;
  alert_days: number;
  block_qc_without_calibration: boolean;
  require_recal_on_new_lot: boolean;
  require_cal_countersign: boolean;
  require_signoff_pin: boolean;
  require_dual_weekly_signoff: boolean;
  limit_est_min_points: number;
  limit_est_min_days: number;
  backdate_gate_hours: number;
}

export const DEFAULT_LAB_SETTINGS: LabSettings = {
  week_start_day: 'monday',
  qc_cutoff_time: '09:00',
  default_max_retries: 2,
  early_escalation_enabled: true,
  ticket_ack_minutes: 60,
  review_due_days: 3,
  alert_pct_1: 25,
  alert_pct_2: 10,
  alert_days: 7,
  block_qc_without_calibration: false,
  require_recal_on_new_lot: false,
  require_cal_countersign: true,
  require_signoff_pin: false,
  require_dual_weekly_signoff: false,
  limit_est_min_points: 20,
  limit_est_min_days: 10,
  backdate_gate_hours: 12,
};

export const LabSettingsSchema = z.object({
  week_start_day: z.enum(['monday', 'sunday', 'saturday']),
  qc_cutoff_time: z.string().regex(/^\d{2}:\d{2}$/),
  default_max_retries: z.number().int().min(0).max(5),
  early_escalation_enabled: z.boolean(),
  ticket_ack_minutes: z.number().int().min(5).max(1440),
  review_due_days: z.number().int().min(1).max(30),
  alert_pct_1: z.number().min(1).max(90),
  alert_pct_2: z.number().min(1).max(80),
  alert_days: z.number().int().min(1).max(90),
  block_qc_without_calibration: z.boolean(),
  require_recal_on_new_lot: z.boolean(),
  require_cal_countersign: z.boolean(),
  require_signoff_pin: z.boolean(),
  require_dual_weekly_signoff: z.boolean(),
  limit_est_min_points: z.number().int().min(5).max(100),
  limit_est_min_days: z.number().int().min(1).max(60),
  backdate_gate_hours: z.number().int().min(1).max(168),
});

export interface OnboardingStepState {
  completedSteps: number[];
  lastStep: number;
  notes?: Record<string, string>;
}

export interface LabRecord {
  id: string;
  name: string;
  slug: string;
  labCode: string | null;
  facilityCode: string | null;
  accreditationNo: string | null;
  accreditationStandard: string;
  address: string | null;
  country: string;
  timezone: string;
  contactEmail: string | null;
  contactPhone: string | null;
  labType: string;
  departments: string[];
  settings: LabSettings;
  onboardingState: OnboardingStepState;
  status: LabLifecycleStatus;
  plan: string;
  isDemo: boolean;
  supportAccessEnabled: boolean;
  supportAccessExpiresAt: string | null;
  registeredAt: string;
  version: number;
}

export interface LabMembershipRecord {
  id: string;
  labId: string;
  userId: string;
  displayName: string;
  designation: string | null;
  department: string | null;
  role: PresetRole;
  status: 'pending_approval' | 'invited' | 'active' | 'suspended';
  staffNo: string | null;
  registrationNo: string | null;
  assignedBenches: string[];
  assignedInstrumentIds: string[];
  capabilityOverrides: Partial<Record<Capability, boolean>>;
  invitedBy: string | null;
  lastActivityAt: string | null;
  version: number;
}

export const ONBOARDING_STEPS = [
  { step: 1, key: 'profile', title: 'Create laboratory profile' },
  { step: 2, key: 'personnel', title: 'Invite personnel' },
  { step: 3, key: 'roles', title: 'Assign roles, permissions & bench scopes' },
  { step: 4, key: 'departments', title: 'Configure departments' },
  { step: 5, key: 'equipment', title: 'Register equipment & QC schedule slots' },
  { step: 6, key: 'assays', title: 'Configure panels & assays' },
  { step: 7, key: 'controls', title: 'Register QC materials & target limits' },
  { step: 8, key: 'reagents', title: 'Register reagents, calibrators & batches' },
  { step: 9, key: 'policies', title: 'Configure QC rules, retries & alerts' },
  { step: 10, key: 'golive', title: 'Initial verification & Go Live' },
] as const;

function parseJson<T>(val: unknown, fallback: T): T {
  if (typeof val !== 'string' || !val) return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function mapLabRow(r: Record<string, unknown>): LabRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    labCode: r.lab_code ? String(r.lab_code) : null,
    facilityCode: r.facility_code ? String(r.facility_code) : null,
    accreditationNo: r.accreditation_no ? String(r.accreditation_no) : null,
    accreditationStandard: String(r.accreditation_standard ?? 'ISO 15189:2022'),
    address: r.address ? String(r.address) : null,
    country: String(r.country ?? 'US'),
    timezone: String(r.timezone ?? 'UTC'),
    contactEmail: r.contact_email ? String(r.contact_email) : null,
    contactPhone: r.contact_phone ? String(r.contact_phone) : null,
    labType: String(r.lab_type ?? 'Clinical Diagnostic'),
    departments: parseJson<string[]>(r.departments_json, ['Chemical Pathology']),
    settings: {
      ...DEFAULT_LAB_SETTINGS,
      ...parseJson<Partial<LabSettings>>(r.settings_json, {}),
    },
    onboardingState: parseJson<OnboardingStepState>(r.onboarding_state_json, {
      completedSteps: [],
      lastStep: 1,
    }),
    status: String(r.status ?? 'onboarding') as LabLifecycleStatus,
    plan: String(r.plan ?? 'standard'),
    isDemo: Boolean(Number(r.is_demo ?? 0)),
    supportAccessEnabled: Boolean(Number(r.support_access_enabled ?? 0)),
    supportAccessExpiresAt: fromNullableMySqlDateTime(r.support_access_expires_at),
    registeredAt: String(r.registered_at ?? ''),
    version: Number(r.version ?? 1),
  };
}

function mapMembershipRow(r: Record<string, unknown>): LabMembershipRecord {
  return {
    id: String(r.id),
    labId: String(r.lab_id),
    userId: String(r.user_id),
    displayName: String(r.display_name),
    designation: r.designation ? String(r.designation) : null,
    department: r.department ? String(r.department) : null,
    role: String(r.role) as PresetRole,
    status: String(r.status ?? 'active') as 'pending_approval' | 'invited' | 'active' | 'suspended',
    staffNo: r.staff_no ? String(r.staff_no) : null,
    registrationNo: r.registration_no ? String(r.registration_no) : null,
    assignedBenches: parseJson<string[]>(r.assigned_benches_json, []),
    assignedInstrumentIds: parseJson<string[]>(r.assigned_instrument_ids_json, []),
    capabilityOverrides: parseJson<Partial<Record<Capability, boolean>>>(
      r.capability_overrides_json,
      {},
    ),
    invitedBy: r.invited_by ? String(r.invited_by) : null,
    lastActivityAt: fromNullableMySqlDateTime(r.last_activity_at),
    version: Number(r.version ?? 1),
  };
}

export async function isPlatformAdmin(accountId: string): Promise<boolean> {
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT `id` FROM `platform_admins` WHERE `account_id` = ? AND `is_active` = 1 LIMIT 1',
    [accountId],
  );
  return rows.length > 0;
}

export async function resolveActorForLab(
  labId: string,
  accountId: string,
): Promise<ScopedActor> {
  const memberRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `lab_memberships` WHERE `lab_id` = ? AND `user_id` = ? LIMIT 1',
    [labId, accountId],
  );
  if (memberRows[0]) {
    const m = mapMembershipRow(memberRows[0]);
    const delegations = await loadActiveDelegationsForUser(labId, accountId);
    return {
      accountId: m.userId,
      labId: m.labId,
      role: m.role,
      status: m.status === 'pending_approval' ? 'invited' : m.status,
      displayName: m.displayName,
      assignedBenches: m.assignedBenches,
      assignedInstrumentIds: m.assignedInstrumentIds,
      capabilityOverrides: m.capabilityOverrides,
      delegations,
    };
  }

  const admin = await isPlatformAdmin(accountId);
  if (admin) {
    const lab = await getLabByIdRaw(labId);
    return {
      accountId,
      labId: 'platform',
      role: 'platform_admin',
      status: 'active',
      isPlatformAdmin: true,
      supportAccessEnabled: lab?.supportAccessEnabled ?? false,
      supportAccessExpiresAt: lab?.supportAccessExpiresAt ?? null,
    };
  }

  throw new CrossTenantAccessError(
    `Account '${accountId}' does not have membership in lab '${labId}'.`,
  );
}

export async function getLabByIdRaw(labId: string): Promise<LabRecord | null> {
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `labs` WHERE `id` = ? LIMIT 1',
    [labId],
  );
  return rows[0] ? mapLabRow(rows[0]) : null;
}

export async function listLabsForPlatformAdmin(actorAccountId: string): Promise<LabRecord[]> {
  if (!(await isPlatformAdmin(actorAccountId))) {
    throw new UnauthorizedActionError('Platform Admin privileges required to list all laboratories.');
  }
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `labs` ORDER BY `registered_at` DESC',
  );
  return rows.map(mapLabRow);
}

export async function createLabTenant(params: {
  actorAccountId: string;
  name: string;
  slug: string;
  country: string;
  timezone: string;
  directorAccountId: string;
  directorDisplayName: string;
  accreditationNo?: string | null;
  accreditationStandard?: string;
  address?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  labType?: string;
  departments?: string[];
  plan?: string;
}): Promise<{ lab: LabRecord; directorMembership: LabMembershipRecord }> {
  if (!(await isPlatformAdmin(params.actorAccountId))) {
    throw new UnauthorizedActionError('Only a Platform Admin can create new laboratory tenants.');
  }

  assertNoPhi({ name: params.name, slug: params.slug }, 'createLabTenant');
  const nowIso = normalizeSecondPrecisionIso(new Date());
  const nowSql = toMySqlDateTime(nowIso);
  const labId = randomUUID();
  const safeSlug = params.slug.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
  const departments = params.departments?.length ? params.departments : ['Chemical Pathology'];

  await batchInsert(
    'labs',
    [
      'id',
      'name',
      'slug',
      'facility_code',
      'accreditation_no',
      'accreditation_standard',
      'address',
      'country',
      'timezone',
      'contact_email',
      'contact_phone',
      'lab_type',
      'departments_json',
      'settings_json',
      'onboarding_state_json',
      'status',
      'plan',
      'support_access_enabled',
      'support_access_expires_at',
      'registered_at',
      'version',
      'created_at',
      'created_by',
      'updated_at',
    ],
    [
      [
        labId,
        params.name.trim(),
        safeSlug,
        safeSlug.toUpperCase().slice(0, 24),
        params.accreditationNo ?? null,
        params.accreditationStandard ?? 'ISO 15189:2022',
        params.address ?? null,
        params.country.trim(),
        params.timezone.trim(),
        params.contactEmail ?? null,
        params.contactPhone ?? null,
        params.labType ?? 'Clinical Diagnostic',
        JSON.stringify(departments),
        JSON.stringify(DEFAULT_LAB_SETTINGS),
        JSON.stringify({ completedSteps: [], lastStep: 1 }),
        'onboarding',
        params.plan ?? 'standard',
        0,
        null,
        nowSql,
        1,
        nowSql,
        params.actorAccountId,
        nowSql,
      ],
    ],
  );

  const memId = randomUUID();
  await batchInsert(
    'lab_memberships',
    [
      'id',
      'lab_id',
      'user_id',
      'display_name',
      'designation',
      'department',
      'role',
      'status',
      'staff_no',
      'registration_no',
      'assigned_benches_json',
      'assigned_instrument_ids_json',
      'capability_overrides_json',
      'invited_by',
      'last_activity_at',
      'version',
      'created_at',
      'created_by',
      'updated_at',
    ],
    [
      [
        memId,
        labId,
        params.directorAccountId,
        params.directorDisplayName.trim(),
        'Laboratory Director',
        'All Departments',
        'director',
        'active',
        null,
        null,
        JSON.stringify([]),
        JSON.stringify([]),
        JSON.stringify({}),
        params.actorAccountId,
        nowSql,
        1,
        nowSql,
        params.actorAccountId,
        nowSql,
      ],
    ],
  );

  // Redact contact email/phone/address from audit_ledger payload per Zero-PHI guard
  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: params.actorAccountId,
    eventType: 'LAB_TENANT_CREATED',
    entityRef: labId,
    payload: {
      labId,
      slug: safeSlug,
      country: params.country,
      timezone: params.timezone,
      directorAccountId: params.directorAccountId,
      hasContactEmail: Boolean(params.contactEmail),
      hasContactPhone: Boolean(params.contactPhone),
    },
  });

  const lab = (await getLabByIdRaw(labId))!;
  const directorMembership: LabMembershipRecord = {
    id: memId,
    labId,
    userId: params.directorAccountId,
    displayName: params.directorDisplayName.trim(),
    designation: 'Laboratory Director',
    department: 'All Departments',
    role: 'director',
    status: 'active',
    staffNo: null,
    registrationNo: null,
    assignedBenches: [],
    assignedInstrumentIds: [],
    capabilityOverrides: {},
    invitedBy: params.actorAccountId,
    lastActivityAt: nowIso,
    version: 1,
  };

  return { lab, directorMembership };
}

export async function updateLabStatus(params: {
  actorAccountId: string;
  labId: string;
  status: LabLifecycleStatus;
  reason?: string;
}): Promise<LabRecord> {
  if (!(await isPlatformAdmin(params.actorAccountId))) {
    throw new UnauthorizedActionError('Only a Platform Admin can change laboratory lifecycle status.');
  }
  const existing = await getLabByIdRaw(params.labId);
  if (!existing) throw new Error(`Lab '${params.labId}' not found.`);

  const nowSql = toMySqlDateTime(new Date());
  await executeDml(
    'UPDATE `labs` SET `status` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    [params.status, nowSql, params.labId, existing.version],
  );

  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: params.actorAccountId,
    eventType: 'LAB_STATUS_UPDATED',
    entityRef: params.labId,
    payload: { previousStatus: existing.status, newStatus: params.status, reason: params.reason ?? null },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function toggleSupportAccess(params: {
  labId: string;
  actor: ScopedActor;
  enabled: boolean;
  durationHours?: number;
}): Promise<LabRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('settings.manage');
  if (params.actor.role !== 'director') {
    throw new UnauthorizedActionError('Only the Laboratory Director can grant or revoke support access.');
  }
  const lab = await getLabByIdRaw(params.labId);
  if (!lab) throw new Error(`Lab '${params.labId}' not found.`);

  const expiresAt =
    params.enabled && params.durationHours
      ? new Date(Date.now() + params.durationHours * 3600_000).toISOString()
      : params.enabled
        ? new Date(Date.now() + 24 * 3600_000).toISOString()
        : null;

  const updateRes = await executeDml(
    'UPDATE `labs` SET `support_access_enabled` = ?, `support_access_expires_at` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    [
      params.enabled ? 1 : 0,
      expiresAt ? toMySqlDateTime(expiresAt) : null,
      toMySqlDateTime(new Date()),
      params.labId,
      lab.version,
    ],
  );
  if (updateRes.affectedRows === 0) {
    throw new OptimisticLockConflictError('labs', params.labId, lab.version);
  }

  await repo.audit({
    eventType: 'LAB_SUPPORT_ACCESS_CHANGED',
    entityRef: params.labId,
    payload: { enabled: params.enabled, expiresAt },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function updateLabProfile(params: {
  labId: string;
  actor: ScopedActor;
  patch: Partial<{
    name: string;
    facilityCode: string;
    accreditationNo: string;
    accreditationStandard: string;
    address: string;
    country: string;
    timezone: string;
    contactEmail: string;
    contactPhone: string;
    labType: string;
    departments: string[];
  }>;
}): Promise<LabRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('settings.manage');
  const existing = await getLabByIdRaw(params.labId);
  if (!existing) throw new Error(`Lab '${params.labId}' not found.`);

  const nowSql = toMySqlDateTime(new Date());
  const next = {
    name: params.patch.name?.trim() || existing.name,
    facilityCode: params.patch.facilityCode ?? existing.facilityCode,
    accreditationNo: params.patch.accreditationNo ?? existing.accreditationNo,
    accreditationStandard: params.patch.accreditationStandard ?? existing.accreditationStandard,
    address: params.patch.address ?? existing.address,
    country: params.patch.country ?? existing.country,
    timezone: params.patch.timezone ?? existing.timezone,
    contactEmail: params.patch.contactEmail ?? existing.contactEmail,
    contactPhone: params.patch.contactPhone ?? existing.contactPhone,
    labType: params.patch.labType ?? existing.labType,
    departments: params.patch.departments ?? existing.departments,
  };

  await executeDml(
    'UPDATE `labs` SET `name` = ?, `facility_code` = ?, `accreditation_no` = ?, `accreditation_standard` = ?, `address` = ?, `country` = ?, `timezone` = ?, `contact_email` = ?, `contact_phone` = ?, `lab_type` = ?, `departments_json` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    [
      next.name,
      next.facilityCode,
      next.accreditationNo,
      next.accreditationStandard,
      next.address,
      next.country,
      next.timezone,
      next.contactEmail,
      next.contactPhone,
      next.labType,
      JSON.stringify(next.departments),
      nowSql,
      params.labId,
      existing.version,
    ],
  );

  // Redact contact PII from audit ledger
  await repo.audit({
    eventType: 'LAB_PROFILE_UPDATED',
    entityRef: params.labId,
    payload: {
      nameUpdated: params.patch.name !== undefined,
      addressUpdated: params.patch.address !== undefined,
      contactEmailUpdated: params.patch.contactEmail !== undefined,
      contactPhoneUpdated: params.patch.contactPhone !== undefined,
      timezone: next.timezone,
      departmentCount: next.departments.length,
    },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function updateLabSettings(params: {
  labId: string;
  actor: ScopedActor;
  settings: Partial<LabSettings>;
}): Promise<LabRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('settings.manage');
  const existing = await getLabByIdRaw(params.labId);
  if (!existing) throw new Error(`Lab '${params.labId}' not found.`);

  const merged = LabSettingsSchema.parse({ ...existing.settings, ...params.settings });
  await executeDml(
    'UPDATE `labs` SET `settings_json` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    [JSON.stringify(merged), toMySqlDateTime(new Date()), params.labId, existing.version],
  );

  await repo.audit({
    eventType: 'LAB_SETTINGS_UPDATED',
    entityRef: params.labId,
    payload: {
      defaultMaxRetries: merged.default_max_retries,
      ticketAckMinutes: merged.ticket_ack_minutes,
      reviewDueDays: merged.review_due_days,
      requireSignoffPin: merged.require_signoff_pin,
      blockQcWithoutCalibration: merged.block_qc_without_calibration,
    },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function saveOnboardingStep(params: {
  labId: string;
  actor: ScopedActor;
  step: number;
  completed: boolean;
}): Promise<LabRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('settings.manage');
  const existing = await getLabByIdRaw(params.labId);
  if (!existing) throw new Error(`Lab '${params.labId}' not found.`);

  const stepSet = new Set(existing.onboardingState.completedSteps);
  if (params.completed) {
    stepSet.add(params.step);
  } else {
    stepSet.delete(params.step);
  }
  const nextState: OnboardingStepState = {
    completedSteps: Array.from(stepSet).sort((a, b) => a - b),
    lastStep: params.step,
  };

  await executeDml(
    'UPDATE `labs` SET `onboarding_state_json` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    [JSON.stringify(nextState), toMySqlDateTime(new Date()), params.labId, existing.version],
  );

  await repo.audit({
    eventType: 'ONBOARDING_STEP_SAVED',
    entityRef: `${params.labId}:step-${params.step}`,
    payload: { step: params.step, completed: params.completed, totalCompleted: nextState.completedSteps.length },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function goLiveLab(params: {
  labId: string;
  actor: ScopedActor;
}): Promise<LabRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('settings.manage');
  const existing = await getLabByIdRaw(params.labId);
  if (!existing) throw new Error(`Lab '${params.labId}' not found.`);

  const requiredSteps = [1, 2, 3, 4, 5, 6];
  const missing = requiredSteps.filter((s) => !existing.onboardingState.completedSteps.includes(s));
  if (missing.length > 0) {
    throw new Error(`Cannot go live yet. Complete onboarding steps: ${missing.join(', ')}.`);
  }

  const nextState: OnboardingStepState = {
    completedSteps: Array.from(new Set([...existing.onboardingState.completedSteps, 10])).sort(
      (a, b) => a - b,
    ),
    lastStep: 10,
  };

  await executeDml(
    'UPDATE `labs` SET `status` = ?, `onboarding_state_json` = ?, `updated_at` = ?, `version` = `version` + 1 WHERE `id` = ? AND `version` = ?',
    ['live', JSON.stringify(nextState), toMySqlDateTime(new Date()), params.labId, existing.version],
  );

  await repo.audit({
    eventType: 'LAB_WENT_LIVE',
    entityRef: params.labId,
    payload: { previousStatus: existing.status, newStatus: 'live' },
  });

  return (await getLabByIdRaw(params.labId))!;
}

export async function listPersonnel(labId: string, actor: ScopedActor): Promise<LabMembershipRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('lab_memberships', undefined, [], '`display_name` ASC');
  return rows.map(mapMembershipRow);
}

export async function invitePersonnel(params: {
  labId: string;
  actor: ScopedActor;
  userId: string;
  displayName: string;
  role: PresetRole;
  designation?: string;
  department?: string;
  assignedBenches?: string[];
  assignedInstrumentIds?: string[];
  capabilityOverrides?: Partial<Record<Capability, boolean>>;
}): Promise<LabMembershipRecord> {
  if (!PRESET_ROLES.includes(params.role)) {
    throw new Error(`Unsupported role '${params.role}'.`);
  }
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('personnel.manage', { targetRole: params.role });
  assertNoPhi({ displayName: params.displayName }, 'invitePersonnel');

  const id = randomUUID();
  const nowIso = normalizeSecondPrecisionIso(new Date());
  const nowSql = toMySqlDateTime(nowIso);

  await repo.insertByLab(
    'lab_memberships',
    [
      'id',
      'lab_id',
      'user_id',
      'display_name',
      'designation',
      'department',
      'role',
      'status',
      'staff_no',
      'registration_no',
      'assigned_benches_json',
      'assigned_instrument_ids_json',
      'capability_overrides_json',
      'invited_by',
      'last_activity_at',
      'version',
      'created_at',
      'created_by',
      'updated_at',
    ],
    [
      id,
      params.labId,
      params.userId.trim(),
      params.displayName.trim(),
      params.designation ?? null,
      params.department ?? 'Chemical Pathology',
      params.role,
      'active',
      null,
      null,
      JSON.stringify(params.assignedBenches ?? []),
      JSON.stringify(params.assignedInstrumentIds ?? []),
      JSON.stringify(params.capabilityOverrides ?? {}),
      params.actor.accountId,
      null,
      1,
      nowSql,
      params.actor.accountId,
      nowSql,
    ],
  );

  await repo.audit({
    eventType: 'PERSONNEL_INVITED',
    entityRef: id,
    payload: { targetAccountId: params.userId, role: params.role, department: params.department ?? 'Chemical Pathology' },
  });

  return {
    id,
    labId: params.labId,
    userId: params.userId.trim(),
    displayName: params.displayName.trim(),
    designation: params.designation ?? null,
    department: params.department ?? 'Chemical Pathology',
    role: params.role,
    status: 'active',
    staffNo: null,
    registrationNo: null,
    assignedBenches: params.assignedBenches ?? [],
    assignedInstrumentIds: params.assignedInstrumentIds ?? [],
    capabilityOverrides: params.capabilityOverrides ?? {},
    invitedBy: params.actor.accountId,
    lastActivityAt: null,
    version: 1,
  };
}

export async function updateMembership(params: {
  labId: string;
  actor: ScopedActor;
  membershipId: string;
  patch: Partial<{
    role: PresetRole;
    status: 'invited' | 'active' | 'suspended';
    department: string;
    designation: string;
    assignedBenches: string[];
    assignedInstrumentIds: string[];
    capabilityOverrides: Partial<Record<Capability, boolean>>;
  }>;
}): Promise<LabMembershipRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('lab_memberships', '`id` = ?', [params.membershipId]);
  if (!rows[0]) throw new Error(`Membership '${params.membershipId}' not found.`);
  const existing = mapMembershipRow(rows[0]);

  const targetRole = params.patch.role ?? existing.role;
  await repo.requireCapability('personnel.manage', { targetRole });
  if (existing.role === 'director' && params.actor.role === 'deputy_director') {
    throw new UnauthorizedActionError('Deputy Directors cannot demote or suspend Directors.');
  }

  // Last-Director protection
  const allMembers = await listPersonnel(params.labId, params.actor);
  const activeDirectors = allMembers
    .filter((m) => m.role === 'director' && m.status === 'active')
    .map((m) => m.userId);
  const check = assertNotLastDirector(activeDirectors, existing.userId, {
    role: params.patch.role,
    status: params.patch.status,
  });
  if (!check.allowed) {
    throw new UnauthorizedActionError(check.reason);
  }

  const next: LabMembershipRecord = {
    ...existing,
    role: targetRole,
    status: params.patch.status ?? existing.status,
    department: params.patch.department ?? existing.department,
    designation: params.patch.designation ?? existing.designation,
    assignedBenches: params.patch.assignedBenches ?? existing.assignedBenches,
    assignedInstrumentIds: params.patch.assignedInstrumentIds ?? existing.assignedInstrumentIds,
    capabilityOverrides: params.patch.capabilityOverrides ?? existing.capabilityOverrides,
  };

  await repo.updateByIdAndLab(
    'lab_memberships',
    existing.id,
    '`role` = ?, `status` = ?, `department` = ?, `designation` = ?, `assigned_benches_json` = ?, `assigned_instrument_ids_json` = ?, `capability_overrides_json` = ?, `updated_at` = ?',
    [
      next.role,
      next.status,
      next.department,
      next.designation,
      JSON.stringify(next.assignedBenches),
      JSON.stringify(next.assignedInstrumentIds),
      JSON.stringify(next.capabilityOverrides),
      toMySqlDateTime(new Date()),
    ],
    existing.version,
  );

  await repo.audit({
    eventType: 'PERSONNEL_ROLE_UPDATED',
    entityRef: existing.id,
    payload: {
      targetAccountId: existing.userId,
      previousRole: existing.role,
      newRole: next.role,
      previousStatus: existing.status,
      newStatus: next.status,
    },
  });

  return { ...next, version: existing.version + 1 };
}

export async function createDelegation(params: {
  labId: string;
  actor: ScopedActor;
  toUser: string;
  scope: Capability[];
  startsAt: string;
  endsAt: string;
  reason?: string;
}): Promise<RoleDelegation> {
  const repo = createScopedRepo(params.labId, params.actor);
  if (params.actor.role !== 'director') {
    throw new UnauthorizedActionError('Only a Laboratory Director can create authority delegations.');
  }
  const validScope = params.scope.filter((c) => CAPABILITIES.includes(c));
  if (validScope.length === 0) throw new Error('At least one valid capability is required for delegation.');

  const id = randomUUID();
  const nowSql = toMySqlDateTime(new Date());
  await repo.insertByLab(
    'role_delegations',
    ['id', 'lab_id', 'from_user', 'to_user', 'scope_json', 'starts_at', 'ends_at', 'revoked_at', 'reason', 'created_at', 'created_by'],
    [
      id,
      params.labId,
      params.actor.accountId,
      params.toUser,
      JSON.stringify(validScope),
      toMySqlDateTime(params.startsAt),
      toMySqlDateTime(params.endsAt),
      null,
      params.reason ?? null,
      nowSql,
      params.actor.accountId,
    ],
  );

  await repo.audit({
    eventType: 'DELEGATION_CREATED',
    entityRef: id,
    payload: { toUser: params.toUser, scope: validScope, startsAt: params.startsAt, endsAt: params.endsAt },
  });

  return {
    id,
    labId: params.labId,
    fromUser: params.actor.accountId,
    toUser: params.toUser,
    scope: validScope,
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    revokedAt: null,
  };
}

export async function revokeDelegation(params: {
  labId: string;
  actor: ScopedActor;
  delegationId: string;
}): Promise<void> {
  const repo = createScopedRepo(params.labId, params.actor);
  if (params.actor.role !== 'director') {
    throw new UnauthorizedActionError('Only a Laboratory Director can revoke delegations.');
  }
  await repo.updateByIdAndLab(
    'role_delegations',
    params.delegationId,
    '`revoked_at` = ?',
    [toMySqlDateTime(new Date())],
  );
  await repo.audit({
    eventType: 'DELEGATION_REVOKED',
    entityRef: params.delegationId,
    payload: { delegationId: params.delegationId },
  });
}

export async function setSignoffPin(params: {
  labId: string;
  actor: ScopedActor;
  pin: string;
}): Promise<{ configured: true }> {
  const repo = createScopedRepo(params.labId, params.actor);
  const { pinHash, pinSalt } = hashSignoffPin(params.pin);
  const nowSql = toMySqlDateTime(new Date());
  const existing = await repo.selectByLab<Record<string, unknown>>(
    'user_signoff_pins',
    '`account_id` = ?',
    [params.actor.accountId],
  );

  if (existing[0]) {
    await executeDml(
      'UPDATE `user_signoff_pins` SET `pin_hash` = ?, `pin_salt` = ?, `failed_attempts` = 0, `locked_until` = NULL, `updated_at` = ? WHERE `lab_id` = ? AND `account_id` = ?',
      [pinHash, pinSalt, nowSql, params.labId, params.actor.accountId],
    );
  } else {
    await repo.insertByLab(
      'user_signoff_pins',
      ['id', 'lab_id', 'account_id', 'pin_hash', 'pin_salt', 'failed_attempts', 'locked_until', 'created_at', 'updated_at'],
      [randomUUID(), params.labId, params.actor.accountId, pinHash, pinSalt, 0, null, nowSql, nowSql],
    );
  }

  await repo.audit({
    eventType: 'SIGNOFF_PIN_CONFIGURED',
    entityRef: params.actor.accountId,
    payload: { configured: true },
  });

  return { configured: true };
}

export async function verifyUserSignoffPin(params: {
  labId: string;
  actor: ScopedActor;
  pin: string;
}): Promise<{ verified: boolean; locked: boolean; message: string }> {
  const repo = createScopedRepo(params.labId, params.actor);
  const rows = await repo.selectByLab<Record<string, unknown>>(
    'user_signoff_pins',
    '`account_id` = ?',
    [params.actor.accountId],
  );
  if (!rows[0]) {
    return {
      verified: false,
      locked: false,
      message: 'No Lab Sign-Off PIN is configured for this account. Set one in People & Settings.',
    };
  }
  const res = verifySignoffPinState(params.pin, {
    pinHash: String(rows[0].pin_hash),
    pinSalt: String(rows[0].pin_salt),
    failedAttempts: Number(rows[0].failed_attempts ?? 0),
    lockedUntil: fromNullableMySqlDateTime(rows[0].locked_until),
  });

  await executeDml(
    'UPDATE `user_signoff_pins` SET `failed_attempts` = ?, `locked_until` = ?, `updated_at` = ? WHERE `lab_id` = ? AND `account_id` = ?',
    [
      res.failedAttempts,
      res.lockedUntil ? toMySqlDateTime(res.lockedUntil) : null,
      toMySqlDateTime(new Date()),
      params.labId,
      params.actor.accountId,
    ],
  );

  if (!res.verified) {
    await repo.audit({
      eventType: res.locked ? 'SIGNOFF_PIN_LOCKED' : 'SIGNOFF_PIN_FAILED',
      entityRef: params.actor.accountId,
      payload: { failedAttempts: res.failedAttempts, locked: res.locked },
    });
  }

  return { verified: res.verified, locked: res.locked, message: res.message };
}

export async function searchJiraUsers(
  query: string,
): Promise<Array<{ accountId: string; displayName: string }>> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/user/search?query=${encodeURIComponent(q)}&maxResults=10`);
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{ accountId?: string; displayName?: string; accountType?: string }>;
    return data
      .filter((u) => u.accountId && u.displayName && u.accountType !== 'app')
      .map((u) => ({ accountId: u.accountId!, displayName: u.displayName! }));
  } catch {
    return [];
  }
}
