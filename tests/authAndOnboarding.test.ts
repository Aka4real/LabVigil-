import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables = new Map<string, Row[]>();
const kvsMap = new Map<string, unknown>();

function getTbl(name: string): Row[] {
  let rows = tables.get(name);
  if (!rows) {
    rows = [];
    tables.set(name, rows);
  }
  return rows;
}

function parseWhere(whereClause: string, params: unknown[]): {
  matches: (row: Row) => boolean;
  consumed: number;
} {
  let idx = 0;
  const cleaned = whereClause.trim();
  if (!cleaned) return { matches: () => true, consumed: 0 };

  const checks: Array<(row: Row) => boolean> = [];
  const parts = cleaned.split(/\s+AND\s+/i);
  for (const rawPart of parts) {
    let part = rawPart.trim();
    if (part.startsWith('(') && part.endsWith(')')) {
      part = part.slice(1, -1).trim();
    }
    const mIn = part.match(/^`?([a-z0-9_]+)`?\s+IN\s*\(([^)]+)\)$/i);
    if (mIn) {
      const col = mIn[1]!;
      const tokens = mIn[2]!.split(',').map((t) => t.trim());
      const allowedVals = tokens.map((t) => (t === '?' ? String(params[idx++] ?? '') : t.replace(/^'|'$/g, '')));
      checks.push((r) => allowedVals.includes(String(r[col] ?? '')));
      continue;
    }
    const mEqParam = part.match(/^`?([a-z0-9_]+)`?\s*=\s*\?$/i);
    if (mEqParam) {
      const col = mEqParam[1]!;
      const val = params[idx++];
      checks.push((r) => String(r[col] ?? '') === String(val ?? ''));
      continue;
    }
    const mEqNum = part.match(/^`?([a-z0-9_]+)`?\s*=\s*(\d+)$/i);
    if (mEqNum) {
      const col = mEqNum[1]!;
      const lit = Number(mEqNum[2]);
      checks.push((r) => Number(r[col] ?? 0) === lit);
      continue;
    }
    const mEqStr = part.match(/^`?([a-z0-9_]+)`?\s*=\s*'([^']*)'$/i);
    if (mEqStr) {
      const col = mEqStr[1]!;
      const lit = mEqStr[2]!;
      checks.push((r) => String(r[col] ?? '') === lit);
      continue;
    }
    const mIsNull = part.match(/^`?([a-z0-9_]+)`?\s+IS\s+NULL$/i);
    if (mIsNull) {
      const col = mIsNull[1]!;
      checks.push((r) => r[col] === null || r[col] === undefined);
      continue;
    }
    const qMarks = (part.match(/\?/g) ?? []).length;
    idx += qMarks;
  }
  return { matches: (row) => checks.every((fn) => fn(row)), consumed: idx };
}

