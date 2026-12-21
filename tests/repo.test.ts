import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ExecutedSqlCall {
  query: string;
  params: unknown[];
}

const executedCalls: ExecutedSqlCall[] = [];
let mockSelectRows: Record<string, unknown>[] = [];
let mockAffectedRows = 1;

vi.mock('@forge/sql', () => {
  return {
    sql: {
      prepare: vi.fn((query: string) => {
        const bound: unknown[] = [];
        return {
          bindParams: vi.fn((...args: unknown[]) => {
            bound.push(...args);
          }),
          execute: vi.fn(async () => {
            executedCalls.push({ query, params: [...bound] });
            if (/^\s*SELECT\b/i.test(query)) {
              return { rows: mockSelectRows };
            }
            return {
              rows: {
                affectedRows: mockAffectedRows,
                fieldCount: 0,
                info: '',
                insertId: 0,
                serverStatus: 2,
                warningStatus: 0,
              },
            };
          }),
        };
      }),
    },
    migrationRunner: {
      enqueue: vi.fn(),
      run: vi.fn(),
      list: vi.fn(),
    },
  };
});

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  },
}));

import { verifyAuditChain } from '../src/engine/auditChain';
import { PhiGuardBlockedError } from '../src/engine/phiGuard';
import {
  ALLOWED_TABLES,
  appendAuditEntry,
  assertSingleStatementSql,
  batchInsert,
  fromMySqlDateTime,
  listAuditLedger,
  normalizeSecondPrecisionIso,
  OptimisticLockConflictError,
  SingleStatementSqlError,
  toMySqlDateTime,
  truncateAllTables,
  updateAssayWithOptimisticLock,
  updateCapaWithOptimisticLock,
} from '../src/storage/repo';

