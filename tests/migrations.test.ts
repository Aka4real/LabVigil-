import { beforeEach, describe, expect, it, vi } from 'vitest';

const kvsStore = new Map<string, unknown>();
const enqueuedMigrations: Array<{ name: string; ddl: string }> = [];
const pushedQueueEvents: Array<{ body: Record<string, unknown> }> = [];
let shouldFailRun = false;

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(async (key: string) => kvsStore.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      kvsStore.set(key, value);
    }),
  },
}));

vi.mock('@forge/sql', () => {
  const runner = {
    enqueue: vi.fn((name: string, ddl: string) => {
      enqueuedMigrations.push({ name, ddl });
      return runner;
    }),
    run: vi.fn(async () => {
      if (shouldFailRun) {
        throw new Error('DDL rate limit exceeded');
      }
      return enqueuedMigrations.map((m) => m.name);
    }),
    list: vi.fn(async () =>
      enqueuedMigrations.map((m, idx) => ({
        id: idx + 1,
        name: m.name,
        migratedAt: new Date('2026-12-01T20:00:00.000Z'),
      })),
    ),
  };
  return { migrationRunner: runner };
});

vi.mock('@forge/events', () => {
  class MockInvocationError {
    public readonly retryAfter?: number;
    public readonly retryReason?: string;
    public readonly retryData?: Record<string, unknown>;
    constructor(opts: { retryAfter?: number; retryReason?: string; retryData?: Record<string, unknown> }) {
      this.retryAfter = opts.retryAfter;
      this.retryReason = opts.retryReason;
      this.retryData = opts.retryData;
    }
  }

  class MockQueue {
    public readonly key: string;
    constructor(opts: { key: string }) {
      this.key = opts.key;
    }
    async push(event: { body: Record<string, unknown> }) {
      pushedQueueEvents.push(event);
      return { jobId: 'job-test-001' };
    }
  }

  return {
    Queue: MockQueue,
    InvocationError: MockInvocationError,
    InvocationErrorCode: {
      FUNCTION_RETRY_REQUEST: 'FUNCTION_RETRY_REQUEST',
    },
  };
});

vi.mock('@forge/resolver', () => {
  class MockResolver {
    private defs: Record<string, (...args: unknown[]) => unknown> = {};
    define(name: string, fn: (...args: unknown[]) => unknown) {
      this.defs[name] = fn;
    }
    getDefinitions() {
      return this.defs;
    }
  }
  return { default: MockResolver };
});

import {
  applySchemaMigrations,
  ensureSchemaReady,
  isSchemaReady,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION_KEY,
} from '../src/storage/migrations';
import { asyncWorkerHandler, lifecycleHandler } from '../src/index';