function executeSql(query: string, params: unknown[]) {
  const q = query.replace(/\s+/g, ' ').trim();

  const ins = q.match(/^INSERT(?:\s+IGNORE)?\s+INTO\s+`?([a-z0-9_]+)`?\s*\(([^)]+)\)\s*VALUES\s*(.+)$/i);
  if (ins) {
    const tbl = getTbl(ins[1]!);
    const cols = ins[2]!.split(',').map((c) => c.trim().replace(/`/g, ''));
    const tuples = ins[3]!.match(/\([^)]*\)/g) ?? [];
    let cursor = 0;
    for (const tup of tuples) {
      const row: Row = {};
      const exprs = tup.slice(1, -1).split(',').map((s) => s.trim());
      for (let i = 0; i < cols.length; i += 1) {
        const expr = exprs[i] ?? '?';
        row[cols[i]!] = expr === '?' ? params[cursor++] : /^NULL$/i.test(expr) ? null : expr.replace(/^'|'$/g, '');
      }
      tbl.push(row);
    }
    return { rows: { affectedRows: tuples.length } };
  }

  const del = q.match(/^DELETE\s+FROM\s+`?([a-z0-9_]+)`?(?:\s+WHERE\s+(.+))?$/i);
  if (del) {
    const tblName = del[1]!;
    if (!del[2]) {
      const count = getTbl(tblName).length;
      tables.set(tblName, []);
      return { rows: { affectedRows: count } };
    }
    const { matches } = parseWhere(del[2], params);
    const keep = getTbl(tblName).filter((r) => !matches(r));
    const removed = getTbl(tblName).length - keep.length;
    tables.set(tblName, keep);
    return { rows: { affectedRows: removed } };
  }

  const upd = q.match(/^UPDATE\s+`?([a-z0-9_]+)`?\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
  if (upd) {
    const tbl = getTbl(upd[1]!);
    const setParts = upd[2]!.split(',').map((s) => s.trim());
    let pIdx = 0;
    const ops: Array<(r: Row) => void> = [];
    for (const part of setParts) {
      const m = part.match(/^`?([a-z0-9_]+)`?\s*=\s*(.+)$/i);
      if (!m) continue;
      const col = m[1]!;
      const expr = m[2]!.trim();
      if (expr === '?') {
        const val = params[pIdx++];
        ops.push((r) => {
          r[col] = val;
        });
      } else if (/^NULL$/i.test(expr)) {
        ops.push((r) => {
          r[col] = null;
        });
      } else if (/version\s*\+\s*1/i.test(expr)) {
        ops.push((r) => {
          r[col] = Number(r[col] ?? 0) + 1;
        });
      } else {
        ops.push((r) => {
          r[col] = expr.replace(/^'|'$/g, '');
        });
      }
    }
    const { matches } = parseWhere(upd[3] ?? '', params.slice(pIdx));
    let affectedRows = 0;
    for (const row of tbl) {
      if (matches(row)) {
        for (const op of ops) op(row);
        affectedRows += 1;
      }
    }
    return { rows: { affectedRows } };
  }

  if (/^SELECT\s+/i.test(q)) {
    let body = q.replace(/\s+LIMIT\s+\d+\s*$/i, '').trim();
    let orderBy = '';
    const orderIdx = body.search(/\s+ORDER\s+BY\s+/i);
    if (orderIdx !== -1) {
      orderBy = body.slice(orderIdx).replace(/^\s+ORDER\s+BY\s+/i, '').trim();
      body = body.slice(0, orderIdx).trim();
    }
    let whereClause = '';
    const whereIdx = body.search(/\s+WHERE\s+/i);
    if (whereIdx !== -1) {
      whereClause = body.slice(whereIdx).replace(/^\s+WHERE\s+/i, '').trim();
      body = body.slice(0, whereIdx).trim();
    }
    const selHead = body.match(/^SELECT\s+(.+?)\s+FROM\s+`?([a-z0-9_]+)`?$/i);
    if (selHead) {
      const colsPart = selHead[1]!;
      const tbl = getTbl(selHead[2]!);
      const { matches } = parseWhere(whereClause, params);
      let rows = tbl.filter(matches).map((r) => ({ ...r }));
      if (/MAX\(\s*`?seq_no`?\s*\)/i.test(colsPart)) {
        const maxSeq = rows.reduce((m, r) => Math.max(m, Number(r.seq_no ?? 0)), 0);
        return { rows: [{ max_seq: maxSeq === 0 ? null : maxSeq }] };
      }
      if (orderBy && /seq_no\s+DESC/i.test(orderBy)) {
        rows = rows.sort((a, b) => Number(b.seq_no ?? 0) - Number(a.seq_no ?? 0));
      } else if (orderBy && /seq_no\s+ASC/i.test(orderBy)) {
        rows = rows.sort((a, b) => Number(a.seq_no ?? 0) - Number(b.seq_no ?? 0));
      }
      return { rows };
    }
  }

  return { rows: [] };
}

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(async (key: string) => kvsMap.get(key)),
    set: vi.fn(async (key: string, val: unknown) => {
      kvsMap.set(key, val);
    }),
    delete: vi.fn(async (key: string) => {
      kvsMap.delete(key);
    }),
  },
}));

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      let bound: unknown[] = [];
      const stmt = {
        bindParams: (...params: unknown[]) => {
          bound = params;
          return stmt;
        },
        execute: async () => executeSql(query, bound),
      };
      return stmt;
    },
  },
  migrationRunner: {
    enqueue: vi.fn().mockReturnThis(),
    run: vi.fn(async () => []),
    list: vi.fn(async () => []),
  },
}));

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira: vi.fn() }), asApp: () => ({ requestJira: vi.fn() }) },
  route: (strings: TemplateStringsArray, ...vals: unknown[]) => strings.reduce((a, s, i) => a + s + String(vals[i] ?? ''), ''),
}));

import {
  extractInviteToken,
  hashPassword,
  hashToken,
  verifyPasswordState,
} from '../src/services/authCrypto';
import {
  acceptInviteLink,
  approveStaffMembership,
  createStaffInviteLink,
  getOperatorProfileMap,
  listPendingApprovals,
  previewInviteToken,
  registerNewLabAccount,
  requestStaffJoinByLabCode,
  revokeLabInvite,
  signInWithPassword,
  signOutSession,
  verifySession,
} from '../src/services/authService';
import {
  DEMO_LAB_CODE,
  DEMO_LAB_ID,
  DEMO_LAB_NAME,
  DEMO_STAFF_ROSTER,
  JUDGE_DIRECTOR_EMAIL,
  JUDGE_DIRECTOR_PASSWORD,
  JUDGE_DIRECTOR_USER_ID,
  JUDGE_SCIENTIST_EMAIL,
  JUDGE_SCIENTIST_PASSWORD,
  JUDGE_SCIENTIST_USER_ID,
  provisionPrecisionPathDemoLab,
} from '../src/services/demoLabProvisioner';
import { loadWorkspaceSnapshot } from '../src/services/qcWorkflow';

describe('Lab Auth, Onboarding, Approval, Invite Links & PrecisionPath Demo Isolation', () => {
  beforeEach(() => {
    tables.clear();
    kvsMap.clear();
  });

  it('hashes passwords with scrypt, enforces lockout after 5 failed attempts, and extracts invite tokens from URLs', () => {
    const h = hashPassword('StrongPass!2026');
    expect(h.passwordHash).toHaveLength(64);
    expect(h.passwordSalt).toHaveLength(32);

    let attempts = 0;
    let lockedUntil: string | null = null;
    for (let i = 1; i <= 5; i += 1) {
      const r = verifyPasswordState('Wrong1234', {
        passwordHash: h.passwordHash,
        passwordSalt: h.passwordSalt,
        failedAttempts: attempts,
        lockedUntil,
      }, 1_000_000);
      expect(r.verified).toBe(false);
      attempts = r.failedAttempts;
      lockedUntil = r.lockedUntil;
      if (i === 5) expect(r.locked).toBe(true);
    }

    const whileLocked = verifyPasswordState('StrongPass!2026', {
      passwordHash: h.passwordHash,
      passwordSalt: h.passwordSalt,
      failedAttempts: attempts,
      lockedUntil,
    }, 1_005_000);
    expect(whileLocked.verified).toBe(false);
    expect(whileLocked.locked).toBe(true);

    expect(extractInviteToken('https://site.atlassian.net/app?invite=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(extractInviteToken('rawTokenValue99')).toBe('rawTokenValue99');
    expect(hashToken('tok')).toHaveLength(64);
  });

  it('registers a fresh real lab, enforces pending approval until admin assigns role, and supports single-use invite links', async () => {
    const reg = await registerNewLabAccount({
      labName: 'Crestview Medical Lab',
      country: 'NG',
      timezone: 'Africa/Lagos',
      departments: ['Chemical Pathology', 'Haematology'],
      adminName: 'Dr. Ada Nwankwo',
      adminEmail: 'ada@crestview.lab',
      adminPassword: 'AdminPassword1!',
    });

    expect(reg.session.role).toBe('director');
    expect(reg.session.labName).toBe('Crestview Medical Lab');
    expect(reg.labCode).toMatch(/^LV-[A-Z0-9]{6}$/);

    // Fresh lab is completely empty
    const emptySnap = await loadWorkspaceSnapshot(reg.session.labId);
    expect(emptySnap.assays).toHaveLength(0);
    expect(emptySnap.reagentLots).toHaveLength(0);

    // Staff requests to join via Lab Code -> lands in pending_approval
    const req = await requestStaffJoinByLabCode({
      labCode: reg.labCode,
      fullName: 'Chinedu Okafor',
      email: 'chinedu@crestview.lab',
      password: 'StaffPassword1!',
      department: 'Chemical Pathology',
    });
    expect(req.status).toBe('pending_approval');

    // Unapproved staff CANNOT sign in yet
    await expect(
      signInWithPassword({ email: 'chinedu@crestview.lab', password: 'StaffPassword1!' }),
    ).rejects.toThrow(/pending approval/i);

    // Admin sees pending request, approves it, and assigns 'scientist'
    const adminCtx = await verifySession(reg.sessionToken);
    const pending = await listPendingApprovals(adminCtx);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.email).toBe('chinedu@crestview.lab');

    await approveStaffMembership({
      verified: adminCtx,
      membershipId: pending[0]!.membershipId,
      assignedRole: 'scientist',
    });

    // Now approved staff CAN sign in with assigned scientist role
    const staffSignIn = await signInWithPassword({
      email: 'chinedu@crestview.lab',
      password: 'StaffPassword1!',
    });
    expect(staffSignIn.session.role).toBe('scientist');
    expect(staffSignIn.session.labId).toBe(reg.session.labId);

    // Sign out revokes session
    await signOutSession(staffSignIn.sessionToken);
    await expect(verifySession(staffSignIn.sessionToken)).rejects.toThrow(/expired|signed out/i);

    // Admin generates a single-use 72h invite link for another scientist
    const invite = await createStaffInviteLink({
      verified: adminCtx,
      email: 'sade@crestview.lab',
      displayName: 'Sade Williams',
      role: 'senior_scientist',
      department: 'Haematology',
    });
    const preview = await previewInviteToken(`https://jira.example/app?invite=${invite.inviteToken}`);
    expect(preview.labName).toBe('Crestview Medical Lab');
    expect(preview.intendedRole).toBe('senior_scientist');

    const accepted = await acceptInviteLink({
      tokenOrUrl: invite.inviteToken,
      password: 'NewUserPass1!',
    });
    expect(accepted.session.role).toBe('senior_scientist');

    // Second use of the same invite link fails (single-use)
    await expect(
      acceptInviteLink({ tokenOrUrl: invite.inviteToken, password: 'NewUserPass2!' }),
    ).rejects.toThrow(/already used|invalid/i);

    // Revoking another pending invite invalidates it immediately
    const inv2 = await createStaffInviteLink({
      verified: adminCtx,
      email: 'temp@crestview.lab',
      displayName: 'Temp Staff',
      role: 'technician',
    });
    await revokeLabInvite({ verified: adminCtx, inviteId: inv2.inviteId });
    await expect(previewInviteToken(inv2.inviteToken)).rejects.toThrow(/invalid|revoked/i);
  });

  it('provisions isolated 15-staff PrecisionPath Diagnostics Demo Lab, wipes legacy Cohort A only when no real lab exists, and blocks public demo join', async () => {
    // Seed a legacy Cohort A row
    getTbl('lab_assays').push({ id: 'legacy-hba1c', lab_id: 'default-lab', code: 'HBA1C' });

    const prov = await provisionPrecisionPathDemoLab({ wipeLegacyCohortA: true });
    expect(prov.status).toBe('PROVISIONED');
    expect(prov.wipedLegacyCohortA).toBe(true);
    expect(prov.staffCount).toBe(15);
    expect(prov.judgeAccounts).toBe(2);

    // Legacy Cohort A is gone
    expect(getTbl('lab_assays').some((r) => r.id === 'legacy-hba1c')).toBe(false);

    // Verify 15 staff covering all 8 roles
    const demoRoles = new Set(DEMO_STAFF_ROSTER.map((s) => s.role));
    expect(demoRoles.size).toBe(8);
    expect(DEMO_STAFF_ROSTER).toHaveLength(15);

    // Public join code strictly rejects Demo Lab!
    await expect(
      requestStaffJoinByLabCode({
        labCode: DEMO_LAB_CODE,
        fullName: 'Outside User',
        email: 'outside@real.lab',
        password: 'ValidPassword1!',
      }),
    ).rejects.toThrow(/not found/i);

    // Both Judge accounts sign in cleanly into PrecisionPath Diagnostics
    const dirLogin = await signInWithPassword({
      email: JUDGE_DIRECTOR_EMAIL,
      password: JUDGE_DIRECTOR_PASSWORD,
    });
    expect(dirLogin.session.labId).toBe(DEMO_LAB_ID);
    expect(dirLogin.session.labName).toBe(DEMO_LAB_NAME);
    expect(dirLogin.session.role).toBe('director');

    const sciLogin = await signInWithPassword({
      email: JUDGE_SCIENTIST_EMAIL,
      password: JUDGE_SCIENTIST_PASSWORD,
    });
    expect(sciLogin.session.labId).toBe(DEMO_LAB_ID);
    expect(sciLogin.session.role).toBe('scientist');

    // QC history visibly includes runs performed by BOTH Judge #1 (Director) and Judge #2 (Scientist)
    const demoRuns = getTbl('qc_runs').filter((r) => r.lab_id === DEMO_LAB_ID);
    expect(demoRuns.length).toBeGreaterThan(100);
    expect(demoRuns.some((r) => r.operator_account_id === JUDGE_DIRECTOR_USER_ID)).toBe(true);
    expect(demoRuns.some((r) => r.operator_account_id === JUDGE_SCIENTIST_USER_ID)).toBe(true);

    // Operator profiles resolve human display names & roles for all 15 staff
    const profiles = await getOperatorProfileMap(DEMO_LAB_ID);
    expect(profiles[JUDGE_DIRECTOR_USER_ID]?.displayName).toBe('Dr. Amaka Okafor');
    expect(profiles[JUDGE_SCIENTIST_USER_ID]?.displayName).toBe('Ayo Mensah');
    expect(Object.keys(profiles)).toHaveLength(15);

    // A newly created real lab sees ZERO demo data (strict tenant isolation)
    const realLab = await registerNewLabAccount({
      labName: 'Sunrise Hospital Lab',
      country: 'NG',
      timezone: 'Africa/Lagos',
      adminName: 'Dr. Musa Ali',
      adminEmail: 'musa@sunrise.lab',
      adminPassword: 'RealLabPassword1!',
    });
    const realSnap = await loadWorkspaceSnapshot(realLab.session.labId);
    expect(realSnap.assays).toHaveLength(0);
    expect(realSnap.auditLedger).toHaveLength(1); // Only its own LAB_ACCOUNT_REGISTERED entry

    // Running wipeLegacyCohortA again must NOT wipe real labs!
    const rerun = await provisionPrecisionPathDemoLab({ wipeLegacyCohortA: true });
    expect(rerun.wipedLegacyCohortA).toBe(false);
    expect(getTbl('labs').some((l) => l.id === realLab.session.labId)).toBe(true);
  });

  it('recovers from a partially provisioned demo lab (labs + lab_departments without assays) without touching real labs', async () => {
    const realLab = await registerNewLabAccount({
      labName: 'Mercy Clinical Lab',
      country: 'NG',
      timezone: 'Africa/Lagos',
      adminName: 'Dr. Grace Obi',
      adminEmail: 'grace@mercy.lab',
      adminPassword: 'RealLabPassword1!',
    });

    // Simulate a crashed prior run: labs row marked live + lab_departments exist, zero assays/runs/tickets
    getTbl('labs').push({ id: DEMO_LAB_ID, name: DEMO_LAB_NAME, is_demo: 1, status: 'live' });
    getTbl('lab_departments').push({ id: 'dept-b-chem', lab_id: DEMO_LAB_ID, code: 'CHEM_PATH', name: 'Chemical Pathology' });
    getTbl('lab_departments').push({ id: 'dept-b-immuno', lab_id: DEMO_LAB_ID, code: 'IMMUNO', name: 'Immunoassay' });

    const recovered = await provisionPrecisionPathDemoLab({ wipeLegacyCohortA: true });
    expect(recovered.status).toBe('PROVISIONED');
    expect(recovered.wipedLegacyCohortA).toBe(false);

    // Demo lab now has assays, QC runs, tickets, and 15 staff
    expect(getTbl('lab_assays').filter((r) => r.lab_id === DEMO_LAB_ID).length).toBeGreaterThan(0);
    expect(getTbl('qc_runs').filter((r) => r.lab_id === DEMO_LAB_ID).length).toBeGreaterThan(100);
    expect(getTbl('tickets').filter((r) => r.lab_id === DEMO_LAB_ID).length).toBeGreaterThan(0);
    expect(getTbl('lab_memberships').filter((r) => r.lab_id === DEMO_LAB_ID)).toHaveLength(15);

    // Real lab was completely untouched
    expect(getTbl('labs').some((r) => r.id === realLab.session.labId)).toBe(true);
    expect(getTbl('user_accounts').some((r) => r.email === 'grace@mercy.lab')).toBe(true);
  });

  it('clears legacy Cohort B (lab-demo-diagnostics, defaulted is_demo=0 by v025) so both judge logins succeed', async () => {
    // Legacy Cohort B rows defaulted to is_demo = 0 when v025 added labs.is_demo
    getTbl('labs').push({ id: 'lab-demo-diagnostics', name: 'Old Cohort B', is_demo: 0, status: 'live' });
    getTbl('lab_departments').push({ id: 'dept-b-chem', lab_id: 'lab-demo-diagnostics', code: 'CHEM_PATH', name: 'Chemical Pathology' });
    getTbl('instruments').push({ id: 'inst-selectra-prom', lab_id: 'lab-demo-diagnostics', name: 'Selectra ProM' });
    getTbl('panel_analytes').push({ id: 'pa-b-1', lab_id: 'lab-demo-diagnostics', panel_id: 'panel-b-lft', analyte_id: 'an-alt' });

    const prov = await provisionPrecisionPathDemoLab({ wipeLegacyCohortA: true });
    expect(prov.status).toBe('PROVISIONED');
    expect(prov.wipedLegacyCohortA).toBe(true);

    const dirLogin = await signInWithPassword({ email: JUDGE_DIRECTOR_EMAIL, password: JUDGE_DIRECTOR_PASSWORD });
    const sciLogin = await signInWithPassword({ email: JUDGE_SCIENTIST_EMAIL, password: JUDGE_SCIENTIST_PASSWORD });
    expect(dirLogin.session.labId).toBe(DEMO_LAB_ID);
    expect(sciLogin.session.labId).toBe(DEMO_LAB_ID);
  });
});
