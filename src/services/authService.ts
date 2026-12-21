import { randomUUID } from 'node:crypto';
import {
  canManageTargetRole,
  Capability,
  getEffectiveCapabilities,
  PRESET_ROLES,
  PresetRole,
  ROLE_LABELS,
} from '../engine/rbac';
import {
  appendAuditEntry,
  batchInsert,
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  queryRows,
  toMySqlDateTime,
} from '../storage/repo';
import {
  createScopedRepo,
  loadActiveDelegationsForUser,
  ScopedActor,
  UnauthorizedActionError,
} from '../storage/scopedRepo';
import {
  extractInviteToken,
  generateLabCode,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  INVITE_TTL_MS,
  SESSION_TTL_MS,
  validateEmailFormat,
  verifyPasswordState,
} from './authCrypto';
import { DEFAULT_LAB_SETTINGS } from './onboardingService';

export class UnauthenticatedError extends Error {
  readonly code = 'UNAUTHENTICATED' as const;
  readonly statusCode = 401 as const;

  constructor(message = 'Please sign in to access your laboratory workspace.') {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

export interface SessionPayload {
  readonly sessionId: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly labId: string;
  readonly labName: string;
  readonly labCode: string | null;
  readonly labStatus: string;
  readonly role: PresetRole;
  readonly roleLabel: string;
  readonly capabilities: Capability[];
  readonly isLabAdmin: boolean;
  readonly isPlatformAdmin: boolean;
  readonly expiresAt: string;
}

export interface VerifiedSessionContext {
  readonly session: SessionPayload;
  readonly actor: ScopedActor;
}

export interface PendingApprovalItem {
  readonly membershipId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly department: string | null;
  readonly designation: string | null;
  readonly role: PresetRole;
  readonly status: string;
  readonly createdAt: string;
}

export interface LabInviteItem {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly intendedRole: PresetRole;
  readonly department: string;
  readonly status: string;
  readonly isPasswordReset: boolean;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly createdAt: string;
}

export interface OperatorProfile {
  readonly userId: string;
  readonly displayName: string;
  readonly role: PresetRole;
  readonly roleLabel: string;
  readonly designation: string | null;
}

function parseJson<T>(val: unknown, fallback: T): T {
  if (typeof val !== 'string' || !val) return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function buildLabSlug(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const suffix = randomUUID().slice(0, 6);
  return `${base || 'lab'}-${suffix}`;
}

async function allocateUniqueLabCode(): Promise<string> {
  for (let i = 0; i < 6; i += 1) {
    const candidate = generateLabCode();
    const existing = await queryRows<{ id: string }>(
      'SELECT `id` FROM `labs` WHERE `lab_code` = ? LIMIT 1',
      [candidate],
    );
    if (existing.length === 0) return candidate;
  }
  return `LV-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

async function createSessionRow(params: {
  userId: string;
  labId: string;
  forgeAccountId?: string | null;
}): Promise<{ sessionId: string; sessionToken: string; expiresAt: string }> {
  const sessionId = randomUUID();
  const sessionToken = generateOpaqueToken();
  const tokenHash = hashToken(sessionToken);
  const nowIso = normalizeSecondPrecisionIso(new Date());
  const nowSql = toMySqlDateTime(nowIso);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  await batchInsert(
    'auth_sessions',
    [
      'id',
      'token_hash',
      'user_id',
      'lab_id',
      'forge_account_id',
      'expires_at',
      'revoked_at',
      'last_seen_at',
      'created_at',
    ],
    [
      [
        sessionId,
        tokenHash,
        params.userId,
        params.labId,
        params.forgeAccountId ?? null,
        toMySqlDateTime(expiresAt),
        null,
        nowSql,
        nowSql,
      ],
    ],
  );

  return { sessionId, sessionToken, expiresAt };
}

function buildSessionPayload(params: {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  labId: string;
  labName: string;
  labCode: string | null;
  labStatus: string;
  role: PresetRole;
  capabilities: Capability[];
  isPlatformAdmin: boolean;
  expiresAt: string;
}): SessionPayload {
  const isLabAdmin =
    params.role === 'director' ||
    params.role === 'deputy_director' ||
    params.capabilities.includes('personnel.manage');
  return {
    sessionId: params.sessionId,
    userId: params.userId,
    email: params.email,
    displayName: params.displayName,
    labId: params.labId,
    labName: params.labName,
    labCode: params.labCode,
    labStatus: params.labStatus,
    role: params.role,
    roleLabel: ROLE_LABELS[params.role] ?? params.role,
    capabilities: params.capabilities,
    isLabAdmin,
    isPlatformAdmin: params.isPlatformAdmin,
    expiresAt: params.expiresAt,
  };
}

export async function verifySession(
  rawSessionToken: string | null | undefined,
): Promise<VerifiedSessionContext> {
  if (!rawSessionToken || typeof rawSessionToken !== 'string' || rawSessionToken.trim().length < 16) {
    throw new UnauthenticatedError();
  }

  const tokenHash = hashToken(rawSessionToken);
  const sessionRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `auth_sessions` WHERE `token_hash` = ? LIMIT 1',
    [tokenHash],
  );
  const s = sessionRows[0];
  if (!s || s.revoked_at) {
    throw new UnauthenticatedError('Your session has expired or was signed out. Please sign in again.');
  }

  const expiresAtIso = fromNullableMySqlDateTime(s.expires_at);
  if (!expiresAtIso || Date.parse(expiresAtIso) <= Date.now()) {
    throw new UnauthenticatedError('Your session has expired. Please sign in again.');
  }

  const userId = String(s.user_id);
  const labId = String(s.lab_id);

  const [userRows, memRows, labRows, adminRows] = await Promise.all([
    queryRows<Record<string, unknown>>(
      'SELECT `id`, `email`, `display_name`, `status` FROM `user_accounts` WHERE `id` = ? LIMIT 1',
      [userId],
    ),
    queryRows<Record<string, unknown>>(
      'SELECT * FROM `lab_memberships` WHERE `lab_id` = ? AND `user_id` = ? LIMIT 1',
      [labId, userId],
    ),
    queryRows<Record<string, unknown>>(
      'SELECT `id`, `name`, `lab_code`, `status` FROM `labs` WHERE `id` = ? LIMIT 1',
      [labId],
    ),
    queryRows<{ id: string }>(
      'SELECT `id` FROM `platform_admins` WHERE `account_id` = ? AND `is_active` = 1 LIMIT 1',
      [userId],
    ).catch(() => [] as Array<{ id: string }>),
  ]);

  const user = userRows[0];
  const mem = memRows[0];
  const lab = labRows[0];

  if (!user || String(user.status) !== 'active') {
    throw new UnauthenticatedError('Your account is awaiting administrator approval or is suspended.');
  }
  if (!mem || String(mem.status) !== 'active') {
    throw new UnauthenticatedError('Your membership in this laboratory is not active.');
  }
  if (!lab || String(lab.status) === 'suspended' || String(lab.status) === 'archived') {
    throw new UnauthenticatedError('This laboratory account is currently unavailable.');
  }

  const role = String(mem.role) as PresetRole;
  const capabilityOverrides = parseJson<Partial<Record<Capability, boolean>>>(
    mem.capability_overrides_json,
    {},
  );
  const assignedBenches = parseJson<string[]>(mem.assigned_benches_json, []);
  const assignedInstrumentIds = parseJson<string[]>(mem.assigned_instrument_ids_json, []);
  const delegations = await loadActiveDelegationsForUser(labId, userId).catch(() => []);

  const actor: ScopedActor = {
    accountId: userId,
    labId,
    role,
    status: 'active',
    displayName: String(mem.display_name || user.display_name),
    assignedBenches,
    assignedInstrumentIds,
    capabilityOverrides,
    delegations,
  };
  const capabilities = getEffectiveCapabilities(actor);

  // Best-effort touch last_seen_at
  executeDml('UPDATE `auth_sessions` SET `last_seen_at` = ? WHERE `id` = ?', [
    toMySqlDateTime(new Date()),
    String(s.id),
  ]).catch(() => undefined);

  return {
    actor,
    session: buildSessionPayload({
      sessionId: String(s.id),
      userId,
      email: String(user.email),
      displayName: actor.displayName || String(user.display_name),
      labId,
      labName: String(lab.name),
      labCode: lab.lab_code ? String(lab.lab_code) : null,
      labStatus: String(lab.status),
      role,
      capabilities,
      isPlatformAdmin: adminRows.length > 0,
      expiresAt: expiresAtIso,
    }),
  };
}

export async function signInWithPassword(params: {
  email: string;
  password: string;
  forgeAccountId?: string | null;
}): Promise<{ sessionToken: string; session: SessionPayload }> {
  const email = validateEmailFormat(params.email);
  if (!params.password) {
    throw new Error('Please enter your password.');
  }

  const userRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `user_accounts` WHERE `email` = ? LIMIT 1',
    [email],
  );
  const user = userRows[0];
  if (!user) {
    throw new UnauthenticatedError('Invalid email or password.');
  }

  const userId = String(user.id);
  const result = verifyPasswordState(params.password, {
    passwordHash: String(user.password_hash),
    passwordSalt: String(user.password_salt),
    failedAttempts: Number(user.password_failed_attempts ?? 0),
    lockedUntil: fromNullableMySqlDateTime(user.password_locked_until),
  });

  await executeDml(
    'UPDATE `user_accounts` SET `password_failed_attempts` = ?, `password_locked_until` = ?, `updated_at` = ? WHERE `id` = ?',
    [
      result.failedAttempts,
      result.lockedUntil ? toMySqlDateTime(result.lockedUntil) : null,
      toMySqlDateTime(new Date()),
      userId,
    ],
  );

  if (!result.verified) {
    await appendAuditEntry({
      eventId: randomUUID(),
      actorAccountId: userId,
      eventType: result.locked ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_SIGNIN_FAILED',
      entityRef: userId,
      payload: { locked: result.locked, failedAttempts: result.failedAttempts },
    }).catch(() => undefined);
    throw new UnauthenticatedError(result.message);
  }

  const status = String(user.status);
  if (status === 'pending_approval') {
    throw new UnauthenticatedError(
      'Your account is pending approval. Ask your Laboratory Administrator to approve your account and assign your role.',
    );
  }
  if (status !== 'active') {
    throw new UnauthenticatedError('Your account is currently suspended. Contact your Laboratory Administrator.');
  }

  const memRows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `lab_memberships` WHERE `user_id` = ? AND `status` = ? ORDER BY `created_at` ASC LIMIT 5',
    [userId, 'active'],
  );
  const mem = memRows[0];
  if (!mem) {
    const pendingRows = await queryRows<Record<string, unknown>>(
      'SELECT `id` FROM `lab_memberships` WHERE `user_id` = ? AND `status` IN (?, ?) LIMIT 1',
      [userId, 'pending_approval', 'invited'],
    );
    if (pendingRows.length > 0) {
      throw new UnauthenticatedError(
        'Your laboratory membership is waiting for administrator approval and role assignment.',
      );
    }
    throw new UnauthenticatedError('No active laboratory membership found for this account.');
  }

  const labId = String(mem.lab_id);
  const labRows = await queryRows<Record<string, unknown>>(
    'SELECT `id`, `name`, `lab_code`, `status` FROM `labs` WHERE `id` = ? LIMIT 1',
    [labId],
  );
  const lab = labRows[0];
  if (!lab || String(lab.status) === 'suspended' || String(lab.status) === 'archived') {
    throw new UnauthenticatedError('This laboratory workspace is currently unavailable.');
  }

  const { sessionId, sessionToken, expiresAt } = await createSessionRow({
    userId,
    labId,
    forgeAccountId: params.forgeAccountId,
  });

  await executeDml(
    'UPDATE `lab_memberships` SET `last_activity_at` = ?, `updated_at` = ? WHERE `id` = ?',
    [toMySqlDateTime(new Date()), toMySqlDateTime(new Date()), String(mem.id)],
  ).catch(() => undefined);

  const role = String(mem.role) as PresetRole;
  const adminRows = await queryRows<{ id: string }>(
    'SELECT `id` FROM `platform_admins` WHERE `account_id` = ? AND `is_active` = 1 LIMIT 1',
    [userId],
  ).catch(() => [] as Array<{ id: string }>);

  const delegations = await loadActiveDelegationsForUser(labId, userId).catch(() => []);
  const capabilities = getEffectiveCapabilities({
    accountId: userId,
    labId,
    role,
    status: 'active',
    assignedBenches: parseJson<string[]>(mem.assigned_benches_json, []),
    assignedInstrumentIds: parseJson<string[]>(mem.assigned_instrument_ids_json, []),
    capabilityOverrides: parseJson<Partial<Record<Capability, boolean>>>(
      mem.capability_overrides_json,
      {},
    ),
    delegations,
  });

  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: userId,
    eventType: 'USER_SIGNED_IN',
    entityRef: sessionId,
    payload: { labId, userId, role },
  }).catch(() => undefined);

  return {
    sessionToken,
    session: buildSessionPayload({
      sessionId,
      userId,
      email,
      displayName: String(mem.display_name || user.display_name),
      labId,
      labName: String(lab.name),
      labCode: lab.lab_code ? String(lab.lab_code) : null,
      labStatus: String(lab.status),
      role,
      capabilities,
      isPlatformAdmin: adminRows.length > 0,
      expiresAt,
    }),
  };
}

export async function signOutSession(rawSessionToken: string | null | undefined): Promise<{ ok: true }> {
  if (!rawSessionToken || typeof rawSessionToken !== 'string') {
    return { ok: true };
  }
  const tokenHash = hashToken(rawSessionToken);
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT `id`, `user_id`, `lab_id` FROM `auth_sessions` WHERE `token_hash` = ? LIMIT 1',
    [tokenHash],
  );
  const row = rows[0];
  if (row) {
    await executeDml('UPDATE `auth_sessions` SET `revoked_at` = ? WHERE `id` = ?', [
      toMySqlDateTime(new Date()),
      String(row.id),
    ]);
    await appendAuditEntry({
      eventId: randomUUID(),
      actorAccountId: String(row.user_id),
      eventType: 'USER_SIGNED_OUT',
      entityRef: String(row.id),
      payload: { labId: String(row.lab_id), userId: String(row.user_id) },
    }).catch(() => undefined);
  }
  return { ok: true };
}

export async function registerNewLabAccount(params: {
  labName: string;
  country: string;
  timezone: string;
  accreditationNo?: string | null;
  accreditationStandard?: string;
  labType?: string;
  departments?: string[];
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  forgeAccountId?: string | null;
}): Promise<{ sessionToken: string; session: SessionPayload; labCode: string }> {
  const labName = params.labName.trim();
  const adminName = params.adminName.trim();
  if (labName.length < 2) throw new Error('Laboratory name is required.');
  if (adminName.length < 2) throw new Error('Administrator full name is required.');

  const email = validateEmailFormat(params.adminEmail);
  const { passwordHash, passwordSalt } = hashPassword(params.adminPassword);

  const existingUser = await queryRows<{ id: string }>(
    'SELECT `id` FROM `user_accounts` WHERE `email` = ? LIMIT 1',
    [email],
  );
  if (existingUser.length > 0) {
    throw new Error('An account with this email already exists. Please sign in instead.');
  }

  const labId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const slug = buildLabSlug(labName);
  const labCode = await allocateUniqueLabCode();
  const departments =
    params.departments && params.departments.length > 0
      ? params.departments.map((d) => d.trim()).filter(Boolean)
      : ['Chemical Pathology'];

  const nowIso = normalizeSecondPrecisionIso(new Date());
  const nowSql = toMySqlDateTime(nowIso);

  await batchInsert(
    'labs',
    [
      'id',
      'name',
      'slug',
      'lab_code',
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
      'is_demo',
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
        labName,
        slug,
        labCode,
        labCode,
        params.accreditationNo?.trim() || null,
        params.accreditationStandard?.trim() || 'ISO 15189:2022',
        null,
        params.country.trim() || 'NG',
        params.timezone.trim() || 'Africa/Lagos',
        null,
        null,
        params.labType?.trim() || 'Clinical Diagnostic',
        JSON.stringify(departments),
        JSON.stringify(DEFAULT_LAB_SETTINGS),
        JSON.stringify({ completedSteps: [1], lastStep: 2 }),
        'onboarding',
        'standard',
        0,
        0,
        null,
        nowSql,
        1,
        nowSql,
        userId,
        nowSql,
      ],
    ],
  );

  await batchInsert(
    'user_accounts',
    [
      'id',
      'email',
      'display_name',
      'password_hash',
      'password_salt',
      'password_failed_attempts',
      'password_locked_until',
      'status',
      'is_demo',
      'created_at',
      'updated_at',
    ],
    [[userId, email, adminName, passwordHash, passwordSalt, 0, null, 'active', 0, nowSql, nowSql]],
  );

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
        membershipId,
        labId,
        userId,
        adminName,
        'Laboratory Director / Admin',
        'All Departments',
        'director',
        'active',
        null,
        null,
        JSON.stringify(departments),
        JSON.stringify([]),
        JSON.stringify({}),
        userId,
        nowSql,
        1,
        nowSql,
        userId,
        nowSql,
      ],
    ],
  );

  for (let i = 0; i < departments.length; i += 1) {
    const deptName = departments[i]!;
    const deptCode = deptName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 24) || `DEPT_${i + 1}`;
    await batchInsert(
      'lab_departments',
      ['id', 'lab_id', 'code', 'name', 'is_active', 'created_at', 'created_by'],
      [[randomUUID(), labId, deptCode, deptName, 1, nowSql, userId]],
    );
  }

  const { sessionId, sessionToken, expiresAt } = await createSessionRow({
    userId,
    labId,
    forgeAccountId: params.forgeAccountId,
  });

  const capabilities = getEffectiveCapabilities({
    accountId: userId,
    labId,
    role: 'director',
    status: 'active',
  });

  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: userId,
    eventType: 'LAB_ACCOUNT_REGISTERED',
    entityRef: labId,
    payload: { labId, slug, departmentCount: departments.length, role: 'director' },
  });

  return {
    sessionToken,
    labCode,
    session: buildSessionPayload({
      sessionId,
      userId,
      email,
      displayName: adminName,
      labId,
      labName,
      labCode,
      labStatus: 'onboarding',
      role: 'director',
      capabilities,
      isPlatformAdmin: false,
      expiresAt,
    }),
  };
}

export async function requestStaffJoinByLabCode(params: {
  labCode: string;
  fullName: string;
  email: string;
  password: string;
  department?: string;
  designation?: string;
}): Promise<{ ok: true; status: 'pending_approval'; labName: string; message: string }> {
  const code = params.labCode.trim().toUpperCase();
  const fullName = params.fullName.trim();
  if (!code) throw new Error('Laboratory join code is required.');
  if (fullName.length < 2) throw new Error('Your full name is required.');

  const email = validateEmailFormat(params.email);
  const { passwordHash, passwordSalt } = hashPassword(params.password);

  // Strictly block joining hidden demo labs via public code
  const labRows = await queryRows<Record<string, unknown>>(
    'SELECT `id`, `name`, `status` FROM `labs` WHERE `lab_code` = ? AND `is_demo` = 0 LIMIT 1',
    [code],
  );
  const lab = labRows[0];
  if (!lab || String(lab.status) === 'suspended' || String(lab.status) === 'archived') {
    throw new Error('Laboratory code not found. Double-check the code with your Laboratory Administrator.');
  }

  const existingUser = await queryRows<{ id: string }>(
    'SELECT `id` FROM `user_accounts` WHERE `email` = ? LIMIT 1',
    [email],
  );
  if (existingUser.length > 0) {
    throw new Error('An account with this email already exists. Ask your administrator to invite or approve your account.');
  }

  const labId = String(lab.id);
  const userId = randomUUID();
  const membershipId = randomUUID();
  const nowSql = toMySqlDateTime(new Date());

  await batchInsert(
    'user_accounts',
    [
      'id',
      'email',
      'display_name',
      'password_hash',
      'password_salt',
      'password_failed_attempts',
      'password_locked_until',
      'status',
      'is_demo',
      'created_at',
      'updated_at',
    ],
    [[userId, email, fullName, passwordHash, passwordSalt, 0, null, 'pending_approval', 0, nowSql, nowSql]],
  );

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
        membershipId,
        labId,
        userId,
        fullName,
        params.designation?.trim() || 'Pending Role Assignment',
        params.department?.trim() || 'Chemical Pathology',
        'technician',
        'pending_approval',
        null,
        null,
        JSON.stringify([]),
        JSON.stringify([]),
        JSON.stringify({}),
        null,
        null,
        1,
        nowSql,
        userId,
        nowSql,
      ],
    ],
  );

  // Best-effort notification to active Directors in that lab
  const directors = await queryRows<{ user_id: string }>(
    'SELECT `user_id` FROM `lab_memberships` WHERE `lab_id` = ? AND `role` = ? AND `status` = ?',
    [labId, 'director', 'active'],
  ).catch(() => [] as Array<{ user_id: string }>);
  for (const dir of directors) {
    await batchInsert(
      'notifications',
      [
        'id',
        'lab_id',
        'recipient_account_id',
        'type',
        'priority',
        'title',
        'body',
        'entity_type',
        'entity_id',
        'read_at',
        'created_at',
      ],
      [
        [
          randomUUID(),
          labId,
          dir.user_id,
          'staff_approval_needed',
          'high',
          'New staff access request',
          `${fullName} requested to join ${String(lab.name)}. Approve and assign a role in People & Settings.`,
          'membership',
          membershipId,
          null,
          nowSql,
        ],
      ],
    ).catch(() => undefined);
  }

  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: userId,
    eventType: 'STAFF_JOIN_REQUESTED',
    entityRef: membershipId,
    payload: { labId, userId, status: 'pending_approval' },
  });

  return {
    ok: true,
    status: 'pending_approval',
    labName: String(lab.name),
    message: `Request submitted to ${String(lab.name)}. Your Laboratory Administrator will approve your account, assign your role, and send your login confirmation.`,
  };
}

export async function listPendingApprovals(verified: VerifiedSessionContext): Promise<PendingApprovalItem[]> {
  const repo = createScopedRepo(verified.session.labId, verified.actor);
  await repo.requireCapability('personnel.manage');

  const rows = await repo.selectByLab<Record<string, unknown>>(
    'lab_memberships',
    '`status` IN (?, ?)',
    ['pending_approval', 'invited'],
    '`created_at` DESC',
  );

  const items: PendingApprovalItem[] = [];
  for (const r of rows) {
    const userId = String(r.user_id);
    const uRows = await queryRows<{ email: string }>(
      'SELECT `email` FROM `user_accounts` WHERE `id` = ? LIMIT 1',
      [userId],
    );
    items.push({
      membershipId: String(r.id),
      userId,
      displayName: String(r.display_name),
      email: uRows[0]?.email ?? null,
      department: r.department ? String(r.department) : null,
      designation: r.designation ? String(r.designation) : null,
      role: String(r.role) as PresetRole,
      status: String(r.status),
      createdAt: String(r.created_at ?? ''),
    });
  }
  return items;
}

export async function approveStaffMembership(params: {
  verified: VerifiedSessionContext;
  membershipId: string;
  assignedRole: PresetRole;
  department?: string;
  assignedBenches?: string[];
  assignedInstrumentIds?: string[];
  issueActivationLink?: boolean;
}): Promise<{
  ok: true;
  membershipId: string;
  role: PresetRole;
  activationToken?: string;
  expiresAt?: string;
}> {
  if (!PRESET_ROLES.includes(params.assignedRole) || params.assignedRole === 'platform_admin') {
    throw new Error(`Invalid laboratory role '${params.assignedRole}'.`);
  }
  const repo = createScopedRepo(params.verified.session.labId, params.verified.actor);
  await repo.requireCapability('personnel.manage', { targetRole: params.assignedRole });

  if (!canManageTargetRole(params.verified.actor.role, params.assignedRole)) {
    throw new UnauthorizedActionError(`Your role cannot assign '${params.assignedRole}'.`);
  }

  const rows = await repo.selectByLab<Record<string, unknown>>(
    'lab_memberships',
    '`id` = ?',
    [params.membershipId],
  );
  const existing = rows[0];
  if (!existing) throw new Error('Staff membership request not found.');

  const userId = String(existing.user_id);
  const nowSql = toMySqlDateTime(new Date());
  const department = params.department ?? (existing.department ? String(existing.department) : 'Chemical Pathology');

  await repo.updateByIdAndLab(
    'lab_memberships',
    params.membershipId,
    '`role` = ?, `status` = ?, `department` = ?, `designation` = ?, `assigned_benches_json` = ?, `assigned_instrument_ids_json` = ?, `invited_by` = ?, `updated_at` = ?',
    [
      params.assignedRole,
      'active',
      department,
      ROLE_LABELS[params.assignedRole],
      JSON.stringify(params.assignedBenches ?? parseJson<string[]>(existing.assigned_benches_json, [])),
      JSON.stringify(params.assignedInstrumentIds ?? parseJson<string[]>(existing.assigned_instrument_ids_json, [])),
      params.verified.session.userId,
      nowSql,
    ],
  );

  await executeDml(
    'UPDATE `user_accounts` SET `status` = ?, `updated_at` = ? WHERE `id` = ?',
    ['active', nowSql, userId],
  );

  let activationToken: string | undefined;
  let expiresAt: string | undefined;
  if (params.issueActivationLink) {
    const uRows = await queryRows<{ email: string; display_name: string }>(
      'SELECT `email`, `display_name` FROM `user_accounts` WHERE `id` = ? LIMIT 1',
      [userId],
    );
    if (uRows[0]) {
      const issued = await createInviteRow({
        labId: params.verified.session.labId,
        email: uRows[0].email,
        displayName: uRows[0].display_name,
        intendedRole: params.assignedRole,
        department,
        invitedBy: params.verified.session.userId,
        targetUserId: userId,
      });
      activationToken = issued.inviteToken;
      expiresAt = issued.expiresAt;
    }
  }

  await repo.audit({
    eventType: 'STAFF_APPROVED_ROLE_ASSIGNED',
    entityRef: params.membershipId,
    payload: {
      targetUserId: userId,
      assignedRole: params.assignedRole,
      department,
      activationLinkIssued: Boolean(activationToken),
    },
  });

  return {
    ok: true,
    membershipId: params.membershipId,
    role: params.assignedRole,
    ...(activationToken ? { activationToken, expiresAt } : {}),
  };
}

export async function rejectOrSuspendStaffMembership(params: {
  verified: VerifiedSessionContext;
  membershipId: string;
}): Promise<{ ok: true }> {
  const repo = createScopedRepo(params.verified.session.labId, params.verified.actor);
  await repo.requireCapability('personnel.manage');

  const rows = await repo.selectByLab<Record<string, unknown>>(
    'lab_memberships',
    '`id` = ?',
    [params.membershipId],
  );
  const existing = rows[0];
  if (!existing) throw new Error('Staff membership not found.');
  const userId = String(existing.user_id);

  if (userId === params.verified.session.userId) {
    throw new UnauthorizedActionError('You cannot suspend your own account.');
  }

  const nowSql = toMySqlDateTime(new Date());
  await repo.updateByIdAndLab(
    'lab_memberships',
    params.membershipId,
    '`status` = ?, `updated_at` = ?',
    ['suspended', nowSql],
  );
  await executeDml(
    'UPDATE `auth_sessions` SET `revoked_at` = ? WHERE `user_id` = ? AND `lab_id` = ? AND `revoked_at` IS NULL',
    [nowSql, userId, params.verified.session.labId],
  );

  await repo.audit({
    eventType: 'STAFF_ACCESS_SUSPENDED',
    entityRef: params.membershipId,
    payload: { targetUserId: userId },
  });
  return { ok: true };
}

async function createInviteRow(params: {
  labId: string;
  email: string;
  displayName: string;
  intendedRole: PresetRole;
  department: string;
  invitedBy: string;
  targetUserId?: string | null;
}): Promise<{ inviteId: string; inviteToken: string; expiresAt: string }> {
  const inviteId = randomUUID();
  const inviteToken = generateOpaqueToken();
  const tokenHash = hashToken(inviteToken);
  const nowSql = toMySqlDateTime(new Date());
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();

  await batchInsert(
    'lab_invites',
    [
      'id',
      'lab_id',
      'email',
      'display_name',
      'intended_role',
      'department',
      'token_hash',
      'status',
      'invited_by',
      'target_user_id',
      'expires_at',
      'accepted_at',
      'created_at',
    ],
    [
      [
        inviteId,
        params.labId,
        params.email,
        params.displayName,
        params.intendedRole,
        params.department,
        tokenHash,
        'pending',
        params.invitedBy,
        params.targetUserId ?? null,
        toMySqlDateTime(expiresAt),
        null,
        nowSql,
      ],
    ],
  );

  return { inviteId, inviteToken, expiresAt };
}

export async function createStaffInviteLink(params: {
  verified: VerifiedSessionContext;
  email: string;
  displayName: string;
  role: PresetRole;
  department?: string;
}): Promise<{ inviteId: string; inviteToken: string; expiresAt: string }> {
  if (!PRESET_ROLES.includes(params.role) || params.role === 'platform_admin') {
    throw new Error(`Invalid role '${params.role}'.`);
  }
  const repo = createScopedRepo(params.verified.session.labId, params.verified.actor);
  await repo.requireCapability('personnel.manage', { targetRole: params.role });
  if (!canManageTargetRole(params.verified.actor.role, params.role)) {
    throw new UnauthorizedActionError(`Your role cannot invite '${params.role}' accounts.`);
  }

  const email = validateEmailFormat(params.email);
  const displayName = params.displayName.trim();
  if (displayName.length < 2) throw new Error('Staff full name is required.');
  const department = params.department?.trim() || 'Chemical Pathology';

  const issued = await createInviteRow({
    labId: params.verified.session.labId,
    email,
    displayName,
    intendedRole: params.role,
    department,
    invitedBy: params.verified.session.userId,
    targetUserId: null,
  });

  await repo.audit({
    eventType: 'STAFF_INVITE_CREATED',
    entityRef: issued.inviteId,
    payload: { intendedRole: params.role, department, expiresAt: issued.expiresAt },
  });

  return issued;
}

export async function issuePasswordSetupLink(params: {
  verified: VerifiedSessionContext;
  targetUserId: string;
}): Promise<{ inviteId: string; inviteToken: string; expiresAt: string }> {
  const repo = createScopedRepo(params.verified.session.labId, params.verified.actor);
  await repo.requireCapability('personnel.manage');

  const memRows = await repo.selectByLab<Record<string, unknown>>(
    'lab_memberships',
    '`user_id` = ?',
    [params.targetUserId],
  );
  const mem = memRows[0];
  if (!mem) throw new Error('Staff member not found in your laboratory.');

  const uRows = await queryRows<{ email: string; display_name: string }>(
    'SELECT `email`, `display_name` FROM `user_accounts` WHERE `id` = ? LIMIT 1',
    [params.targetUserId],
  );
  const email = uRows[0]?.email ?? `${params.targetUserId}@pending.local`;
  const displayName = uRows[0]?.display_name ?? String(mem.display_name);

  const issued = await createInviteRow({
    labId: params.verified.session.labId,
    email,
    displayName,
    intendedRole: String(mem.role) as PresetRole,
    department: mem.department ? String(mem.department) : 'Chemical Pathology',
    invitedBy: params.verified.session.userId,
    targetUserId: params.targetUserId,
  });

  await repo.audit({
    eventType: 'STAFF_LOGIN_LINK_ISSUED',
    entityRef: issued.inviteId,
    payload: { targetUserId: params.targetUserId, expiresAt: issued.expiresAt },
  });

  return issued;
}

export async function listLabInvites(verified: VerifiedSessionContext): Promise<LabInviteItem[]> {
  const repo = createScopedRepo(verified.session.labId, verified.actor);
  await repo.requireCapability('personnel.manage');

  const rows = await repo.selectByLab<Record<string, unknown>>(
    'lab_invites',
    undefined,
    [],
    '`created_at` DESC',
  );

  return rows.map((r) => ({
    id: String(r.id),
    email: String(r.email),
    displayName: String(r.display_name),
    intendedRole: String(r.intended_role) as PresetRole,
    department: String(r.department ?? 'Chemical Pathology'),
    status: String(r.status),
    isPasswordReset: Boolean(r.target_user_id),
    expiresAt: fromNullableMySqlDateTime(r.expires_at) ?? '',
    acceptedAt: fromNullableMySqlDateTime(r.accepted_at),
    createdAt: String(r.created_at ?? ''),
  }));
}

export async function revokeLabInvite(params: {
  verified: VerifiedSessionContext;
  inviteId: string;
}): Promise<{ ok: true }> {
  const repo = createScopedRepo(params.verified.session.labId, params.verified.actor);
  await repo.requireCapability('personnel.manage');

  await repo.updateByIdAndLab(
    'lab_invites',
    params.inviteId,
    '`status` = ?',
    ['revoked'],
  );
  await repo.audit({
    eventType: 'STAFF_INVITE_REVOKED',
    entityRef: params.inviteId,
    payload: { inviteId: params.inviteId },
  });
  return { ok: true };
}

export async function previewInviteToken(tokenOrUrl: string): Promise<{
  labName: string;
  email: string;
  displayName: string;
  intendedRole: PresetRole;
  roleLabel: string;
  department: string;
  isPasswordReset: boolean;
  expiresAt: string;
}> {
  const rawToken = extractInviteToken(tokenOrUrl);
  if (!rawToken || rawToken.length < 16) {
    throw new Error('Invalid invite link or token.');
  }
  const tokenHash = hashToken(rawToken);
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `lab_invites` WHERE `token_hash` = ? LIMIT 1',
    [tokenHash],
  );
  const inv = rows[0];
  if (!inv || String(inv.status) !== 'pending') {
    throw new Error('This invite link is invalid, already used, or revoked.');
  }
  const expiresAt = fromNullableMySqlDateTime(inv.expires_at);
  if (!expiresAt || Date.parse(expiresAt) <= Date.now()) {
    throw new Error('This invite link has expired. Ask your Laboratory Administrator for a new link.');
  }

  const labRows = await queryRows<{ name: string; status: string }>(
    'SELECT `name`, `status` FROM `labs` WHERE `id` = ? LIMIT 1',
    [String(inv.lab_id)],
  );
  const lab = labRows[0];
  if (!lab || lab.status === 'suspended' || lab.status === 'archived') {
    throw new Error('This laboratory workspace is not accepting new sign-ins.');
  }

  const intendedRole = String(inv.intended_role) as PresetRole;
  return {
    labName: lab.name,
    email: String(inv.email),
    displayName: String(inv.display_name),
    intendedRole,
    roleLabel: ROLE_LABELS[intendedRole] ?? intendedRole,
    department: String(inv.department ?? 'Chemical Pathology'),
    isPasswordReset: Boolean(inv.target_user_id),
    expiresAt,
  };
}

export async function acceptInviteLink(params: {
  tokenOrUrl: string;
  displayName?: string;
  password: string;
  forgeAccountId?: string | null;
}): Promise<{ sessionToken: string; session: SessionPayload }> {
  const rawToken = extractInviteToken(params.tokenOrUrl);
  if (!rawToken || rawToken.length < 16) {
    throw new Error('Invalid invite link or token.');
  }
  const tokenHash = hashToken(rawToken);
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT * FROM `lab_invites` WHERE `token_hash` = ? LIMIT 1',
    [tokenHash],
  );
  const inv = rows[0];
  if (!inv || String(inv.status) !== 'pending') {
    throw new Error('This invite link is invalid, already used, or revoked.');
  }
  const expiresAt = fromNullableMySqlDateTime(inv.expires_at);
  if (!expiresAt || Date.parse(expiresAt) <= Date.now()) {
    throw new Error('This invite link has expired. Ask your Laboratory Administrator for a new link.');
  }

  const { passwordHash, passwordSalt } = hashPassword(params.password);
  const labId = String(inv.lab_id);
  const email = validateEmailFormat(String(inv.email));
  const displayName = (params.displayName?.trim() || String(inv.display_name)).slice(0, 120);
  const role = String(inv.intended_role) as PresetRole;
  const department = String(inv.department ?? 'Chemical Pathology');
  const nowSql = toMySqlDateTime(new Date());

  const labRows = await queryRows<{ name: string; lab_code: string | null; status: string }>(
    'SELECT `name`, `lab_code`, `status` FROM `labs` WHERE `id` = ? LIMIT 1',
    [labId],
  );
  const lab = labRows[0];
  if (!lab || lab.status === 'suspended' || lab.status === 'archived') {
    throw new Error('This laboratory workspace is currently unavailable.');
  }

  let userId = inv.target_user_id ? String(inv.target_user_id) : '';
  if (userId) {
    const existingAccount = await queryRows<{ id: string }>(
      'SELECT `id` FROM `user_accounts` WHERE `id` = ? LIMIT 1',
      [userId],
    );
    if (existingAccount[0]) {
      await executeDml(
        'UPDATE `user_accounts` SET `password_hash` = ?, `password_salt` = ?, `password_failed_attempts` = 0, `password_locked_until` = NULL, `status` = ?, `updated_at` = ? WHERE `id` = ?',
        [passwordHash, passwordSalt, 'active', nowSql, userId],
      );
    } else {
      await batchInsert(
        'user_accounts',
        [
          'id',
          'email',
          'display_name',
          'password_hash',
          'password_salt',
          'password_failed_attempts',
          'password_locked_until',
          'status',
          'is_demo',
          'created_at',
          'updated_at',
        ],
        [[userId, email, displayName, passwordHash, passwordSalt, 0, null, 'active', 0, nowSql, nowSql]],
      );
    }
    await executeDml(
      'UPDATE `lab_memberships` SET `status` = ?, `updated_at` = ? WHERE `lab_id` = ? AND `user_id` = ?',
      ['active', nowSql, labId, userId],
    );
  } else {
    const existingByEmail = await queryRows<{ id: string }>(
      'SELECT `id` FROM `user_accounts` WHERE `email` = ? LIMIT 1',
      [email],
    );
    if (existingByEmail[0]) {
      userId = existingByEmail[0].id;
      await executeDml(
        'UPDATE `user_accounts` SET `password_hash` = ?, `password_salt` = ?, `password_failed_attempts` = 0, `password_locked_until` = NULL, `status` = ?, `updated_at` = ? WHERE `id` = ?',
        [passwordHash, passwordSalt, 'active', nowSql, userId],
      );
    } else {
      userId = randomUUID();
      await batchInsert(
        'user_accounts',
        [
          'id',
          'email',
          'display_name',
          'password_hash',
          'password_salt',
          'password_failed_attempts',
          'password_locked_until',
          'status',
          'is_demo',
          'created_at',
          'updated_at',
        ],
        [[userId, email, displayName, passwordHash, passwordSalt, 0, null, 'active', 0, nowSql, nowSql]],
      );
    }

    const existingMem = await queryRows<{ id: string }>(
      'SELECT `id` FROM `lab_memberships` WHERE `lab_id` = ? AND `user_id` = ? LIMIT 1',
      [labId, userId],
    );
    if (existingMem[0]) {
      await executeDml(
        'UPDATE `lab_memberships` SET `role` = ?, `status` = ?, `department` = ?, `designation` = ?, `updated_at` = ? WHERE `id` = ?',
        [role, 'active', department, ROLE_LABELS[role], nowSql, existingMem[0].id],
      );
    } else {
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
            randomUUID(),
            labId,
            userId,
            displayName,
            ROLE_LABELS[role],
            department,
            role,
            'active',
            null,
            null,
            JSON.stringify([department]),
            JSON.stringify([]),
            JSON.stringify({}),
            String(inv.invited_by),
            nowSql,
            1,
            nowSql,
            String(inv.invited_by),
            nowSql,
          ],
        ],
      );
    }
  }

  await executeDml(
    'UPDATE `lab_invites` SET `status` = ?, `accepted_at` = ? WHERE `id` = ?',
    ['accepted', nowSql, String(inv.id)],
  );

  const { sessionId, sessionToken, expiresAt: sessionExpiresAt } = await createSessionRow({
    userId,
    labId,
    forgeAccountId: params.forgeAccountId,
  });

  const capabilities = getEffectiveCapabilities({
    accountId: userId,
    labId,
    role,
    status: 'active',
  });

  await appendAuditEntry({
    eventId: randomUUID(),
    actorAccountId: userId,
    eventType: 'STAFF_INVITE_ACCEPTED',
    entityRef: String(inv.id),
    payload: { labId, userId, role },
  });

  return {
    sessionToken,
    session: buildSessionPayload({
      sessionId,
      userId,
      email,
      displayName,
      labId,
      labName: lab.name,
      labCode: lab.lab_code,
      labStatus: lab.status,
      role,
      capabilities,
      isPlatformAdmin: false,
      expiresAt: sessionExpiresAt,
    }),
  };
}

export async function getOperatorProfileMap(
  labId: string,
): Promise<Record<string, OperatorProfile>> {
  const rows = await queryRows<Record<string, unknown>>(
    'SELECT `user_id`, `display_name`, `role`, `designation` FROM `lab_memberships` WHERE `lab_id` = ?',
    [labId],
  ).catch(() => [] as Array<Record<string, unknown>>);

  const map: Record<string, OperatorProfile> = {};
  for (const r of rows) {
    const userId = String(r.user_id);
    const role = String(r.role) as PresetRole;
    map[userId] = {
      userId,
      displayName: String(r.display_name),
      role,
      roleLabel: ROLE_LABELS[role] ?? role,
      designation: r.designation ? String(r.designation) : null,
    };
  }
  return map;
}
