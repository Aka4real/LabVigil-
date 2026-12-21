import { kvs } from '@forge/kvs';
import {
  AuditLedgerEntry,
  createAuditLedgerEntry,
  GENESIS_HASH,
} from '../engine/auditChain';
import { PresetRole, ROLE_LABELS } from '../engine/rbac';
import {
  ALLOWED_TABLES,
  batchInsert,
  executeDml,
  insertAuditEntriesBatch,
  normalizeSecondPrecisionIso,
  queryRows,
  SqlPrimitive,
  toMySqlDateTime,
  truncateAllTables,
} from '../storage/repo';
import { hashPassword } from './authCrypto';
import { DEFAULT_LAB_SETTINGS } from './onboardingService';
import { buildCohortBDataset, COHORT_B_LAB_ID, SEED_STATUS_KEY } from './seeder';

export const DEMO_PROVISION_MARKER_KEY = 'demo:precisionpath:v2';
export const DEMO_PROVISION_LOCK_KEY = 'demo:precisionpath:lock';
export const DEMO_LAB_ID = 'lab-demo-precisionpath';
export const DEMO_LAB_NAME = 'PrecisionPath Diagnostics';
export const DEMO_LAB_SLUG = 'precisionpath-diagnostics';
export const DEMO_LAB_CODE = 'PP-DEMO01';

// Public evaluation-only demo credentials documented exclusively in judge.md.
// Never rendered in the application UI or returned by public API endpoints.
export const JUDGE_DIRECTOR_USER_ID = 'user-pp-dir-01';
export const JUDGE_DIRECTOR_EMAIL = 'director@precisionpath-demo.lab';
export const JUDGE_DIRECTOR_PASSWORD = 'PrecisionDir!2026';

export const JUDGE_SCIENTIST_USER_ID = 'user-pp-sci-01';
export const JUDGE_SCIENTIST_EMAIL = 'scientist@precisionpath-demo.lab';
export const JUDGE_SCIENTIST_PASSWORD = 'PrecisionSci!2026';

export interface DemoStaffMember {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: PresetRole;
  readonly department: string;
  readonly designation: string;
  readonly hasJudgeLogin?: boolean;
}