describe('Forge SQL Repository (src/storage/repo.ts)', () => {
  beforeEach(() => {
    executedCalls.length = 0;
    mockSelectRows = [];
    mockAffectedRows = 1;
  });

  describe('Single-statement TiDB guardrail', () => {
    it('allows single parameterized queries and semicolons inside quoted string literals', () => {
      expect(() =>
        assertSingleStatementSql('SELECT * FROM `lab_assays` WHERE code = ?'),
      ).not.toThrow();
      expect(() =>
        assertSingleStatementSql("UPDATE `capa_records` SET note = 'a; b' WHERE id = ?"),
      ).not.toThrow();
    });

    it('rejects multi-statement SQL batches and explicit transaction commands', () => {
      expect(() =>
        assertSingleStatementSql('SELECT 1; DELETE FROM lab_assays'),
      ).toThrow(SingleStatementSqlError);
      expect(() => assertSingleStatementSql('BEGIN')).toThrow(SingleStatementSqlError);
      expect(() => assertSingleStatementSql('START TRANSACTION')).toThrow(SingleStatementSqlError);
      expect(() => assertSingleStatementSql('COMMIT')).toThrow(SingleStatementSqlError);
      expect(() => assertSingleStatementSql('ROLLBACK')).toThrow(SingleStatementSqlError);
    });
  });

  describe('Multi-row batchInsert helper', () => {
    it('builds a single parameterized multi-row INSERT statement', async () => {
      mockAffectedRows = 2;
      const res = await batchInsert(
        'lab_assays',
        ['id', 'code', 'name'],
        [
          ['id-1', 'HBA1C', 'Hemoglobin A1c'],
          ['id-2', 'HGB', 'Hemoglobin'],
        ],
      );

      expect(res).toEqual({
        table: 'lab_assays',
        rowCount: 2,
        statementCount: 1,
        affectedRows: 2,
      });
      expect(executedCalls).toHaveLength(1);
      expect(executedCalls[0]!.query).toBe(
        'INSERT INTO `lab_assays` (`id`, `code`, `name`) VALUES (?, ?, ?), (?, ?, ?)',
      );
      expect(executedCalls[0]!.params).toEqual([
        'id-1',
        'HBA1C',
        'Hemoglobin A1c',
        'id-2',
        'HGB',
        'Hemoglobin',
      ]);
    });

    it('chunks large inserts into separate single-statement batches', async () => {
      mockAffectedRows = 2;
      const rows = [
        ['1', 'A'],
        ['2', 'B'],
        ['3', 'C'],
        ['4', 'D'],
        ['5', 'E'],
      ];
      const res = await batchInsert('pt_events', ['id', 'event_code'], rows, {
        chunkSize: 2,
        mode: 'INSERT_IGNORE',
      });

      expect(res.statementCount).toBe(3);
      expect(executedCalls).toHaveLength(3);
      expect(executedCalls[0]!.query).toMatch(/^INSERT IGNORE INTO `pt_events`/);
      expect(executedCalls[2]!.params).toEqual(['5', 'E']);
    });

    it('rejects unknown tables, unsafe column identifiers, and mismatched row arity', async () => {
      await expect(
        batchInsert('users_drop_table' as never, ['id'], [['1']]),
      ).rejects.toThrow(/allowlist/i);

      await expect(
        batchInsert('lab_assays', ['id; DROP TABLE'], [['1']]),
      ).rejects.toThrow(/Invalid SQL column/i);

      await expect(
        batchInsert('lab_assays', ['id', 'code'], [['only-one-val']]),
      ).rejects.toThrow(/expected 2/i);
    });
  });

  describe('Optimistic locking (WHERE id = ? AND version = ?)', () => {
    it('increments version on lab_assays when expected version matches', async () => {
      mockAffectedRows = 1;
      const res = await updateAssayWithOptimisticLock('assay-1', 3, {
        lockStatus: 'OUT_OF_CONTROL',
        goalPack: 'CAP_NGSP',
        sigmaScore: 2.78,
      });

      expect(res).toEqual({ updated: true, newVersion: 4 });
      expect(executedCalls).toHaveLength(1);
      expect(executedCalls[0]!.query).toContain('`version` = `version` + 1');
      expect(executedCalls[0]!.query).toContain('WHERE `id` = ? AND `version` = ?');
      expect(executedCalls[0]!.params.slice(-2)).toEqual(['assay-1', 3]);
    });

    it('throws OptimisticLockConflictError (409) on stale lab_assays version', async () => {
      mockAffectedRows = 0;
      await expect(
        updateAssayWithOptimisticLock('assay-1', 2, { lockStatus: 'IN_CONTROL' }),
      ).rejects.toThrow(OptimisticLockConflictError);

      try {
        await updateAssayWithOptimisticLock('assay-1', 2, { lockStatus: 'IN_CONTROL' });
      } catch (err) {
        expect(err).toBeInstanceOf(OptimisticLockConflictError);
        const conflict = err as OptimisticLockConflictError;
        expect(conflict.statusCode).toBe(409);
        expect(conflict.code).toBe('OPTIMISTIC_LOCK_CONFLICT');
        expect(conflict.expectedVersion).toBe(2);
      }
    });

    it('enforces optimistic locking and Zero-PHI guard on capa_records updates', async () => {
      // PHI must be blocked before any SQL call executes
      await expect(
        updateCapaWithOptimisticLock('capa-1', 1, {
          rootCause: 'Sample from Patient: Jane Doe SSN 123-45-6789 miscalibrated.',
        }),
      ).rejects.toThrow(PhiGuardBlockedError);
      expect(executedCalls).toHaveLength(0);

      // Valid de-identified update succeeds
      mockAffectedRows = 1;
      const ok = await updateCapaWithOptimisticLock('capa-1', 1, {
        rootCause: 'Cumulative reagent lot drift (+5.86%) on LOT-HBA1C-04 confirmed via EP26 review.',
        correctiveAction: 'Reverted analyzer to baseline reagent lot and completed recalibration.',
        gateReady: false,
      });
      expect(ok).toEqual({ updated: true, newVersion: 2 });

      // Stale version throws 409 conflict
      mockAffectedRows = 0;
      await expect(
        updateCapaWithOptimisticLock('capa-1', 1, { gateReady: true }),
      ).rejects.toThrow(OptimisticLockConflictError);
    });
  });

  describe('TiDB DATETIME round-trip & SHA-256 audit ledger', () => {
    it('round-trips MySQL DATETIME strings losslessly for SHA-256 hash verification', async () => {
      const ts = normalizeSecondPrecisionIso('2026-12-01T08:15:30.789Z');
      expect(ts).toBe('2026-12-01T08:15:30.000Z');
      const mysqlDt = toMySqlDateTime(ts);
      expect(mysqlDt).toBe('2026-12-01 08:15:30');
      expect(fromMySqlDateTime(mysqlDt)).toBe(ts);

      // Append first entry (empty ledger -> genesis hash)
      mockSelectRows = [];
      const first = await appendAuditEntry({
        eventId: 'evt-1',
        eventTs: ts,
        actorAccountId: 'acc-qa-1',
        eventType: 'QC_RUN_EVALUATED',
        entityRef: 'HBA1C:RUN-10',
        payload: { verdict: 'REJECT', rules: ['2_2s', '4_1s'] },
      });

      // Simulate reading the same row back from TiDB as MySQL DATETIME string
      mockSelectRows = [
        {
          event_id: first.eventId,
          seq_no: String(first.seqNo),
          event_ts: mysqlDt,
          actor_account_id: first.actorAccountId,
          event_type: first.eventType,
          entity_ref: first.entityRef,
          payload_json: first.payloadJson,
          prev_hash: first.prevHash,
          entry_hash: first.entryHash,
        },
      ];

      const fetched = await listAuditLedger();
      const verification = verifyAuditChain(fetched);
      expect(verification.status).toBe('CHAIN_INTACT');
      expect(verification.verifiedCount).toBe(1);
    });
  });

  describe('truncateAllTables', () => {
    it('executes one single-statement DELETE FROM per unique table in ALLOWED_TABLES', async () => {
      mockAffectedRows = 3;
      const deleted = await truncateAllTables();

      expect(executedCalls).toHaveLength(ALLOWED_TABLES.length);
      for (const call of executedCalls) {
        expect(call.query).toMatch(/^DELETE FROM `[a-z0-9_]+`$/);
      }
      for (const table of ALLOWED_TABLES) {
        expect(deleted[table]).toBe(3);
      }
    });
  });
});
