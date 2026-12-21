import { beforeEach, describe, expect, it, vi } from 'vitest';

interface SqlLogEntry {
  query: string;
  params: unknown[];
}

const sqlLog: SqlLogEntry[] = [];
const auditRows: Record<string, unknown>[] = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          bound.push(...args);
        }),
        execute: vi.fn(async () => {
          sqlLog.push({ query, params: [...bound] });
          if (/SELECT \* FROM `audit_ledger`/i.test(query)) {
            return { rows: auditRows.slice(-1) };
          }
          if (/INSERT INTO `audit_ledger`/i.test(query)) {
            auditRows.push({
              event_id: bound[0],
              seq_no: bound[1],
              event_ts: bound[2],
              actor_account_id: bound[3],
              event_type: bound[4],
              entity_ref: bound[5],
              payload_json: bound[6],
              prev_hash: bound[7],
              entry_hash: bound[8],
            });
          }
          if (/^\s*SELECT\b/i.test(query)) {
            return { rows: [] };
          }
          return { rows: { affectedRows: 1 } };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));

vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import {
  createScopedRepo,
  CrossTenantAccessError,
  getTenantScopedTables,
  ScopedActor,
  UnauthorizedActionError,
} from '../src/storage/scopedRepo';
import { hashSignoffPin, verifySignoffPinState } from '../src/services/pinCrypto';

const LAB_A_DIRECTOR: ScopedActor = {
  accountId: 'acc-dir-a',
  labId: 'lab-a',
  role: 'director',
  status: 'active',
};

const LAB_A_TECH: ScopedActor = {
  accountId: 'acc-tech-a',
  labId: 'lab-a',
  role: 'technician',
  status: 'active',
};

const PLATFORM_ADMIN_OPT_IN: ScopedActor = {
  accountId: 'acc-platform',
  labId: 'platform',
  role: 'platform_admin',
  status: 'active',
  isPlatformAdmin: true,
  supportAccessEnabled: true,
  supportAccessExpiresAt: '2099-01-01T00:00:00Z',
};

describe('Multi-Tenant Isolation & ScopedRepo Guardrails', () => {
  beforeEach(() => {
    sqlLog.length = 0;
    auditRows.length = 0;
  });

  it('injects WHERE lab_id = ? across every tenant-scoped table and blocks global tables', async () => {
    const repo = createScopedRepo('lab-a', LAB_A_DIRECTOR);
    const tenantTables = getTenantScopedTables();
    for (const table of tenantTables) {
      await repo.selectByLab(table);
    }
    expect(sqlLog).toHaveLength(tenantTables.length);
    for (const entry of sqlLog) {
      expect(entry.query).toContain('WHERE `lab_id` = ?');
      expect(entry.params[0]).toBe('lab-a');
    }
    await expect(repo.selectByLab('labs')).rejects.toThrow(/global table/i);
    await expect(repo.selectByLab('platform_admins')).rejects.toThrow(/global table/i);
  });

  it('denies opening ScopedRepo for Lab B as a Lab A user', () => {
    expect(() => createScopedRepo('lab-b', LAB_A_DIRECTOR)).toThrow(CrossTenantAccessError);
  });

  it('blocks cross-tenant assertTenant / insertByLab and writes ACCESS_DENIED_CROSS_TENANT audit rows', async () => {
    const repo = createScopedRepo('lab-a', LAB_A_DIRECTOR);
    await expect(repo.assertTenant('lab-b', 'qc_runs:xyz')).rejects.toThrow(CrossTenantAccessError);
    expect(auditRows.some((r) => r.event_type === 'ACCESS_DENIED_CROSS_TENANT')).toBe(true);

    await expect(
      repo.insertByLab('lab_assays', ['id', 'lab_id', 'code'], ['a1', 'lab-b', 'ALT']),
    ).rejects.toThrow(CrossTenantAccessError);
  });

  it('blocks unauthorized capability calls and logs ACCESS_DENIED_CAPABILITY', async () => {
    const techRepo = createScopedRepo('lab-a', LAB_A_TECH);
    await expect(
      techRepo.requireCapability('inventory.requisition_approve'),
    ).rejects.toThrow(UnauthorizedActionError);
    expect(auditRows.some((r) => r.event_type === 'ACCESS_DENIED_CAPABILITY')).toBe(true);
  });

  it('enforces strictly read-only opt-in Platform Admin support access', async () => {
    const supportRepo = createScopedRepo('lab-b', PLATFORM_ADMIN_OPT_IN);
    expect(supportRepo.isReadOnlySupport).toBe(true);
    await expect(supportRepo.selectByLab('lab_assays')).resolves.toEqual([]);
    await expect(
      supportRepo.insertByLab('lab_assays', ['id', 'code'], ['1', 'ALT']),
    ).rejects.toThrow(UnauthorizedActionError);
    await expect(
      supportRepo.updateByIdAndLab('lab_assays', '1', '`code` = ?', ['AST']),
    ).rejects.toThrow(UnauthorizedActionError);
  });
});

describe('Salted scrypt Lab Sign-Off PIN & Rate Limiting', () => {
  it('hashes PINs with random salt, verifies correctly, and locks after 5 failures for 15 minutes', () => {
    const hashed = hashSignoffPin('2468');
    expect(hashed.pinHash).not.toContain('2468');
    expect(hashed.pinSalt).toHaveLength(32);

    const now = Date.parse('2026-12-21T10:00:00Z');
    const ok = verifySignoffPinState(
      '2468',
      { ...hashed, failedAttempts: 0, lockedUntil: null },
      now,
    );
    expect(ok.verified).toBe(true);

    let failedAttempts = 0;
    let lockedUntil: string | null = null;
    for (let i = 1; i <= 5; i += 1) {
      const res = verifySignoffPinState(
        '0000',
        { ...hashed, failedAttempts, lockedUntil },
        now,
      );
      expect(res.verified).toBe(false);
      failedAttempts = res.failedAttempts;
      lockedUntil = res.lockedUntil;
    }
    expect(lockedUntil).not.toBeNull();

    // Even right PIN rejected while locked out
    const blocked = verifySignoffPinState(
      '2468',
      { ...hashed, failedAttempts, lockedUntil },
      now + 60_000,
    );
    expect(blocked.verified).toBe(false);
    expect(blocked.locked).toBe(true);

    // Allowed again after 15 minutes
    const afterCooldown = verifySignoffPinState(
      '2468',
      { ...hashed, failedAttempts, lockedUntil },
      now + 16 * 60_000,
    );
    expect(afterCooldown.verified).toBe(true);
  });
});