export const DEMO_STAFF_ROSTER: readonly DemoStaffMember[] = [
  {
    id: 'mem-pp-01',
    userId: JUDGE_DIRECTOR_USER_ID,
    displayName: 'Dr. Amaka Okafor',
    email: JUDGE_DIRECTOR_EMAIL,
    role: 'director',
    department: 'Leadership',
    designation: 'Laboratory Director',
    hasJudgeLogin: true,
  },
  {
    id: 'mem-pp-02',
    userId: 'user-pp-dep-01',
    displayName: 'Dr. Chidi Eze',
    email: 'deputy@precisionpath-demo.lab',
    role: 'deputy_director',
    department: 'Leadership',
    designation: 'Deputy Laboratory Director',
  },
  {
    id: 'mem-pp-03',
    userId: 'user-pp-qm-01',
    displayName: 'Ngozi Adeyemi',
    email: 'qm@precisionpath-demo.lab',
    role: 'quality_manager',
    department: 'Quality',
    designation: 'Quality Manager',
  },
  {
    id: 'mem-pp-04',
    userId: 'user-pp-sr-01',
    displayName: 'Tunde Balogun',
    email: 'tunde.balogun@precisionpath-demo.lab',
    role: 'senior_scientist',
    department: 'Chemical Pathology',
    designation: 'Senior Medical Laboratory Scientist',
  },
  {
    id: 'mem-pp-05',
    userId: 'user-pp-sr-02',
    displayName: 'Kemi Lawal',
    email: 'kemi.lawal@precisionpath-demo.lab',
    role: 'senior_scientist',
    department: 'Immunoassay',
    designation: 'Senior Medical Laboratory Scientist',
  },
  {
    id: 'mem-pp-06',
    userId: JUDGE_SCIENTIST_USER_ID,
    displayName: 'Ayo Mensah',
    email: JUDGE_SCIENTIST_EMAIL,
    role: 'scientist',
    department: 'Chemical Pathology',
    designation: 'Medical Laboratory Scientist',
    hasJudgeLogin: true,
  },
  {
    id: 'mem-pp-07',
    userId: 'user-pp-sci-02',
    displayName: 'Ibrahim Yusuf',
    email: 'ibrahim.yusuf@precisionpath-demo.lab',
    role: 'scientist',
    department: 'Chemical Pathology',
    designation: 'Medical Laboratory Scientist',
  },
  {
    id: 'mem-pp-08',
    userId: 'user-pp-sci-03',
    displayName: 'Grace Nwosu',
    email: 'grace.nwosu@precisionpath-demo.lab',
    role: 'scientist',
    department: 'Immunoassay',
    designation: 'Medical Laboratory Scientist',
  },
  {
    id: 'mem-pp-09',
    userId: 'user-pp-sci-04',
    displayName: 'David Okonkwo',
    email: 'david.okonkwo@precisionpath-demo.lab',
    role: 'scientist',
    department: 'Chemical Pathology',
    designation: 'Medical Laboratory Scientist',
  },
  {
    id: 'mem-pp-10',
    userId: 'user-pp-new-01',
    displayName: 'Halima Bello',
    email: 'halima.bello@precisionpath-demo.lab',
    role: 'new_scientist',
    department: 'Chemical Pathology',
    designation: 'New Scientist / Intern',
  },
  {
    id: 'mem-pp-11',
    userId: 'user-pp-new-02',
    displayName: 'Samuel Osei',
    email: 'samuel.osei@precisionpath-demo.lab',
    role: 'new_scientist',
    department: 'Immunoassay',
    designation: 'New Scientist / Intern',
  },
  {
    id: 'mem-pp-12',
    userId: 'user-pp-tech-01',
    displayName: 'Femi Adeola',
    email: 'femi.adeola@precisionpath-demo.lab',
    role: 'technician',
    department: 'Chemical Pathology',
    designation: 'Laboratory Technician',
  },
  {
    id: 'mem-pp-13',
    userId: 'user-pp-tech-02',
    displayName: 'Blessing Uche',
    email: 'blessing.uche@precisionpath-demo.lab',
    role: 'technician',
    department: 'Chemical Pathology',
    designation: 'Laboratory Technician',
  },
  {
    id: 'mem-pp-14',
    userId: 'user-pp-tech-03',
    displayName: 'Emeka Obi',
    email: 'emeka.obi@precisionpath-demo.lab',
    role: 'technician',
    department: 'Immunoassay',
    designation: 'Laboratory Technician',
  },
  {
    id: 'mem-pp-15',
    userId: 'user-pp-inv-01',
    displayName: 'Zainab Danjuma',
    email: 'zainab.danjuma@precisionpath-demo.lab',
    role: 'inventory_officer',
    department: 'Stores',
    designation: 'Laboratory Inventory Officer',
  },
];

const BENCH_OPERATOR_POOL = [
  JUDGE_SCIENTIST_USER_ID, // weighted heavily so Judge #2 appears throughout QC history
  JUDGE_SCIENTIST_USER_ID,
  JUDGE_SCIENTIST_USER_ID,
  JUDGE_DIRECTOR_USER_ID, // Judge #1 Director spot-checks & approvals
  JUDGE_DIRECTOR_USER_ID,
  'user-pp-sr-01',
  'user-pp-sr-02',
  'user-pp-sci-02',
  'user-pp-sci-03',
  'user-pp-sci-04',
  'user-pp-new-01',
  'user-pp-new-02',
  'user-pp-tech-01',
  'user-pp-tech-02',
  'user-pp-tech-03',
] as const;

function remapSingleActor(val: SqlPrimitive, idx: number): SqlPrimitive {
  if (typeof val !== 'string') return val;
  switch (val) {
    case 'staff-director-01':
      return JUDGE_DIRECTOR_USER_ID;
    case 'staff-deputy-01':
      return 'user-pp-dep-01';
    case 'staff-qm-01':
      return 'user-pp-qm-01';
    case 'staff-srsci-01':
      return idx % 2 === 0 ? 'user-pp-sr-01' : 'user-pp-sr-02';
    case 'staff-sci-01':
      return BENCH_OPERATOR_POOL[idx % BENCH_OPERATOR_POOL.length]!;
    case 'staff-intern-01':
      return idx % 2 === 0 ? 'user-pp-new-01' : 'user-pp-new-02';
    case 'staff-tech-01': {
      const techs = ['user-pp-tech-01', 'user-pp-tech-02', 'user-pp-tech-03'];
      return techs[idx % techs.length]!;
    }
    case 'staff-inv-01':
      return 'user-pp-inv-01';
    default:
      return val;
  }
}

