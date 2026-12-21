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

function parseWhereConditions(whereClause: string, params: unknown[]): {
  matches: (row: Row) => boolean;
  consumed: number;
} {
  let idx = 0;
  const cleaned = whereClause.trim();
  if (!cleaned) return { matches: () => true, consumed: 0 };

  const checks: Array<(row: Row) => boolean> = [];
  const parts = cleaned.split(/\s+AND\s+/i);
  for (const rawPart of parts) {
    const part = rawPart.replace(/^\(+|\)+$/g, '').trim();
    const mEqParam = part.match(/^`?([a-z0-9_]+)`?\s*=\s*\?$/i);
    if (mEqParam) {
      const col = mEqParam[1]!;
      const val = params[idx++];
      checks.push((r) => String(r[col] ?? '') === String(val ?? ''));
      continue;
    }
    const mEqLitStr = part.match(/^`?([a-z0-9_]+)`?\s*=\s*'([^']*)'$/i);
    if (mEqLitStr) {
      const [, col, lit] = mEqLitStr;
      checks.push((r) => String(r[col!] ?? '') === lit);
      continue;
    }
    const mEqLitNum = part.match(/^`?([a-z0-9_]+)`?\s*=\s*(\d+)$/i);
    if (mEqLitNum) {
      const [, col, lit] = mEqLitNum;
      checks.push((r) => Number(r[col!]) === Number(lit));
      continue;
    }
    const mNeqLitStr = part.match(/^`?([a-z0-9_]+)`?\s*!=\s*'([^']*)'$/i);
    if (mNeqLitStr) {
      const [, col, lit] = mNeqLitStr;
      checks.push((r) => String(r[col!] ?? '') !== lit);
      continue;
    }
    const mIsNull = part.match(/^`?([a-z0-9_]+)`?\s+IS\s+NULL$/i);
    if (mIsNull) {
      const col = mIsNull[1]!;
      checks.push((r) => r[col] === null || r[col] === undefined);
      continue;
    }
    const mGte = part.match(/^`?([a-z0-9_]+)`?\s*>=\s*\?$/i);
    if (mGte) {
      const col = mGte[1]!;
      const val = params[idx++];
      checks.push((r) => String(r[col] ?? '') >= String(val ?? ''));
      continue;
    }
    const mLte = part.match(/^`?([a-z0-9_]+)`?\s*<=\s*\?$/i);
    if (mLte) {
      const col = mLte[1]!;
      const val = params[idx++];
      checks.push((r) => String(r[col] ?? '') <= String(val ?? ''));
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
    const tblName = ins[1]!;
    const cols = ins[2]!.split(',').map((c) => c.trim().replace(/`/g, ''));
    const tuples = ins[3]!.match(/\([^)]*\)/g) ?? [];
    const tbl = getTbl(tblName);
    let cursor = 0;
    for (const tup of tuples) {
      const row: Row = {};
      const exprs = tup.slice(1, -1).split(',').map((s) => s.trim());
      for (let i = 0; i < cols.length; i += 1) {
        const expr = exprs[i] ?? '?';
        if (expr === '?') {
          row[cols[i]!] = params[cursor++];
        } else if (/^NULL$/i.test(expr)) {
          row[cols[i]!] = null;
        } else {
          row[cols[i]!] = expr.replace(/^'|'$/g, '');
        }
      }
      if (tblName === 'stock_ledger') {
        const dup = tbl.some(
          (r) =>
            r.lab_id === row.lab_id &&
            r.lot_id === row.lot_id &&
            r.ref_type === row.ref_type &&
            r.ref_id === row.ref_id,
        );
        if (dup) continue;
      }
      tbl.push(row);
    }
    return { rows: { affectedRows: tuples.length } };
  }

  const upd = q.match(/^UPDATE\s+`?([a-z0-9_]+)`?\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
  if (upd) {
    const tbl = getTbl(upd[1]!);
    // Split SET assignments on commas outside parentheses
    const setClauses: string[] = [];
    let depth = 0;
    let buf = '';
    for (const ch of upd[2]!) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) {
        setClauses.push(buf.trim());
        buf = '';
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) setClauses.push(buf.trim());

    const whereClause = upd[3] ?? '';
    let pIdx = 0;
    const ops: Array<(r: Row) => void> = [];
    for (const sc of setClauses) {
      const mCoal = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*COALESCE\(`?[a-z0-9_]+`?,\s*\?\)$/i);
      if (mCoal) {
        const col = mCoal[1]!;
        const val = params[pIdx++];
        ops.push((r) => {
          if (r[col] === null || r[col] === undefined) r[col] = val;
        });
        continue;
      }
      const mInc = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*`?[a-z0-9_]+`?\s*\+\s*(\d+|\?)$/i);
      if (mInc) {
        const col = mInc[1]!;
        const delta = mInc[2] === '?' ? Number(params[pIdx++]) : Number(mInc[2]);
        ops.push((r) => { r[col] = Number(r[col] ?? 0) + delta; });
        continue;
      }
      const mSetParam = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*\?$/i);
      if (mSetParam) {
        const col = mSetParam[1]!;
        const val = params[pIdx++];
        ops.push((r) => { r[col] = val; });
        continue;
      }
      const mSetLit = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*'([^']*)'$/i);
      if (mSetLit) {
        const [, col, lit] = mSetLit;
        ops.push((r) => { r[col!] = lit; });
        continue;
      }
      const mSetNum = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*(\d+)$/i);
      if (mSetNum) {
        const [, col, lit] = mSetNum;
        ops.push((r) => { r[col!] = Number(lit); });
        continue;
      }
      const mSetNull = sc.match(/^`?([a-z0-9_]+)`?\s*=\s*NULL$/i);
      if (mSetNull) {
        const col = mSetNull[1]!;
        ops.push((r) => { r[col] = null; });
      }
    }
    const { matches } = parseWhereConditions(whereClause, params.slice(pIdx));
    let affected = 0;
    for (const row of tbl) {
      if (matches(row)) {
        for (const op of ops) op(row);
        affected += 1;
      }
    }
    return { rows: { affectedRows: affected } };
  }

  const sumSel = q.match(/^SELECT\s+COALESCE\(SUM\(`?([a-z0-9_]+)`?\),\s*0\)\s+AS\s+([a-z0-9_]+)\s+FROM\s+`?([a-z0-9_]+)`?(?:\s+WHERE\s+(.+))?$/i);
  if (sumSel) {
    const [, col, alias, tblName, whereClause = ''] = sumSel;
    const { matches } = parseWhereConditions(whereClause, params);
    const total = getTbl(tblName!).filter(matches).reduce((s, r) => s + Number(r[col!] ?? 0), 0);
    return { rows: [{ [alias!]: total }] };
  }

  const cntSel = q.match(/^SELECT\s+COUNT\(\*\)\s+AS\s+([a-z0-9_]+)\s+FROM\s+`?([a-z0-9_]+)`?(?:\s+WHERE\s+(.+))?$/i);
  if (cntSel) {
    const [, alias, tblName, whereClause = ''] = cntSel;
    const { matches } = parseWhereConditions(whereClause, params);
    return { rows: [{ [alias!]: getTbl(tblName!).filter(matches).length }] };
  }

  const maxSel = q.match(/^SELECT\s+MAX\(`?([a-z0-9_]+)`?\)\s+AS\s+([a-z0-9_]+)\s+FROM\s+`?([a-z0-9_]+)`?(?:\s+WHERE\s+(.+))?$/i);
  if (maxSel) {
    const [, col, alias, tblName, whereClause = ''] = maxSel;
    const { matches } = parseWhereConditions(whereClause, params);
    const vals = getTbl(tblName!).filter(matches).map((r) => Number(r[col!] ?? 0));
    return { rows: [{ [alias!]: vals.length > 0 ? Math.max(...vals) : 0 }] };
  }

  const sel = q.match(/^SELECT\s+(.+?)\s+FROM\s+`?([a-z0-9_]+)`?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?$/i);
  if (sel) {
    const [, , tblName, whereClause = '', orderClause = '', limitTok] = sel;
    const { matches, consumed } = parseWhereConditions(whereClause, params);
    let rows = getTbl(tblName!).filter(matches);
    if (orderClause) {
      const mOrd = orderClause.split(',')[0]!.trim().match(/^`?([a-z0-9_]+)`?(?:\s+(ASC|DESC))?/i);
      if (mOrd) {
        const col = mOrd[1]!;
        const desc = (mOrd[2] ?? 'ASC').toUpperCase() === 'DESC';
        rows = rows.slice().sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (typeof av === 'number' && typeof bv === 'number') return desc ? bv - av : av - bv;
          return desc
            ? String(bv ?? '').localeCompare(String(av ?? ''))
            : String(av ?? '').localeCompare(String(bv ?? ''));
        });
      }
    }
    if (limitTok) {
      const lim = limitTok === '?' ? Number(params[consumed]) : Number(limitTok);
      rows = rows.slice(0, lim);
    }
    return { rows };
  }

  return { rows: [] };
}

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => bound.push(...args)),
        execute: vi.fn(async () => executeSql(query, bound)),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(async (k: string) => kvsMap.get(k)),
    set: vi.fn(async (k: string, v: unknown) => { kvsMap.set(k, v); }),
    delete: vi.fn(async (k: string) => { kvsMap.delete(k); }),
  },
}));

vi.mock('@forge/api', () => ({
  default: { asApp: () => ({ requestJira: vi.fn(async () => ({ ok: false, status: 503, text: async () => '' })) }), asUser: () => ({ requestJira: vi.fn(async () => ({ ok: false, status: 503, text: async () => '' })) }) },
  route: (s: TemplateStringsArray, ...v: unknown[]) => ({ value: String.raw(s, ...v) }),
}));

import { verifyAuditChain } from '../src/engine/auditChain';
import { scanPayloadForPhi } from '../src/engine/phiGuard';
import { recordCalibration, runFailureInvestigationForAssay } from '../src/services/calibrationService';
import { cloneStarterPreset } from '../src/services/catalogService';
import { listTodayBenchBoard, submitDailyQcRun, voidQcValue } from '../src/services/dailyQcService';
import {
  approveEstablishedControlLimit,
  createInventoryProduct,
  getLotRemainingUnits,
  markLotOpenedInUse,
  receiveLot,
  releaseLot,
} from '../src/services/inventoryService';
import {
  createLabTenant,
  invitePersonnel,
  resolveActorForLab,
  saveOnboardingStep,
  setSignoffPin,
  updateLabSettings,
} from '../src/services/onboardingService';
import {
  createRequisition,
  escalateForReorder,
  receiveFromRequisition,
  transitionRequisitionStatus,
} from '../src/services/requisitionService';
import { buildCohortBDataset, COHORT_B_LAB_ID } from '../src/services/seeder';
import {
  createTicket,
  resolveAndCloseTicket,
  submitPostEscalationQcFromTicket,
  updateTicketInvestigation,
} from '../src/services/ticketService';
import {
  createWeeklyReviewAmendment,
  generateWeeklyReviewPacket,
  recordSectionOpened,
  signWeeklyReview,
} from '../src/services/weeklyReviewService';
import { CrossTenantAccessError, createScopedRepo, UnauthorizedActionError } from '../src/storage/scopedRepo';
import { buildZipBytes } from '../static/labvigil-ui/src/utils/zipBuilder';

describe('M9 End-to-End 12-Step Golden Path & Cohort B Verification', () => {
  beforeEach(() => {
    tables.clear();
    kvsMap.clear();
    getTbl('platform_admins').push({
      id: 'pa-1',
      account_id: 'acc-padmin',
      display_name: 'Platform Admin',
      is_active: 1,
      created_at: '2026-12-01 08:00:00',
      created_by: 'system',
    });
  });

  it('executes the complete 12-step Golden Path (improvement.md §14.2) end-to-end', async () => {
    // 1. Platform Admin creates Lab A & Lab B, invites initial Director
    const labATenant = await createLabTenant({
      actorAccountId: 'acc-padmin',
      name: 'Alpha Clinical Lab',
      slug: 'alpha-clinical-lab',
      country: 'NG',
      timezone: 'Africa/Lagos',
      directorAccountId: 'acc-dir',
      directorDisplayName: 'Dr Director',
    });
    const labBTenant = await createLabTenant({
      actorAccountId: 'acc-padmin',
      name: 'Beta Diagnostics',
      slug: 'beta-diagnostics',
      country: 'NG',
      timezone: 'Africa/Lagos',
      directorAccountId: 'acc-beta-dir',
      directorDisplayName: 'Beta Director',
    });
    const labId = labATenant.lab.id;

    const director = await resolveActorForLab(labId, 'acc-dir');
    // 2. Director completes onboarding steps, configures settings, sets PIN, invites staff of every role
    for (let s = 1; s <= 6; s += 1) {
      await saveOnboardingStep({ labId, actor: director, step: s, completed: true });
    }
    await updateLabSettings({
      labId,
      actor: director,
      settings: { default_max_retries: 2, require_signoff_pin: true, require_cal_countersign: false },
    });
    await setSignoffPin({ labId, actor: director, pin: '4821' });

    const invitedRoles = [
      ['acc-dep', 'Deputy Dir', 'deputy_director'],
      ['acc-qm', 'Quality Mgr', 'quality_manager'],
      ['acc-sr', 'Sr Scientist', 'senior_scientist'],
      ['acc-sci', 'Lab Scientist', 'scientist'],
      ['acc-new', 'New Scientist', 'new_scientist'],
      ['acc-tech', 'Lab Tech', 'technician'],
      ['acc-inv', 'Inv Officer', 'inventory_officer'],
    ] as const;
    for (const [userId, displayName, role] of invitedRoles) {
      await invitePersonnel({ labId, actor: director, userId, displayName, role });
    }

    const sr = await resolveActorForLab(labId, 'acc-sr');
    const sci = await resolveActorForLab(labId, 'acc-sci');
    const newSci = await resolveActorForLab(labId, 'acc-new');
    const tech = await resolveActorForLab(labId, 'acc-tech');

    // 3. Senior Scientist clones SELECTRA_PROM preset (registers instrument + LFT/FLP; skips calculated analytes)
    const cloned = await cloneStarterPreset({
      labId,
      actor: sr,
      presetKey: 'SELECTRA_PROM',
    });
    const inst = cloned.instrument;
    expect(cloned.qcAssaysCreated).toBeGreaterThan(0);
    expect(cloned.calculatedSkippedFromQc.length).toBeGreaterThan(0);
    const calculatedAnalytes = getTbl('analytes').filter((a) => Number(a.is_calculated) === 1);
    expect(calculatedAnalytes.length).toBeGreaterThan(0);
    const altAssay = getTbl('lab_assays').find((a) => a.lab_id === labId && a.code === 'ALT')!;
    expect(altAssay).toBeTruthy();
    expect(getTbl('lab_assays').some((a) => a.code === 'GLOB')).toBe(false);

    // 4. Tech receives 500-test reagent lot & control lot (quarantine); Scientist releases; Sr Sci sets targets
    const rProd = await createInventoryProduct({
      labId,
      actor: sr,
      category: 'reagent',
      name: 'ALT Reagent Kit',
      catalogNo: 'RG-ALT-500',
      unitsPerPack: 500,
      unitLabel: 'tests',
      openStabilityDays: 28,
    });
    getTbl('product_assays').push({
      id: 'pa-alt',
      lab_id: labId,
      product_id: rProd.id,
      assay_id: altAssay.id,
      units_per_qc_level: 1,
      units_per_calibration: 2,
    });
    const cProd = await createInventoryProduct({
      labId,
      actor: sr,
      category: 'control',
      name: 'Chem Control Multi',
      catalogNo: 'CTL-CHEM-1',
      unitsPerPack: 100,
      unitLabel: 'tests',
      openStabilityDays: 30,
    });
    const rLot = await receiveLot({
      labId,
      actor: tech,
      productId: rProd.id,
      lotType: 'reagent',
      lotNumber: 'ALT-LOT-01',
      packsReceived: 1,
      unitsPerPack: 500,
      expiryDate: '2028-12-31',
      openStabilityDays: 28,
    });
    const cLot = await receiveLot({
      labId,
      actor: tech,
      productId: cProd.id,
      lotType: 'control',
      lotNumber: 'CTL-LOT-01',
      packsReceived: 1,
      unitsPerPack: 100,
      expiryDate: '2028-12-31',
      openStabilityDays: 30,
    });
    expect(rLot.status).toBe('quarantine');
    await releaseLot({ labId, actor: sci, lotId: rLot.id });
    await markLotOpenedInUse({ labId, actor: sci, lotId: rLot.id });
    await releaseLot({ labId, actor: sci, lotId: cLot.id });
    await markLotOpenedInUse({ labId, actor: sci, lotId: cLot.id });

    // Seed matching active control lots + provisional targets for ALT
    getTbl('qc_control_lots').push(
      { id: 'cl-alt-1', lab_id: labId, assay_id: altAssay.id, level_no: 1, lot_number: 'CTL-LOT-01', expiry_date: '2028-12-31', open_expiry: '2028-12-31', status: 'in_use', is_active: 1 },
      { id: 'cl-alt-2', lab_id: labId, assay_id: altAssay.id, level_no: 2, lot_number: 'CTL-LOT-01', expiry_date: '2028-12-31', open_expiry: '2028-12-31', status: 'in_use', is_active: 1 },
    );
    await approveEstablishedControlLimit({ labId, actor: director, assayId: String(altAssay.id), controlLotId: 'cl-alt-1', levelNo: 1, establishedMean: 40, establishedSd: 2, nPoints: 20, reason: 'Initial provisional' });
    await approveEstablishedControlLimit({ labId, actor: director, assayId: String(altAssay.id), controlLotId: 'cl-alt-2', levelNo: 2, establishedMean: 140, establishedSd: 5, nPoints: 20, reason: 'Initial provisional' });

    // 5. New Scientist runs passing morning ALT QC; verify Cleared & ledger balance decremented
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T08:00:00.000Z'));
    try {
      const passRun = await submitDailyQcRun({
        labId,
        actor: newSci,
        assayId: String(altAssay.id),
        reagentLotId: rLot.id,
        reagentInventoryLotId: rLot.id,
        observations: [
          { levelNo: 1, value: 40.4, controlLotId: 'cl-alt-1' },
          { levelNo: 2, value: 141.0, controlLotId: 'cl-alt-2' },
        ],
        clientRequestId: 'gp-run-1',
      });
      expect(passRun.status).toBe('accepted');
      const boardAfterPass = await listTodayBenchBoard({ labId, actor: newSci, eventDate: '2026-12-20' });
      const altCard = boardAfterPass.items.find((i) => i.code === 'ALT')!;
      expect(altCard.clearedForTesting).toBe(true);
      expect(altCard.statusChip).toBe('cleared');
      const balAfterPass = await getLotRemainingUnits(labId, rLot.id);
      expect(balAfterPass).toBe(498);

      // 6. Next day ALT L2 reads +3.3 SD (140 + 3.3*5 = 156.5) -> 1-3s reject; 2 failed retries unlock Escalate
      vi.setSystemTime(new Date('2026-12-21T08:00:00.000Z'));
      const failRun = await submitDailyQcRun({
      labId,
      actor: tech,
      assayId: String(altAssay.id),
      reagentLotId: rLot.id,
      reagentInventoryLotId: rLot.id,
      observations: [
        { levelNo: 1, value: 40.2, controlLotId: 'cl-alt-1' },
        { levelNo: 2, value: 156.5, controlLotId: 'cl-alt-2' },
      ],
      clientRequestId: 'gp-run-2',
    });
    expect(failRun.status).toBe('rejected');
    expect(failRun.firedRules.some((r) => r.rule === '1-3s')).toBe(true);
    expect(failRun.nextReportingStatus).toBe('NOT_CLEARED');

    const retry1 = await submitDailyQcRun({
      labId,
      actor: tech,
      assayId: String(altAssay.id),
      reagentLotId: rLot.id,
      reagentInventoryLotId: rLot.id,
      observations: [
        { levelNo: 1, value: 40.1, controlLotId: 'cl-alt-1' },
        { levelNo: 2, value: 157.0, controlLotId: 'cl-alt-2' },
      ],
      correctiveActionCode: 'NEW_QC_VIAL',
      correctiveNote: 'Fresh control vial tested',
      clientRequestId: 'gp-retry-1',
    });
    expect(retry1.status).toBe('rejected');
    expect(retry1.retriesRemaining).toBe(1);

    const retry2 = await submitDailyQcRun({
      labId,
      actor: tech,
      assayId: String(altAssay.id),
      reagentLotId: rLot.id,
      reagentInventoryLotId: rLot.id,
      observations: [
        { levelNo: 1, value: 40.0, controlLotId: 'cl-alt-1' },
        { levelNo: 2, value: 156.8, controlLotId: 'cl-alt-2' },
      ],
      correctiveActionCode: 'PROBE_MAINTENANCE',
      correctiveNote: 'Probe flushed and re-tested',
      clientRequestId: 'gp-retry-2',
    });
    expect(retry2.status).toBe('rejected');
    expect(retry2.retriesRemaining).toBe(0);
    expect(retry2.escalationRequired).toBe(true);
    expect(retry2.nextReportingStatus).toBe('HOLD_QC_FAILURE');

    // 7. Escalate -> creates Ticket assigned to Senior Scientist with Investigator suspects
    const inv = await runFailureInvestigationForAssay({
      labId,
      actor: sr,
      assayId: String(altAssay.id),
      runId: failRun.runId,
    });
    expect(inv.suspects.length).toBeGreaterThan(0);

    const ticket = await createTicket({
      labId,
      actor: tech,
      type: 'qc_failure',
      severity: 'critical',
      title: 'ALT Level 2 repeated +3.3 SD rejection',
      assayId: String(altAssay.id),
      instrumentId: inst.id,
      lotId: rLot.id,
    });
    expect(ticket.number).toBe('TKT-0001');

    // 8. Sr Scientist records calibration, submits post-escalation recovery QC from ticket, resolves, Director unlocks
    await recordCalibration({
      labId,
      actor: sr,
      assayId: String(altAssay.id),
      instrumentId: inst.id,
      reagentLotId: rLot.id,
      reason: 'qc_failure',
      calibrationType: 'two_point',
      outcome: 'passed',
      factorOrSlope: 1.0,
      rSquared: 0.999,
    });
    const recovery = await submitPostEscalationQcFromTicket({
      labId,
      actor: sr,
      ticketId: ticket.id,
      qcInput: {
        assayId: String(altAssay.id),
        reagentLotId: rLot.id,
        reagentInventoryLotId: rLot.id,
        observations: [
          { levelNo: 1, value: 40.2, controlLotId: 'cl-alt-1' },
          { levelNo: 2, value: 140.4, controlLotId: 'cl-alt-2' },
        ],
        comment: 'Post-calibration recovery QC run',
      },
    });
    expect(recovery.status).toBe('accepted');

    await updateTicketInvestigation({
      labId,
      actor: sr,
      ticketId: ticket.id,
      rootCause: 'calibration',
      rootCauseNote: 'Slope drifted slightly after lamp wear; recalibrated.',
      correctiveAction: 'Performed full two-point calibration and passed recovery QC.',
      preventiveAction: 'Shortened calibration verification interval to 14 days.',
      patientImpact: {
        needsReview: 'no',
        notes: 'No patient results released during hold window.',
        countReviewed: 0,
        countRepeated: 0,
      },
    });

    const closed = await resolveAndCloseTicket({
      labId,
      actor: director,
      ticketId: ticket.id,
    });
    expect(closed.investigationResolved).toBe(true);
    expect(closed.assayClearedForRoutineUse).toBe(true);

    // 9. Weekly Review: signing blocked before opening all instrument sections; PIN sign-off locks review
    const review = await generateWeeklyReviewPacket({ labId, actorAccountId: director.accountId });
    await expect(
      signWeeklyReview({
        labId,
        actor: director,
        reviewId: review.id,
        attestation: "I have reviewed this week's QC and approve",
        pin: '4821',
      }),
    ).rejects.toThrow(/SECTIONS_NOT_OPENED/);

    for (const instId of review.instrumentIds) {
      await recordSectionOpened({ labId, actor: director, reviewId: review.id, instrumentId: instId });
    }
    const signed = await signWeeklyReview({
      labId,
      actor: director,
      reviewId: review.id,
      attestation: "I have reviewed this week's QC and approve",
      pin: '4821',
    });
    expect(signed.status).toBe('signed');
    expect(signed.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    await expect(
      signWeeklyReview({
        labId,
        actor: director,
        reviewId: review.id,
        attestation: "I have reviewed this week's QC and approve",
        pin: '4821',
      }),
    ).rejects.toThrow(/WEEKLY_REVIEW_LOCKED/);
    const amendment = await createWeeklyReviewAmendment({
      labId,
      actor: director,
      reviewId: review.id,
      reason: 'Post-sign-off calibration certificate reference added',
      payload: { certRef: 'CAL-CERT-2026-01' },
    });
    expect(amendment.id).toBeTruthy();

    // 10. Low-stock reorder -> req -> Director approve -> Tech Receive Into Inventory -> ticket closes
    const reorder = await escalateForReorder({ labId, actor: sci, lotId: rLot.id, note: 'Below 10% threshold' });
    const req = await createRequisition({
      labId,
      actor: sr,
      ticketId: reorder.ticket.id,
      supplier: 'Regional Diagnostics Supply',
      lines: [{ productId: rProd.id, packsRequested: 2, unitsPerPack: 500, estimatedUnitCost: 45 }],
    });
    await expect(
      transitionRequisitionStatus({ labId, actor: tech, requisitionId: req.id, nextStatus: 'approved' }),
    ).rejects.toThrow(UnauthorizedActionError);

    await transitionRequisitionStatus({ labId, actor: director, requisitionId: req.id, nextStatus: 'approved' });
    const rec = await receiveFromRequisition({
      labId,
      actor: tech,
      requisitionId: req.id,
      lineId: req.lines[0]!.id,
      lotType: 'reagent',
      lotNumber: 'ALT-LOT-02',
      packsReceived: 2,
      unitsPerPack: 500,
      expiryDate: '2028-12-31',
    });
    expect(rec.requisitionStatus).toBe('received');
    expect(rec.closedTicketId).toBe(reorder.ticket.id);

    // 11. Forbidden actions blocked server-side: self-void & cross-tenant access
    const techQcValueId = String(
      getTbl('qc_values').find((v) => v.run_id === failRun.runId)?.id ?? '',
    );
    expect(techQcValueId).not.toBe('');
    await expect(
      voidQcValue({
        labId,
        actor: tech,
        qcValueId: techQcValueId,
        voidReason: 'Attempt self void',
      }),
    ).rejects.toThrow();

    const labARepo = createScopedRepo(labId, director);
    const crossRows = await labARepo.selectByLab('lab_assays', '`lab_id` = ?', [labBTenant.lab.id]);
    expect(crossRows).toHaveLength(0);
    await expect(
      resolveActorForLab(labBTenant.lab.id, 'acc-dir'),
    ).rejects.toThrow(CrossTenantAccessError);

    // 12. Inspection Pack ZIP export & SHA-256 audit chain integrity
    const zipBytes = buildZipBytes([
      { name: 'weekly-review.json', content: JSON.stringify(signed) },
      { name: 'audit-verification.json', content: JSON.stringify({ chain: 'CHAIN_INTACT' }) },
    ]);
    expect(zipBytes[0]).toBe(0x50); // 'P'
    expect(zipBytes[1]).toBe(0x4b); // 'K'
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

      const { listAuditLedger } = await import('../src/storage/repo');
      const auditRows = await listAuditLedger(500);
      expect(auditRows.length).toBeGreaterThan(15);
      const chain = verifyAuditChain(auditRows);
      expect(chain.status).toBe('CHAIN_INTACT');
    } finally {
      vi.useRealTimers();
    }
  });

  it('builds deterministic Cohort B 60-day diagnostic dataset with all 3 planted stories ranking Top #1 suspect', () => {
    const ds1 = buildCohortBDataset({ actorAccountId: 'acc-padmin' });
    const ds2 = buildCohortBDataset({ actorAccountId: 'acc-padmin' });

    expect(ds1.labId).toBe(COHORT_B_LAB_ID);
    expect(ds1.labRow).toHaveLength(20);
    expect(ds1.weeklyReviews.every((w) => w.length === 23)).toBe(true);
    expect(ds1.qcRuns.length).toBe(ds2.qcRuns.length);
    expect(ds1.qcRuns[0]).toEqual(ds2.qcRuns[0]);
    expect(ds1.qcRuns.length).toBe(11 * 60);

    const roles = new Set(ds1.memberships.map((m) => m[6]));
    expect(roles.size).toBe(8);

    expect(ds1.instruments.map((i) => i[2])).toEqual(['Selectra ProM', 'AutoBio AutoLumo A2000']);
    expect(ds1.analytes.filter((a) => a[6] === 1).length).toBe(3);
    expect(ds1.labAssays).toHaveLength(11);

    const alpIn = ds1.stockLedger.find((r) => r[0] === 'sl-b-alp-in')!;
    const alpUse = ds1.stockLedger.find((r) => r[0] === 'sl-b-alp-use')!;
    expect(Number(alpIn[5]) + Number(alpUse[5])).toBe(40);
    expect(ds1.stockAlerts.some((a) => a[0] === 'sa-b-alp-low')).toBe(true);
    expect(ds1.stockAlerts.some((a) => a[0] === 'sa-b-tbil-exp')).toBe(true);

    expect(ds1.weeklyReviews.map((w) => w[4])).toEqual(['signed', 'pending_review']);
    expect(ds1.tickets).toHaveLength(1);

    expect(ds1.storyInvestigations.reagentShiftAlt.suspects[0]?.category).toBe('Reagent');
    expect(ds1.storyInvestigations.controlDeteriorationAlp.suspects[0]?.category).toBe('Control material');
    expect(ds1.storyInvestigations.badCalibrationChol.suspects[0]?.category).toBe('Calibration');

    expect(verifyAuditChain(ds1.auditEntries).status).toBe('CHAIN_INTACT');
    for (const entry of ds1.auditEntries) {
      expect(scanPayloadForPhi(JSON.parse(entry.payloadJson)).safe).toBe(true);
    }
  });
});