describe('Forge SQL Schema Migrations (v001-v012)', () => {
  beforeEach(() => {
    kvsStore.clear();
    enqueuedMigrations.length = 0;
    pushedQueueEvents.length = 0;
    shouldFailRun = false;
  });

  it('preserves all 12 legacy v001-v012 tables and ensures every added migration is TiDB-compliant single-statement DDL', () => {
    expect(SCHEMA_MIGRATIONS.length).toBeGreaterThanOrEqual(12);

    const expectedLegacyTables = [
      'lab_assays',
      'qc_control_lots',
      'qc_control_limit_versions',
      'qc_runs',
      'reagent_lots',
      'reagent_ltlv_studies',
      'pt_events',
      'env_sensors_logs',
      'staff_competencies',
      'capa_records',
      'capa_lookback_specimens',
      'audit_ledger',
    ];

    const legacy = SCHEMA_MIGRATIONS.slice(0, 12);
    expect(legacy.map((m) => m.table)).toEqual(expectedLegacyTables);

    legacy.forEach((m, index) => {
      const prefix = `v${String(index + 1).padStart(3, '0')}_`;
      expect(m.name.startsWith(prefix)).toBe(true);
      expect(m.ddl).toContain(`CREATE TABLE IF NOT EXISTS ${m.table}`);
      expect(m.ddl).toMatch(/VARCHAR\(36\)\s+PRIMARY KEY/i);
      expect(m.ddl).not.toMatch(/FOREIGN\s+KEY/i);
      expect(m.ddl).not.toMatch(/AUTO_INCREMENT/i);
      expect(m.ddl.includes(';')).toBe(false);
    });

    const added = SCHEMA_MIGRATIONS.slice(12);
    for (const m of added) {
      expect(m.ddl).not.toMatch(/FOREIGN\s+KEY/i);
      expect(m.ddl).not.toMatch(/AUTO_INCREMENT/i);
      expect(m.ddl.includes(';')).toBe(false);
      if (/^\s*CREATE\s+TABLE/i.test(m.ddl)) {
        expect(m.ddl).toContain(`CREATE TABLE IF NOT EXISTS ${m.table}`);
        expect(m.ddl).toMatch(/VARCHAR\(36\)\s+PRIMARY KEY/i);
      } else {
        expect(m.ddl).toMatch(/^\s*ALTER\s+TABLE/i);
        expect(m.ddl).toMatch(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
      }
    }
  });

  it('runs all migrations via migrationRunner and sets schema KVS marker', async () => {
    expect(await isSchemaReady()).toBe(false);

    const first = await applySchemaMigrations();
    expect(first.skipped).toBe(false);
    expect(first.appliedCount).toBe(SCHEMA_MIGRATIONS.length);
    expect(enqueuedMigrations).toHaveLength(SCHEMA_MIGRATIONS.length);
    expect(kvsStore.has(SCHEMA_VERSION_KEY)).toBe(true);
    expect(await isSchemaReady()).toBe(true);

    // Subsequent call short-circuits cleanly
    const second = await applySchemaMigrations();
    expect(second.skipped).toBe(true);
    expect(enqueuedMigrations).toHaveLength(SCHEMA_MIGRATIONS.length);
  });

  it('enqueues RUN_MIGRATIONS on install/upgrade and short-circuits hourly watchdog once schema marker is set', async () => {
    const installRes = await lifecycleHandler({ eventType: 'avi:forge:installed:app' });
    expect(installRes.status).toBe('MIGRATION_QUEUED');
    expect(pushedQueueEvents).toHaveLength(1);
    expect(pushedQueueEvents[0]?.body.type).toBe('RUN_MIGRATIONS');

    // Watchdog before migrations complete should enqueue
    const watchdogBefore = await lifecycleHandler({ context: { moduleKey: 'labvigil-schema-watchdog' } });
    expect(watchdogBefore.status).toBe('MIGRATION_QUEUED');
    expect(pushedQueueEvents).toHaveLength(2);

    // Run async worker reading event.body (@forge/events v2+)
    const workerRes = await asyncWorkerHandler({
      body: { type: 'RUN_MIGRATIONS' },
      jobId: 'job-test-001',
      eventId: 'evt-1',
      queueName: 'labvigil-async-queue',
    } as never);
    expect(workerRes).toEqual({
      status: 'MIGRATIONS_APPLIED',
      version: 'v012',
      appliedCount: SCHEMA_MIGRATIONS.length,
    });

    // Watchdog after schema marker is set must short-circuit without pushing to queue
    const watchdogAfter = await lifecycleHandler({ context: { moduleKey: 'labvigil-schema-watchdog' } });
    expect(watchdogAfter.status).toBe('SCHEMA_ALREADY_READY');
    expect(pushedQueueEvents).toHaveLength(2);
  });

  it('returns InvocationError with exponential retry backoff when migrationRunner fails', async () => {
    shouldFailRun = true;
    const res = await asyncWorkerHandler({
      body: { type: 'RUN_MIGRATIONS' },
      jobId: 'job-test-002',
      eventId: 'evt-2',
      queueName: 'labvigil-async-queue',
      retryContext: { retryCount: 1, retryData: {}, retryReason: 'FUNCTION_RETRY_REQUEST' },
    } as never);

    expect(res).toMatchObject({
      retryAfter: 120,
      retryReason: 'FUNCTION_RETRY_REQUEST',
    });
  });

  it('ensureSchemaReady initializes schema on demand if not yet marked ready', async () => {
    expect(await ensureSchemaReady()).toBe(true);
    expect(await isSchemaReady()).toBe(true);
  });
});