/** Removes only demo-lab scoped rows (never touches real labs) so provisioning can restart cleanly. */
async function purgeDemoLabRows(): Promise<void> {
  const tables = Array.from(new Set<string>(ALLOWED_TABLES as readonly string[]));
  const batchSize = 10;
  for (let i = 0; i < tables.length; i += batchSize) {
    const chunk = tables.slice(i, i + batchSize);
    await Promise.all(
      chunk.map((table) => {
        if (table === 'labs') {
          return executeDml('DELETE FROM `labs` WHERE `id` IN (?, ?)', [DEMO_LAB_ID, COHORT_B_LAB_ID]).catch(() => undefined);
        }
        if (table === 'user_accounts') {
          return executeDml('DELETE FROM `user_accounts` WHERE `is_demo` = 1').catch(() => undefined);
        }
        // Never punch holes in the global SHA-256 audit hash chain during a scoped purge.
        if (table === 'audit_ledger') {
          return Promise.resolve(undefined);
        }
        // Tables without a lab_id column simply fail this statement and are skipped.
        return executeDml(`DELETE FROM \`${table}\` WHERE \`lab_id\` IN (?, ?)`, [DEMO_LAB_ID, COHORT_B_LAB_ID]).catch(() => undefined);
      }),
    );
  }
}

