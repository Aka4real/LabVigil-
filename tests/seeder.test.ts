import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const sqlTables = new Map<string, Row[]>();
const sqlLog: Array<{ query: string; params: unknown[] }> = [];
const kvsStore = new Map<string, unknown>();
const pushedEvents: Array<{ body: Record<string, unknown> }> = [];

let jiraMode: 'SUCCESS' | 'OFFLINE' = 'SUCCESS';
const jiraCalls: Array<{ method: string; path: string }> = [];

function getTable(name: string): Row[] {
  let rows = sqlTables.get(name);
  if (!rows) {
    rows = [];
    sqlTables.set(name, rows);
  }
  return rows;
}

function executeInMemorySql(query: string, params: unknown[]) {
  sqlLog.push({ query, params: [...params] });

  // DELETE FROM `table`
  const deleteMatch = query.match(/^DELETE\s+FROM\s+`([a-z0-9_]+)`$/i);
  if (deleteMatch) {
    const table = getTable(deleteMatch[1]!);
    const affectedRows = table.length;
    table.length = 0;
    return { rows: { affectedRows, fieldCount: 0, info: '', insertId: 0, serverStatus: 2, warningStatus: 0 } };
  }

  // INSERT [IGNORE] INTO `table` (`col1`, `col2`, ...) VALUES (?, ...), (?, ...)
  const insertMatch = query.match(
    /^INSERT(?:\s+IGNORE)?\s+INTO\s+`([a-z0-9_]+)`\s*\(([^)]+)\)\s*VALUES\s*(.+)$/i,
  );
  if (insertMatch) {
    const tableName = insertMatch[1]!;
    const cols = insertMatch[2]!.split(',').map((c) => c.trim().replace(/`/g, ''));
    const tupleCount = (insertMatch[3]!.match(/\([^)]*\)/g) ?? []).length;
    const table = getTable(tableName);
    let cursor = 0;
    for (let t = 0; t < tupleCount; t += 1) {
      const row: Row = {};
      for (const col of cols) {
        row[col] = params[cursor];
        cursor += 1;
      }
      table.push(row);
    }
    return {
      rows: { affectedRows: tupleCount, fieldCount: 0, info: '', insertId: 0, serverStatus: 2, warningStatus: 0 },
    };
  }

  // SELECT COUNT(*) AS cnt FROM `table`
  const countMatch = query.match(/^SELECT\s+COUNT\(\*\)\s+AS\s+cnt\s+FROM\s+`([a-z0-9_]+)`$/i);
  if (countMatch) {
    return { rows: [{ cnt: getTable(countMatch[1]!).length }] };
  }

  // SELECT * FROM `table` [WHERE col = ?] [ORDER BY ...] [LIMIT ?]
  const selectMatch = query.match(
    /^SELECT\s+\*\s+FROM\s+`([a-z0-9_]+)`(?:\s+WHERE\s+`?([a-z0-9_]+)`?\s*=\s*\?)?(?:\s+ORDER\s+BY\s+([a-z0-9_]+)\s+(ASC|DESC)(?:,\s*[a-z0-9_]+\s+(?:ASC|DESC))*)?(?:\s+LIMIT\s+(\?|\d+))?$/i,
  );
  if (selectMatch) {
    const tableName = selectMatch[1]!;
    const whereCol = selectMatch[2];
    const orderCol = selectMatch[3];
    const orderDir = selectMatch[4]?.toUpperCase();
    const limitToken = selectMatch[5];

    let rows = [...getTable(tableName)];
    let paramIdx = 0;
    if (whereCol) {
      const target = params[paramIdx];
      paramIdx += 1;
      rows = rows.filter((r) => r[whereCol] === target);
    }
    if (orderCol) {
      rows.sort((a, b) => {
        const av = a[orderCol];
        const bv = b[orderCol];
        if (typeof av === 'number' && typeof bv === 'number') {
          return orderDir === 'DESC' ? bv - av : av - bv;
        }
        return orderDir === 'DESC'
          ? String(bv ?? '').localeCompare(String(av ?? ''))
          : String(av ?? '').localeCompare(String(bv ?? ''));
      });
    }
    if (limitToken) {
      const limitVal = limitToken === '?' ? Number(params[paramIdx]) : Number(limitToken);
      rows = rows.slice(0, limitVal);
    }
    return { rows };
  }

  throw new Error(`Unsupported mock SQL statement: ${query}`);
}

vi.mock('@forge/sql', () => {
  const migrations: Array<{ name: string; ddl: string }> = [];
  const runner = {
    enqueue: vi.fn((name: string, ddl: string) => {
      migrations.push({ name, ddl });
      return runner;
    }),
    run: vi.fn(async () => migrations.map((m) => m.name)),
    list: vi.fn(async () =>
      migrations.map((m, idx) => ({
        id: idx + 1,
        name: m.name,
        migratedAt: new Date('2026-12-01T07:00:00.000Z'),
      })),
    ),
  };

  return {
    migrationRunner: runner,
    sql: {
      prepare: vi.fn((query: string) => {
        const bound: unknown[] = [];
        return {
          bindParams: vi.fn((...args: unknown[]) => {
            bound.push(...args);
          }),
          execute: vi.fn(async () => executeInMemorySql(query, bound)),
        };
      }),
    },
  };
});

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(async (key: string) => kvsStore.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      kvsStore.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      kvsStore.delete(key);
    }),
  },
}));

vi.mock('@forge/events', () => {
  class MockInvocationError {
    retryAfter?: number;
    retryReason?: string;
    retryData?: unknown;
    constructor(opts: { retryAfter?: number; retryReason?: string; retryData?: unknown }) {
      this.retryAfter = opts.retryAfter;
      this.retryReason = opts.retryReason;
      this.retryData = opts.retryData;
    }
  }
  class MockQueue {
    async push(event: { body: Record<string, unknown> }) {
      pushedEvents.push(event);
      return { jobId: `job-${pushedEvents.length}` };
    }
  }
  return {
    Queue: MockQueue,
    InvocationError: MockInvocationError,
    InvocationErrorCode: { FUNCTION_RETRY_REQUEST: 'FUNCTION_RETRY_REQUEST' },
  };
});

vi.mock('@forge/resolver', () => {
  class MockResolver {
    private defs: Record<string, (req?: unknown) => Promise<unknown>> = {};
    define(name: string, fn: (req?: unknown) => Promise<unknown>) {
      this.defs[name] = fn;
    }
    getDefinitions() {
      return this.defs;
    }
  }
  return { default: MockResolver };
});

vi.mock('@forge/api', () => {
  const makeResponse = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : `HTTP ${status}`,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

  const client = {
    requestJira: vi.fn(async (routeObj: { value: string }, init?: { method?: string }) => {
      const method = init?.method ?? 'GET';
      jiraCalls.push({ method, path: routeObj.value });

      if (jiraMode === 'OFFLINE') {
        return makeResponse(503, { error: 'Unavailable' });
      }
      if (routeObj.value.startsWith('/rest/api/3/project/search')) {
        return makeResponse(200, { values: [{ key: 'LAB', archived: false }] });
      }
      if (routeObj.value.includes('/createmeta/LAB/issuetypes')) {
        return makeResponse(200, {
          issueTypes: [
            { id: '1', name: 'Sub-task', subtask: true },
            { id: '10002', name: 'Task', subtask: false },
          ],
        });
      }
      if (routeObj.value === '/rest/api/3/issue' && method === 'POST') {
        return makeResponse(201, { id: '50042', key: 'LAB-42' });
      }
      return makeResponse(404, { error: 'Not found' });
    }),
  };

  const api = {
    asApp: () => client,
    asUser: () => client,
  };

  const route = (strings: TemplateStringsArray, ...values: unknown[]) => {
    let out = '';
    strings.forEach((part, idx) => {
      out += part;
      if (idx < values.length) {
        out += encodeURIComponent(String(values[idx]));
      }
    });
    return { value: out };
  };

  return { default: api, asApp: api.asApp, asUser: api.asUser, route };
});

import { verifyAuditChain } from '../src/engine/auditChain';
import { scanPayloadForPhi } from '../src/engine/phiGuard';
import { evaluateQcRun } from '../src/engine/westgard';
import { asyncWorkerHandler, uiResolver, workflowGateHandler } from '../src/index';
import {
  ALLOWED_TABLES,
  assertSingleStatementSql,
  getAllTableRowCounts,
  getAssayByCode,
  getCapaByJiraKey,
  listAllReagentLots,
  listAssays,
  listAuditLedger,
  listControlLimitVersionsByAssay,
  listEnvSensorLogs,
  listLookbackSpecimensByCapaId,
  listLtlvStudiesByAssay,
  listPtEvents,
  listQcRunsByAssay,
  listStaffCompetencies,
} from '../src/storage/repo';
import { SEED_IDS, seedDemoData } from '../src/services/seeder';

describe('Async Synthetic Demo Seeder & Clean Reset (src/services/seeder.ts)', () => {
  beforeEach(() => {
    sqlTables.clear();
    sqlLog.length = 0;
    kvsStore.clear();
    pushedEvents.length = 0;
    jiraCalls.length = 0;
    jiraMode = 'SUCCESS';
  });

  it('seeds all 12 tables via asyncWorkerHandler (event.body) in <10s with exact clinical cohort, Jira CAPA, and intact 12-row SHA-256 chain', async () => {
    const startMs = Date.now();

    const seedRes = await asyncWorkerHandler({
      body: { type: 'SEED_DEMO_DATA', actorAccountId: 'judge-01' },
      jobId: 'job-seed-1',
      eventId: 'evt-seed-1',
      queueName: 'labvigil-async-queue',
    } as never);

    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(10_000);
    expect(seedRes).toMatchObject({
      status: 'SEEDED',
      seeded: true,
      jiraIssueKey: 'LAB-42',
      jiraIssueId: '50042',
      jiraIssueCreated: true,
      auditChainStatus: 'CHAIN_INTACT',
    });

    // Verify dynamic Jira createmeta lookup happened before POST /rest/api/3/issue
    expect(jiraCalls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /rest/api/3/project/search?maxResults=25',
      'GET /rest/api/3/issue/createmeta/LAB/issuetypes?maxResults=50',
      'POST /rest/api/3/issue',
    ]);

    // Verify EVERY SQL query executed was strictly single-statement TiDB compliant (1 DELETE/table + 12 batch INSERTs)
    expect(sqlLog.length).toBeLessThanOrEqual(ALLOWED_TABLES.length + 20);
    for (const entry of sqlLog) {
      expect(() => assertSingleStatementSql(entry.query)).not.toThrow();
    }

    // 1. All 7 multi-department assays + POCT-ICU-04
    const assays = await listAssays();
    expect(assays).toHaveLength(8);
    expect(assays.map((a) => a.code).sort()).toEqual([
      'AST',
      'GLU',
      'HBA1C',
      'HGB',
      'INR',
      'K',
      'NA',
      'POCT-ICU-04',
    ]);

    const hba1c = (await getAssayByCode('HBA1C'))!;
    expect(hba1c.teaPct).toBe(8.0);
    expect(hba1c.sigmaScore).toBe(3.98);
    expect(hba1c.qgiScore).toBe(0.54);
    expect(hba1c.lockStatus).toBe('IN_CONTROL');

    const hgb = (await getAssayByCode('HGB'))!;
    expect(hgb.sigmaScore).toBe(3.46);
    expect(hgb.qgiScore).toBe(0.26);

    const inr = (await getAssayByCode('INR'))!;
    expect(inr.ep26Exempt).toBe(true);
    expect(inr.sigmaScore).toBe(6.57);

    const poct = (await getAssayByCode('POCT-ICU-04'))!;
    expect(poct.isPoct).toBe(true);
    expect(poct.deliveryPoint).toBe('ICU Ward 4B');

    // 2. HbA1c Runs 1-9 ending cleanly on Run 9 1_2s warning ONLY (ready for live Judge Run 10!)
    const hba1cRuns = await listQcRunsByAssay(SEED_IDS.assays.HBA1C);
    expect(hba1cRuns).toHaveLength(9);
    expect(hba1cRuns.slice(0, 8).every((r) => r.verdict === 'ACCEPT')).toBe(true);

    const run9 = hba1cRuns[8]!;
    expect(run9.runSeq).toBe(9);
    expect(run9.l1Value).toBe(6.22);
    expect(run9.l1Z).toBe(2.2);
    expect(run9.l2Value).toBe(9.69);
    expect(run9.l2Z).toBe(1.1875);
    expect(run9.verdict).toBe('WARNING');
    expect(run9.warnings.map((w) => w.rule)).toEqual(['1_2s']);
    expect(run9.rejections).toHaveLength(0);

    // Confirm Live Judge Run 10 (6.24% / 9.72%) against seeded history triggers 2_2s + 4_1s + 8_x!
    const limitVersions = await listControlLimitVersionsByAssay(SEED_IDS.assays.HBA1C);
    const liveRun10 = evaluateQcRun({
      assayId: hba1c.id,
      assayCode: 'HBA1C',
      runSeq: 10,
      runTimestamp: '2026-12-01T09:00:00.000Z',
      reagentLotId: SEED_IDS.reagentLots.HBA1C_04,
      currentLockStatus: hba1c.lockStatus,
      observations: [
        { levelNo: 1, value: 6.24 },
        { levelNo: 2, value: 9.72 },
      ],
      limitVersions,
      history: hba1cRuns.map((r) => ({
        runSeq: r.runSeq,
        runTimestamp: r.runTimestamp,
        verdict: r.verdict,
        reagentLotId: r.reagentLotId,
        policyVersion: r.policyVersion,
        observations: [
          { levelNo: 1, zScore: r.l1Z, value: r.l1Value, limitVersionId: r.limitVersionL1Id },
          { levelNo: 2, zScore: r.l2Z, value: r.l2Value, limitVersionId: r.limitVersionL2Id },
        ],
      })),
      policy: {
        mode: hba1c.ruleMode,
        policyVersion: hba1c.policyVersion,
        controlLevels: 2,
        activeRules: hba1c.activeRules,
        warningRules: ['1_2s'],
      },
    });
    expect(liveRun10.verdict).toBe('REJECT');
    expect(liveRun10.nextLockStatus).toBe('OUT_OF_CONTROL');
    expect(liveRun10.violatedRules).toEqual(expect.arrayContaining(['2_2s', '4_1s', '8_x']));

    // 3. 4-Lot EP26 +5.86% cumulative drift sequence
    const ltlvStudies = await listLtlvStudiesByAssay(SEED_IDS.assays.HBA1C);
    expect(ltlvStudies).toHaveLength(3);
    expect(ltlvStudies.map((s) => s.meanBiasPct)).toEqual([1.9, 2.0, 1.85]);
    expect(ltlvStudies.map((s) => s.cumulativeDriftPct)).toEqual([1.9, 3.94, 5.86]);
    expect(ltlvStudies[2]!.pairwisePass).toBe(true);
    expect(ltlvStudies[2]!.cumulativePass).toBe(false);

    // 4. CLIA 2025 PT events (including HGB 2-of-3 streak & 100% Blood Bank)
    const ptEvents = await listPtEvents();
    expect(ptEvents.length).toBeGreaterThanOrEqual(8);
    expect(ptEvents.some((p) => p.unsuccessfulStreakFlag && p.assayId === SEED_IDS.assays.HGB)).toBe(true);
    const bbPt = ptEvents.find((p) => p.assayId === 'UNEXPECTED_ANTIBODY');
    expect(bbPt?.passThresholdPct).toBe(100);
    expect(bbPt?.retentionUntil).toBe('2036-10-05');

    // 5. FRIDGE-CHEM-02 excursion + auto-quarantined reagent lots
    const envLogs = await listEnvSensorLogs();
    const fridge02 = envLogs.find((e) => e.storageUnitId === 'FRIDGE-CHEM-02');
    expect(fridge02?.excursionFlag).toBe(true);
    expect(fridge02?.recordedMaxC).toBe(10.4);
    const allLots = await listAllReagentLots();
    const fridge02Lots = allLots.filter((l) => l.storageUnitId === 'FRIDGE-CHEM-02');
    expect(fridge02Lots.length).toBeGreaterThanOrEqual(2);
    expect(fridge02Lots.every((l) => l.status === 'QUARANTINED_TEMP')).toBe(true);

    // 6. 4 CLIA 6-element competency profiles (including POCT_RN_BSN + OVERDUE_HOLD)
    const competencies = await listStaffCompetencies();
    expect(competencies).toHaveLength(4);
    expect(competencies.map((c) => c.authStatus).sort()).toEqual([
      'AUTHORIZED',
      'AUTHORIZED',
      'DUE_SOON',
      'OVERDUE_HOLD',
    ]);
    const poctNurse = competencies.find((c) => c.roleType === 'POCT_RN_BSN');
    expect(poctNurse?.isPoct).toBe(true);
    expect(poctNurse?.virtualObsUsed).toBe(true);

    // 7. Linked Jira CAPA + 18 opaque accessions (ACC-2026-0412 RCV breach) + workflow gate block
    const capa = (await getCapaByJiraKey('LAB-42'))!;
    expect(capa).toBeTruthy();
    expect(capa.aggregateSpecimenCount).toBe(18);
    const specimens = await listLookbackSpecimensByCapaId(capa.id);
    expect(specimens).toHaveLength(18);
    const acc412 = specimens.find((s) => s.accessionToken === 'ACC-2026-0412')!;
    expect(acc412.originalValue).toBe(6.8);
    expect(acc412.retestValue).toBe(6.3);
    expect(acc412.pctShift).toBe(-7.35);
    expect(acc412.rcvThresholdPct).toBe(6.41);
    expect(acc412.exceedsRcv).toBe(true);
    expect(acc412.disposition).toBe('CORRECTED_REPORT_REQUIRED');

    // Workflow validator must block premature closure of LAB-42 and pass unrelated Jira keys
    const blockedGate = await workflowGateHandler({ issue: { key: 'LAB-42' } });
    expect(blockedGate.result).toBe(false);
    expect(blockedGate.errorMessage).toContain('LAB-42');
    const unrelatedGate = await workflowGateHandler({ issue: { key: 'PROJ-999' } });
    expect(unrelatedGate.result).toBe(true);

    // 8. 12 SHA-256 genesis audit rows round-tripped through SQL DATETIME mapper
    const ledger = await listAuditLedger();
    expect(ledger).toHaveLength(12);
    const chainCheck = verifyAuditChain(ledger);
    expect(chainCheck.status).toBe('CHAIN_INTACT');
    expect(chainCheck.verifiedCount).toBe(12);

    // 9. Zero-PHI audit across entire seeded database
    expect(scanPayloadForPhi({ assays, competencies, capa, specimens, ledger }, 'seed').safe).toBe(true);
  });

  it('is idempotent on repeat SEED_DEMO_DATA and cleanly resets + re-seeds via RESET_DEMO_DATA in <10s', async () => {
    // Seed once
    const first = await asyncWorkerHandler({
      body: { type: 'SEED_DEMO_DATA' },
      jobId: 'j1',
      eventId: 'e1',
      queueName: 'labvigil-async-queue',
    } as never);
    expect(first).toMatchObject({ status: 'SEEDED' });

    // Second seed short-circuits cleanly without duplicating rows or creating extra Jira issues
    const jiraCallsBefore = jiraCalls.length;
    const second = await asyncWorkerHandler({
      body: { type: 'SEED_DEMO_DATA' },
      jobId: 'j2',
      eventId: 'e2',
      queueName: 'labvigil-async-queue',
    } as never);
    expect(second).toMatchObject({ status: 'ALREADY_SEEDED' });
    expect(jiraCalls.length).toBe(jiraCallsBefore);
    expect((await listAssays())).toHaveLength(8);

    // Reset clears all 12 tables and KVS markers
    const resetRes = await asyncWorkerHandler({
      body: { type: 'RESET_DEMO_DATA' },
      jobId: 'j3',
      eventId: 'e3',
      queueName: 'labvigil-async-queue',
    } as never);
    expect(resetRes).toMatchObject({ status: 'RESET_COMPLETE' });
    const countsAfterReset = await getAllTableRowCounts();
    for (const count of Object.values(countsAfterReset)) {
      expect(count).toBe(0);
    }

    // Re-seed after reset succeeds cleanly
    const reseed = await asyncWorkerHandler({
      body: { type: 'SEED_DEMO_DATA' },
      jobId: 'j4',
      eventId: 'e4',
      queueName: 'labvigil-async-queue',
    } as never);
    expect(reseed).toMatchObject({ status: 'SEEDED', auditChainStatus: 'CHAIN_INTACT' });
    expect((await listAuditLedger())).toHaveLength(12);
  });

  it('falls back cleanly to synthetic Jira key LAB-1 when Jira API is unavailable', async () => {
    jiraMode = 'OFFLINE';
    const res = await seedDemoData({ createJiraIssue: true });
    expect(res.status).toBe('SEEDED');
    expect(res.jiraIssueCreated).toBe(false);
    expect(res.jiraIssueKey).toBe('LAB-1');
    expect(await getCapaByJiraKey('LAB-1')).toBeTruthy();
  });

  it('enqueues SEED_DEMO_DATA and RESET_DEMO_DATA from uiResolver handlers', async () => {
    const defs = uiResolver as unknown as Record<string, (req?: unknown) => Promise<Record<string, unknown>>>;
    const seedQueued = await defs.triggerSeedDemo!({
      payload: { projectKey: 'LAB', force: true },
      context: { accountId: 'acc-123' },
    });
    expect(seedQueued).toEqual({ status: 'SEED_QUEUED', queuedJobId: 'job-1' });
    expect(pushedEvents[0]?.body).toMatchObject({
      type: 'SEED_DEMO_DATA',
      projectKey: 'LAB',
      force: true,
      actorAccountId: 'acc-123',
    });

    const resetQueued = await defs.triggerResetDemo!({ context: { accountId: 'acc-123' } });
    expect(resetQueued).toEqual({ status: 'RESET_QUEUED', queuedJobId: 'job-2' });
    expect(pushedEvents[1]?.body).toMatchObject({ type: 'RESET_DEMO_DATA' });
  });
});