export async function provisionPrecisionPathDemoLab(options: {
  wipeLegacyCohortA?: boolean;
  force?: boolean;
} = {}): Promise<{
  status: 'PROVISIONED' | 'ALREADY_EXISTS';
  labId: string;
  staffCount: number;
  judgeAccounts: number;
  wipedLegacyCohortA: boolean;
}> {
  let wipedLegacyCohortA = false;

  // Check completeness first so a fully provisioned demo lab is never wiped accidentally.
  if (!options.force) {
    const existing = await queryRows<{ id: string }>(
      'SELECT `id` FROM `labs` WHERE `id` = ? LIMIT 1',
      [DEMO_LAB_ID],
    ).catch(() => [] as Array<{ id: string }>);
    if (existing.length > 0) {
      const [assayRows, runRows, ticketRows, memberRows] = await Promise.all([
        queryRows<{ id: string }>('SELECT `id` FROM `lab_assays` WHERE `lab_id` = ? LIMIT 1', [DEMO_LAB_ID]).catch(() => []),
        queryRows<{ id: string }>('SELECT `id` FROM `qc_runs` WHERE `lab_id` = ? LIMIT 1', [DEMO_LAB_ID]).catch(() => []),
        queryRows<{ id: string }>('SELECT `id` FROM `tickets` WHERE `lab_id` = ? LIMIT 1', [DEMO_LAB_ID]).catch(() => []),
        queryRows<{ id: string }>('SELECT `id` FROM `lab_memberships` WHERE `lab_id` = ? LIMIT 1', [DEMO_LAB_ID]).catch(() => []),
      ]);
      if (assayRows.length > 0 && runRows.length > 0 && ticketRows.length > 0 && memberRows.length > 0) {
        return {
          status: 'ALREADY_EXISTS',
          labId: DEMO_LAB_ID,
          staffCount: DEMO_STAFF_ROSTER.length,
          judgeAccounts: 2,
          wipedLegacyCohortA: false,
        };
      }
    }
  }

  if (options.wipeLegacyCohortA) {
    // Safety guard: only wipe legacy practice data if ZERO real (non-demo) labs/accounts exist.
    const [candidateLabs, realUsers] = await Promise.all([
      queryRows<{ id: string }>('SELECT `id` FROM `labs` WHERE `is_demo` = 0').catch(() => [] as Array<{ id: string }>),
      queryRows<{ id: string }>('SELECT `id` FROM `user_accounts` WHERE `is_demo` = 0 LIMIT 1').catch(() => [] as Array<{ id: string }>),
    ]);
    const realLabs = candidateLabs.filter((l) => l.id !== 'default-lab' && l.id !== COHORT_B_LAB_ID);

    console.info(`[LabVigil][DemoProvisioner] realLabs=${realLabs.length} realUsers=${realUsers.length}`);
    if (realLabs.length === 0 && realUsers.length === 0) {
      await truncateAllTables();
      await kvs.delete(SEED_STATUS_KEY).catch(() => undefined);
      wipedLegacyCohortA = true;
    }
  }

  // Skip scoped purge if truncateAllTables() just emptied every table.
  if (!wipedLegacyCohortA) {
    await purgeDemoLabRows();
  }

  const ds = buildCohortBDataset({
    actorAccountId: JUDGE_DIRECTOR_USER_ID,
  });
  const remapLab = (rows: Array<readonly SqlPrimitive[]>): Array<readonly SqlPrimitive[]> =>
    rows.map((r) => r.map((v) => (v === COHORT_B_LAB_ID ? DEMO_LAB_ID : v)));

  const nowIso = normalizeSecondPrecisionIso(new Date());
  const nowSql = toMySqlDateTime(nowIso);
  const chunkOpts = { chunkSize: 80 };

  // 1. Hidden isolated demo lab row (is_demo = 1)
  const labRow: readonly SqlPrimitive[] = [
    DEMO_LAB_ID,
    DEMO_LAB_NAME,
    DEMO_LAB_SLUG,
    DEMO_LAB_CODE,
    'PPD-001',
    'ACC-ISO-2026-PPD',
    'ISO 15189:2022',
    'NG',
    'Africa/Lagos',
    'Clinical Diagnostic',
    JSON.stringify(['Chemical Pathology', 'Immunoassay']),
    JSON.stringify(DEFAULT_LAB_SETTINGS),
    JSON.stringify({ completedSteps: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], lastStep: 10 }),
    'live',
    'standard',
    1,
    0,
    nowSql,
    1,
    nowSql,
    JUDGE_DIRECTOR_USER_ID,
    nowSql,
  ];

  // 2. Two isolated judge login accounts (scrypt hashed)
  const dirHash = hashPassword(JUDGE_DIRECTOR_PASSWORD);
  const sciHash = hashPassword(JUDGE_SCIENTIST_PASSWORD);
  const userAccounts: Array<readonly SqlPrimitive[]> = [
    [
      JUDGE_DIRECTOR_USER_ID,
      JUDGE_DIRECTOR_EMAIL,
      'Dr. Amaka Okafor',
      dirHash.passwordHash,
      dirHash.passwordSalt,
      0,
      null,
      'active',
      1,
      nowSql,
      nowSql,
    ],
    [
      JUDGE_SCIENTIST_USER_ID,
      JUDGE_SCIENTIST_EMAIL,
      'Ayo Mensah',
      sciHash.passwordHash,
      sciHash.passwordSalt,
      0,
      null,
      'active',
      1,
      nowSql,
      nowSql,
    ],
  ];

  // 3. All 15 staff memberships covering all 8 lab roles
  const memberships: Array<readonly SqlPrimitive[]> = DEMO_STAFF_ROSTER.map((s) => [
    s.id,
    DEMO_LAB_ID,
    s.userId,
    s.displayName,
    s.designation || ROLE_LABELS[s.role],
    s.department,
    s.role,
    'active',
    JSON.stringify(['Chemical Pathology', 'Immunoassay']),
    JSON.stringify(['inst-selectra-prom', 'inst-autobio-a2000']),
    JSON.stringify({}),
    JUDGE_DIRECTOR_USER_ID,
    1,
    nowSql,
    JUDGE_DIRECTOR_USER_ID,
    nowSql,
  ]);

  // 4. Remap operator attribution across QC history, events, calibrations, ledger, reviews, and tickets
  //    so BOTH Judge #1 (Director) and Judge #2 (Scientist) + colleagues appear throughout history.
  const qcRuns = ds.qcRuns.map((row, idx) => {
    const copy = [...row];
    const day = Number(copy[8] ?? idx);
    // Guarantee recent runs (last 3 days) explicitly include both Judge logins
    let operator: SqlPrimitive;
    if (day >= 58 && idx % 3 === 0) {
      operator = JUDGE_SCIENTIST_USER_ID;
    } else if (day >= 58 && idx % 3 === 1) {
      operator = JUDGE_DIRECTOR_USER_ID;
    } else {
      operator = BENCH_OPERATOR_POOL[idx % BENCH_OPERATOR_POOL.length]!;
    }
    copy[10] = operator; // operator_account_id
    return copy;
  });

  const qcEvents = ds.qcEvents.map((row, idx) => {
    const copy = [...row];
    if (copy[11] !== null) {
      copy[11] = qcRuns[idx]?.[10] ?? JUDGE_SCIENTIST_USER_ID; // cleared_by matches run operator
    }
    copy[13] = qcRuns[idx]?.[10] ?? JUDGE_SCIENTIST_USER_ID; // created_by
    return copy;
  });

  const inventoryLots = ds.inventoryLots.map((row, idx) => {
    const copy = [...row];
    copy[7] = remapSingleActor(copy[7]!, idx); // received_by
    copy[19] = remapSingleActor(copy[19]!, idx); // released_by
    return copy;
  });

  const stockLedger = ds.stockLedger.map((row, idx) => {
    const copy = [...row];
    copy[8] = remapSingleActor(copy[8]!, idx); // actor_account_id
    return copy;
  });

  const calibrations = ds.calibrations.map((row, idx) => {
    const copy = [...row];
    copy[7] = idx % 3 === 0 ? JUDGE_SCIENTIST_USER_ID : remapSingleActor(copy[7]!, idx); // performed_by
    copy[17] = idx % 2 === 0 ? JUDGE_DIRECTOR_USER_ID : 'user-pp-sr-01'; // reviewed_by
    return copy;
  });

  const weeklyReviews = ds.weeklyReviews.map((row, idx) => {
    const copy = [...row];
    if (copy[9]) copy[9] = JUDGE_DIRECTOR_USER_ID; // signed_by
    return copy;
  });

  const tickets = ds.tickets.map((row) => {
    const copy = [...row];
    copy[13] = JUDGE_SCIENTIST_USER_ID; // raised_by
    copy[14] = 'user-pp-sr-01'; // assigned_to
    return copy;
  });

  const limitVersions = ds.limitVersions.map((row, idx) => {
    const copy = [...row];
    copy[10] = JUDGE_DIRECTOR_USER_ID; // approved_by
    copy[16] = idx % 2 === 0 ? JUDGE_SCIENTIST_USER_ID : 'user-pp-sr-01'; // proposed_by
    return copy;
  });

  // 5. Read current tail of global audit ledger (if any real entries already exist) to preserve SHA-256 chain
  const tailRows = await queryRows<{ seq_no: number; entry_hash: string }>(
    'SELECT `seq_no`, `entry_hash` FROM `audit_ledger` ORDER BY `seq_no` DESC LIMIT 1',
  ).catch(() => [] as Array<{ seq_no: number; entry_hash: string }>);
  let seqNo = tailRows[0] ? Number(tailRows[0].seq_no) : 0;
  let prevHash = tailRows[0] ? String(tailRows[0].entry_hash) : GENESIS_HASH;

  const auditSeeds: Array<{ actor: string; type: string; ref: string; payload: Record<string, unknown> }> = [
    {
      actor: JUDGE_DIRECTOR_USER_ID,
      type: 'LAB_ACCOUNT_REGISTERED',
      ref: DEMO_LAB_ID,
      payload: { labId: DEMO_LAB_ID, slug: DEMO_LAB_SLUG, role: 'director', staffCount: 15 },
    },
    {
      actor: JUDGE_DIRECTOR_USER_ID,
      type: 'CATALOG_SEEDED',
      ref: 'inst:inst-selectra-prom',
      payload: { labId: DEMO_LAB_ID, panels: ['LFT', 'FLP'], analytes: 11 },
    },
    {
      actor: JUDGE_DIRECTOR_USER_ID,
      type: 'CATALOG_SEEDED',
      ref: 'inst:inst-autobio-a2000',
      payload: { labId: DEMO_LAB_ID, panels: ['THYROID'], analytes: 3 },
    },
    {
      actor: JUDGE_SCIENTIST_USER_ID,
      type: 'QC_RUN_RECORDED',
      ref: String(qcRuns[qcRuns.length - 1]?.[0] ?? 'run-pp-latest'),
      payload: {
        labId: DEMO_LAB_ID,
        userId: JUDGE_SCIENTIST_USER_ID,
        roleAtAction: 'scientist',
        verdict: String(qcRuns[qcRuns.length - 1]?.[17] ?? 'ACCEPT'),
      },
    },
    {
      actor: JUDGE_DIRECTOR_USER_ID,
      type: 'WEEKLY_REVIEW_SIGNED',
      ref: 'wrev-b-signed',
      payload: { labId: DEMO_LAB_ID, userId: JUDGE_DIRECTOR_USER_ID, roleAtAction: 'director' },
    },
    {
      actor: JUDGE_SCIENTIST_USER_ID,
      type: 'TICKET_OPENED',
      ref: 'tkt-b-alt-001',
      payload: { labId: DEMO_LAB_ID, userId: JUDGE_SCIENTIST_USER_ID, roleAtAction: 'scientist', topSuspect: 'Reagent' },
    },
  ];
  const auditEntries: AuditLedgerEntry[] = auditSeeds.map((s) => {
    seqNo += 1;
    const entry = createAuditLedgerEntry(
      {
        seqNo,
        eventId: `e0000000-0000-4000-8000-${String(seqNo).padStart(12, '0')}`,
        eventTs: nowIso,
        actorAccountId: s.actor,
        eventType: s.type,
        entityRef: s.ref,
        payload: s.payload,
      },
      prevHash,
    );
    prevHash = entry.entryHash;
    return entry;
  });

  // 6. Persist catalog & 60-day history first in parallel waves (staying well under Forge timeouts),
  //    then commit memberships, judge logins, and the live labs row LAST so a partial failure never
  //    exposes a "10/10 Live" laboratory with empty assays.
  await Promise.all([
    batchInsert('lab_departments', ['id', 'lab_id', 'code', 'name', 'is_active', 'created_at', 'created_by'], remapLab(ds.departments), chunkOpts),
    batchInsert('instruments', ['id', 'lab_id', 'name', 'equipment_code', 'manufacturer', 'model', 'serial_no', 'type', 'department', 'location', 'operating_days_json', 'status', 'version', 'created_at', 'created_by', 'updated_at'], remapLab(ds.instruments), chunkOpts),
    batchInsert('instrument_slots', ['id', 'lab_id', 'instrument_id', 'label', 'due_time', 'grace_minutes', 'frequency', 'is_active', 'created_at', 'created_by'], remapLab(ds.instrumentSlots), chunkOpts),
    batchInsert('analytes', ['id', 'lab_id', 'code', 'name', 'default_unit', 'department', 'is_calculated', 'created_at', 'created_by'], remapLab(ds.analytes), chunkOpts),
    batchInsert('test_panels', ['id', 'lab_id', 'instrument_id', 'code', 'name', 'department', 'created_at', 'created_by'], remapLab(ds.testPanels), chunkOpts),
    batchInsert('panel_analytes', ['id', 'lab_id', 'panel_id', 'analyte_id', 'sort_order'], remapLab(ds.panelAnalytes), chunkOpts),
    batchInsert('lab_assays', ['id', 'code', 'name', 'department', 'analyzer_id', 'is_poct', 'delivery_point', 'goal_pack', 'tea_pct', 'bias_pct', 'cv_pct', 'cvi_pct', 'sigma_score', 'qgi_score', 'rule_mode', 'active_rules_json', 'policy_version', 'control_levels', 'ep26_exempt', 'lock_status', 'version', 'updated_at', 'lab_id', 'instrument_id', 'analyte_id', 'method', 'analytical_principle', 'unit', 'decimals', 'range_low', 'range_high', 'calibration_interval_days', 'onboard_stability_days', 'max_retries_override', 'default_reagent_product_id', 'default_calibrator_product_id', 'reporting_status', 'active'], remapLab(ds.labAssays), chunkOpts),
  ]);
  await Promise.all([
    batchInsert('qc_control_lots', ['id', 'assay_id', 'material_name', 'manufacturer', 'level_no', 'lot_number', 'received_date', 'expiry_date', 'active_from', 'active_to', 'is_active', 'lab_id', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry', 'status'], remapLab(ds.controlLots), chunkOpts),
    batchInsert('qc_control_limit_versions', ['id', 'control_lot_id', 'assay_id', 'level_no', 'target_mean', 'target_sd', 'stats_source', 'baseline_n', 'effective_from', 'effective_to', 'approved_by', 'approved_at', 'lab_id', 'target_status', 'source_range_basis', 'n_points', 'proposed_by', 'reason'], remapLab(limitVersions), chunkOpts),
    batchInsert('reagent_lots', ['id', 'assay_id', 'lot_number', 'supplier', 'sequence_order', 'storage_unit_id', 'introduced_at', 'retired_at', 'expiry_date', 'status', 'pairwise_bias_pct', 'cumulative_drift_pct', 'lab_id', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry'], remapLab(ds.reagentLots), chunkOpts),
    batchInsert('inventory_products', ['id', 'lab_id', 'category', 'name', 'manufacturer', 'catalog_no', 'compatible_instrument_ids_json', 'storage_conditions', 'storage_unit_id', 'units_per_pack', 'unit_label', 'open_stability_days', 'low_stock_threshold_units', 'alert_pct_1', 'alert_pct_2', 'alert_days', 'default_supplier', 'default_reorder_packs', 'default_unit_cost', 'currency', 'status', 'created_at', 'created_by', 'updated_at'], remapLab(ds.inventoryProducts), chunkOpts),
    batchInsert('product_assays', ['id', 'lab_id', 'product_id', 'assay_id', 'units_per_qc_level', 'units_per_calibration'], remapLab(ds.productAssays), chunkOpts),
    batchInsert('inventory_lots', ['id', 'lab_id', 'product_id', 'lot_type', 'lot_number', 'supplier', 'received_at', 'received_by', 'packs_received', 'total_units', 'expiry_date', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry', 'storage_location', 'storage_unit_id', 'assigned_instrument_id', 'status', 'released_by', 'released_at', 'attachments_json', 'version', 'created_at', 'created_by', 'updated_at'], remapLab(inventoryLots), chunkOpts),
    batchInsert('stock_ledger', ['id', 'lab_id', 'lot_id', 'at', 'kind', 'delta_units', 'ref_type', 'ref_id', 'actor_account_id', 'reason', 'note', 'created_at'], remapLab(stockLedger), chunkOpts),
    batchInsert('stock_alerts', ['id', 'lab_id', 'lot_id', 'alert_type', 'severity', 'threshold_key', 'message', 'acknowledged_by', 'acknowledged_at', 'escalation_count', 'created_at'], remapLab(ds.stockAlerts), chunkOpts),
  ]);
  await Promise.all([
    batchInsert('calibrations', ['id', 'lab_id', 'assay_id', 'instrument_id', 'calibrator_lot_id', 'reagent_lot_id', 'performed_at', 'performed_by', 'reason', 'calibration_type', 'factor_or_slope', 'r_squared', 'values_json', 'acceptance_criteria', 'outcome', 'status', 'expires_at', 'reviewed_by', 'reviewed_at', 'remarks', 'attachments_json', 'created_at', 'created_by', 'updated_at'], remapLab(calibrations), chunkOpts),
    batchInsert('qc_events', ['id', 'lab_id', 'assay_id', 'instrument_id', 'slot_id', 'event_date', 'trigger_kind', 'due_at', 'status', 'attempts_count', 'cleared_at', 'cleared_by', 'created_at', 'created_by', 'updated_at'], remapLab(qcEvents), chunkOpts),
    batchInsert('qc_runs', ['id', 'assay_id', 'reagent_lot_id', 'control_lot_l1_id', 'control_lot_l2_id', 'limit_version_l1_id', 'limit_version_l2_id', 'policy_version', 'run_seq', 'run_timestamp', 'operator_account_id', 'l1_value', 'l1_z', 'l2_value', 'l2_z', 'l3_value', 'l3_z', 'verdict', 'warnings_json', 'rejections_json', 'error_class', 'corrective_action_code', 'corrective_note', 'linked_capa_key', 'lab_id', 'qc_event_id', 'session_id', 'attempt_no', 'parent_run_id', 'calibration_id', 'client_request_id', 'trigger_kind', 'post_escalation_run', 'comment'], remapLab(qcRuns), chunkOpts),
    batchInsert('qc_values', ['id', 'lab_id', 'run_id', 'assay_id', 'level_no', 'control_lot_id', 'target_id', 'measured_value', 'z_score', 'exclude_from_stats', 'exclude_reason', 'void_reason', 'voided_by', 'voided_at', 'created_at'], remapLab(ds.qcValues), chunkOpts),
    batchInsert('weekly_reviews', ['id', 'lab_id', 'week_start', 'week_end', 'status', 'due_at', 'instrument_ids_json', 'snapshot_json', 'snapshot_hash', 'signed_by', 'signed_role', 'signed_at', 'second_signed_by', 'second_signed_at', 'meaning', 'pin_verified', 'comment', 'exceptions_json', 'returned_to', 'version', 'created_at', 'created_by', 'updated_at'], remapLab(weeklyReviews), chunkOpts),
    batchInsert('tickets', ['id', 'lab_id', 'number', 'type', 'severity', 'status', 'title', 'assay_id', 'instrument_id', 'qc_event_id', 'lot_id', 'linked_capa_key', 'jira_issue_key', 'raised_by', 'assigned_to', 'escalation_level', 'ack_due_at', 'acknowledged_at', 'resolved_at', 'closed_at', 'checklist_json', 'suspected_root_cause', 'suspects_json', 'root_cause', 'root_cause_note', 'corrective_action', 'preventive_action', 'preventive_owner', 'target_completion_date', 'repeat_qc_run_id', 'repeat_qc_verified', 'effectiveness_verified', 'patient_impact_json', 'self_closure_warning', 'version', 'created_at', 'created_by', 'updated_at'], remapLab(tickets), chunkOpts),
  ]);

  await insertAuditEntriesBatch(auditEntries);

  await Promise.all([
    batchInsert(
      'lab_memberships',
      ['id', 'lab_id', 'user_id', 'display_name', 'designation', 'department', 'role', 'status', 'assigned_benches_json', 'assigned_instrument_ids_json', 'capability_overrides_json', 'invited_by', 'version', 'created_at', 'created_by', 'updated_at'],
      memberships,
      chunkOpts,
    ),
    batchInsert(
      'user_accounts',
      ['id', 'email', 'display_name', 'password_hash', 'password_salt', 'password_failed_attempts', 'password_locked_until', 'status', 'is_demo', 'created_at', 'updated_at'],
      userAccounts,
      chunkOpts,
    ),
  ]);

  // Final commit marker row
  await batchInsert(
    'labs',
    ['id', 'name', 'slug', 'lab_code', 'facility_code', 'accreditation_no', 'accreditation_standard', 'country', 'timezone', 'lab_type', 'departments_json', 'settings_json', 'onboarding_state_json', 'status', 'plan', 'is_demo', 'support_access_enabled', 'registered_at', 'version', 'created_at', 'created_by', 'updated_at'],
    [labRow],
    chunkOpts,
  );

  return {
    status: 'PROVISIONED',
    labId: DEMO_LAB_ID,
    staffCount: DEMO_STAFF_ROSTER.length,
    judgeAccounts: userAccounts.length,
    wipedLegacyCohortA,
  };
}

let inFlightProvision: Promise<void> | null = null;

/**
 * One-time silent backend provisioner gated by KVS marker.
 * Option B: cleanly wipes legacy Cohort A practice data only when no real user labs exist,
 * then seeds the isolated PrecisionPath Diagnostics Demo Lab for judge evaluation.
 */
export async function ensureJudgeDemoLabProvisioned(): Promise<void> {
  if (inFlightProvision) return inFlightProvision;
  inFlightProvision = (async () => {
    let acquiredLock = false;
    try {
      const marker = await kvs.get<{ labId?: string }>(DEMO_PROVISION_MARKER_KEY);
      if (marker?.labId === DEMO_LAB_ID) return;

      // Cross-invocation lock: concurrent first-open requests must not seed simultaneously.
      const lock = await kvs.get<{ at?: number }>(DEMO_PROVISION_LOCK_KEY);
      if (lock?.at && Date.now() - lock.at < 60_000) return;
      await kvs.set(DEMO_PROVISION_LOCK_KEY, { at: Date.now() });
      acquiredLock = true;

      const res = await provisionPrecisionPathDemoLab({ wipeLegacyCohortA: true });
      await kvs.set(DEMO_PROVISION_MARKER_KEY, {
        labId: res.labId,
        staffCount: res.staffCount,
        judgeAccounts: res.judgeAccounts,
        wipedLegacyCohortA: res.wipedLegacyCohortA,
        provisionedAt: new Date().toISOString(),
      });
      console.info(
        `[LabVigil][DemoProvisioner] status=${res.status} labId=${res.labId} wiped=${String(res.wipedLegacyCohortA)}`,
      );
    } catch (err) {
      console.error('[LabVigil][DemoProvisioner] Failed to provision PrecisionPath demo lab:', err);
    } finally {
      if (acquiredLock) {
        await kvs.delete(DEMO_PROVISION_LOCK_KEY).catch(() => undefined);
      }
      inFlightProvision = null;
    }
  })();
  return inFlightProvision;
}
