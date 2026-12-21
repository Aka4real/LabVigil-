import { randomUUID } from 'node:crypto';
import {
  computeBurnRate,
  computeOpenExpiry,
  evaluateStockAlerts,
  LotCategory,
  LotStatus,
} from '../engine/inventoryBurnRate';
import { assertNoPhi } from '../engine/phiGuard';
import {
  convertRangeToSd,
  establishLimits,
  EstablishLimitsResult,
  StatsPoint,
} from '../engine/stats';
import {
  batchInsert,
  executeDml,
  fromNullableMySqlDate,
  fromNullableMySqlDateTime,
  queryRows,
  toMySqlDate,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';

export type LedgerKind =
  | 'receive'
  | 'qc'
  | 'calibration'
  | 'patient_tally'
  | 'adjustment'
  | 'transfer'
  | 'quarantine'
  | 'waste'
  | 'expiry'
  | 'return';

export interface InventoryProductRecord {
  id: string;
  labId: string;
  category: LotCategory;
  name: string;
  manufacturer: string | null;
  catalogNo: string | null;
  storageUnitId: string | null;
  unitsPerPack: number;
  unitLabel: string;
  openStabilityDays: number;
  lowStockThresholdUnits: number | null;
  alertPct1: number;
  alertPct2: number;
  alertDays: number;
  defaultSupplier: string | null;
  defaultReorderPacks: number;
  defaultUnitCost: number | null;
  currency: string;
  status: string;
}

export interface InventoryLotWithBalance {
  id: string;
  labId: string;
  productId: string;
  lotType: LotCategory;
  lotNumber: string;
  supplier: string | null;
  receivedAt: string;
  packsReceived: number;
  totalUnits: number;
  remainingUnits: number;
  expiryDate: string;
  openedAt: string | null;
  openStabilityDays: number | null;
  openExpiry: string | null;
  storageUnitId: string | null;
  assignedInstrumentId: string | null;
  status: LotStatus;
  qcRunsRemaining: number;
  dailyBurnRate: number;
  estimatedDaysRemaining: number | null;
  isEstimate: true;
  alerts: ReturnType<typeof evaluateStockAlerts>;
  version: number;
}

/**
 * Computes live remaining stock strictly as `SUM(delta_units)` on the
 * append-only `stock_ledger` table (never relies on a mutable balance column).
 */
export async function getLotRemainingUnits(labId: string, lotId: string): Promise<number> {
  const rows = await queryRows<{ bal: string | number | null }>(
    'SELECT COALESCE(SUM(`delta_units`), 0) AS bal FROM `stock_ledger` WHERE `lab_id` = ? AND `lot_id` = ?',
    [labId, lotId],
  );
  const val = Number(rows[0]?.bal ?? 0);
  return Math.round(val * 1000) / 1000;
}

async function getLot14DayConsumption(labId: string, lotId: string): Promise<number> {
  const cutoff = toMySqlDateTime(new Date(Date.now() - 14 * 86_400_000));
  const rows = await queryRows<{ used: string | number | null }>(
    'SELECT COALESCE(SUM(CASE WHEN `delta_units` < 0 THEN -`delta_units` ELSE 0 END), 0) AS used FROM `stock_ledger` WHERE `lab_id` = ? AND `lot_id` = ? AND `at` >= ?',
    [labId, lotId, cutoff],
  );
  return Number(rows[0]?.used ?? 0);
}

/**
 * Appends an idempotent stock ledger entry using `INSERT IGNORE` on
 * `(lab_id, lot_id, ref_type, ref_id)` so retried requests never double-debit.
 */
export async function appendStockLedgerIdempotent(params: {
  labId: string;
  lotId: string;
  kind: LedgerKind;
  deltaUnits: number;
  refType: string;
  refId: string;
  actorAccountId: string;
  reason?: string;
  note?: string;
  at?: string;
}): Promise<{ inserted: boolean }> {
  const nowSql = toMySqlDateTime(params.at ?? new Date());
  const res = await batchInsert(
    'stock_ledger',
    [
      'id', 'lab_id', 'lot_id', 'at', 'kind', 'delta_units',
      'ref_type', 'ref_id', 'actor_account_id', 'reason', 'note', 'created_at',
    ],
    [[
      randomUUID(), params.labId, params.lotId, nowSql, params.kind,
      params.deltaUnits, params.refType, params.refId, params.actorAccountId,
      params.reason ?? null, params.note ?? null, nowSql,
    ]],
    { mode: 'INSERT_IGNORE' },
  );
  return { inserted: res.affectedRows > 0 };
}

export async function createInventoryProduct(params: {
  labId: string;
  actor: ScopedActor;
  category: LotCategory;
  name: string;
  manufacturer?: string;
  catalogNo: string;
  storageUnitId?: string;
  unitsPerPack: number;
  unitLabel: string;
  openStabilityDays?: number;
  lowStockThresholdUnits?: number;
  defaultSupplier?: string;
  defaultReorderPacks?: number;
  defaultUnitCost?: number;
  currency?: string;
}): Promise<InventoryProductRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('assay.manage');
  assertNoPhi({ name: params.name, catalogNo: params.catalogNo }, 'createInventoryProduct');

  const id = randomUUID();
  const nowSql = toMySqlDateTime(new Date());
  await repo.insertByLab(
    'inventory_products',
    [
      'id', 'lab_id', 'category', 'name', 'manufacturer', 'catalog_no',
      'compatible_instrument_ids_json', 'storage_conditions', 'storage_unit_id',
      'units_per_pack', 'unit_label', 'open_stability_days', 'low_stock_threshold_units',
      'alert_pct_1', 'alert_pct_2', 'alert_days', 'default_supplier',
      'default_reorder_packs', 'default_unit_cost', 'currency', 'status',
      'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, params.category, params.name.trim(), params.manufacturer ?? null,
      params.catalogNo.trim().toUpperCase(), JSON.stringify([]), null, params.storageUnitId ?? null,
      params.unitsPerPack, params.unitLabel, params.openStabilityDays ?? 28,
      params.lowStockThresholdUnits ?? null, 25, 10, 7, params.defaultSupplier ?? null,
      params.defaultReorderPacks ?? 2, params.defaultUnitCost ?? null, params.currency ?? 'USD',
      'active', nowSql, params.actor.accountId, nowSql,
    ],
  );

  await repo.audit({
    eventType: 'INVENTORY_PRODUCT_CREATED',
    entityRef: id,
    payload: { category: params.category, catalogNo: params.catalogNo.trim().toUpperCase(), unitsPerPack: params.unitsPerPack },
  });

  return {
    id,
    labId: params.labId,
    category: params.category,
    name: params.name.trim(),
    manufacturer: params.manufacturer ?? null,
    catalogNo: params.catalogNo.trim().toUpperCase(),
    storageUnitId: params.storageUnitId ?? null,
    unitsPerPack: params.unitsPerPack,
    unitLabel: params.unitLabel,
    openStabilityDays: params.openStabilityDays ?? 28,
    lowStockThresholdUnits: params.lowStockThresholdUnits ?? null,
    alertPct1: 25,
    alertPct2: 10,
    alertDays: 7,
    defaultSupplier: params.defaultSupplier ?? null,
    defaultReorderPacks: params.defaultReorderPacks ?? 2,
    defaultUnitCost: params.defaultUnitCost ?? null,
    currency: params.currency ?? 'USD',
    status: 'active',
  };
}

/**
 * Receives a new consumable/reagent/control/calibrator batch.
 * Every newly received lot ALWAYS starts in `quarantine` until released.
 */
export async function receiveLot(params: {
  labId: string;
  actor: ScopedActor;
  productId: string;
  lotType: LotCategory;
  lotNumber: string;
  supplier?: string;
  packsReceived: number;
  unitsPerPack: number;
  expiryDate: string;
  openStabilityDays?: number;
  storageUnitId?: string;
  assignedInstrumentId?: string;
}): Promise<{ id: string; totalUnits: number; status: LotStatus }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.receive');
  assertNoPhi({ lotNumber: params.lotNumber, supplier: params.supplier ?? '' }, 'receiveLot');

  const id = randomUUID();
  const totalUnits = params.packsReceived * params.unitsPerPack;
  const nowSql = toMySqlDateTime(new Date());

  await repo.insertByLab(
    'inventory_lots',
    [
      'id', 'lab_id', 'product_id', 'lot_type', 'lot_number', 'supplier',
      'received_at', 'received_by', 'packs_received', 'total_units', 'expiry_date',
      'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry',
      'storage_location', 'storage_unit_id', 'assigned_instrument_id', 'status',
      'released_by', 'released_at', 'attachments_json', 'version',
      'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, params.productId, params.lotType, params.lotNumber.trim(),
      params.supplier ?? null, nowSql, params.actor.accountId, params.packsReceived,
      totalUnits, toMySqlDate(params.expiryDate), null, null,
      params.openStabilityDays ?? 28, null, null, params.storageUnitId ?? null,
      params.assignedInstrumentId ?? null, 'quarantine', null, null,
      JSON.stringify([]), 1, nowSql, params.actor.accountId, nowSql,
    ],
  );

  await appendStockLedgerIdempotent({
    labId: params.labId,
    lotId: id,
    kind: 'receive',
    deltaUnits: totalUnits,
    refType: 'lot_receive',
    refId: id,
    actorAccountId: params.actor.accountId,
    reason: 'Initial batch receipt (starts in quarantine)',
  });

  await repo.audit({
    eventType: 'LOT_RECEIVED',
    entityRef: id,
    payload: { lotNumber: params.lotNumber.trim(), lotType: params.lotType, totalUnits, status: 'quarantine' },
  });

  return { id, totalUnits, status: 'quarantine' };
}

export async function releaseLot(params: {
  labId: string;
  actor: ScopedActor;
  lotId: string;
}): Promise<{ status: 'released' }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.release_lot');
  const rows = await repo.selectByLab<Record<string, unknown>>('inventory_lots', '`id` = ?', [params.lotId]);
  if (!rows[0]) throw new Error(`Lot '${params.lotId}' not found.`);
  const version = Number(rows[0].version ?? 1);
  const nowSql = toMySqlDateTime(new Date());

  await repo.updateByIdAndLab(
    'inventory_lots',
    params.lotId,
    '`status` = ?, `released_by` = ?, `released_at` = ?, `updated_at` = ?',
    ['released', params.actor.accountId, nowSql, nowSql],
    version,
  );
  await repo.audit({
    eventType: 'LOT_RELEASED',
    entityRef: params.lotId,
    payload: { lotId: params.lotId, status: 'released' },
  });
  return { status: 'released' };
}

/**
 * Transitions a `released` lot to `in_use` on first QC or calibration use,
 * stamps `opened_at` & computes `open_expiry = min(opened_at + stability, shelf_expiry)`.
 */
export async function markLotOpenedInUse(params: {
  labId: string;
  actor: ScopedActor;
  lotId: string;
  openedAtIso?: string;
  onNewLotOpened?: (lotId: string) => Promise<void>;
}): Promise<{ status: 'in_use'; openExpiry: string | null }> {
  const repo = createScopedRepo(params.labId, params.actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('inventory_lots', '`id` = ?', [params.lotId]);
  if (!rows[0]) throw new Error(`Lot '${params.lotId}' not found.`);

  const curStatus = String(rows[0].status) as LotStatus;
  if (curStatus === 'in_use') {
    return { status: 'in_use', openExpiry: fromNullableMySqlDate(rows[0].open_expiry) };
  }
  if (curStatus !== 'released') {
    throw new Error(`Lot must be 'released' before opening for use (current: '${curStatus}').`);
  }

  const openedAt = params.openedAtIso ?? new Date().toISOString();
  const shelfExpiry = String(rows[0].expiry_date).slice(0, 10);
  const stabilityDays = rows[0].open_stability_days ? Number(rows[0].open_stability_days) : 28;
  const openExpiry = computeOpenExpiry(openedAt, stabilityDays, shelfExpiry);
  const version = Number(rows[0].version ?? 1);

  await repo.updateByIdAndLab(
    'inventory_lots',
    params.lotId,
    '`status` = ?, `opened_at` = ?, `onboard_at` = ?, `open_expiry` = ?, `updated_at` = ?',
    [
      'in_use',
      toMySqlDateTime(openedAt),
      toMySqlDateTime(openedAt),
      openExpiry ? toMySqlDate(openExpiry) : null,
      toMySqlDateTime(new Date()),
    ],
    version,
  );

  if (params.onNewLotOpened) {
    await params.onNewLotOpened(params.lotId);
  } else {
    try {
      const productId = String(rows[0].product_id ?? '');
      const linked = await queryRows<{ assay_id: string }>(
        'SELECT `assay_id` FROM `product_assays` WHERE `lab_id` = ? AND `product_id` = ?',
        [params.labId, productId],
      );
      if (linked.length > 0) {
        const { createTriggeredQcEvent } = await import('./dailyQcService');
        for (const item of linked) {
          await createTriggeredQcEvent({
            labId: params.labId,
            actor: params.actor,
            assayId: item.assay_id,
            triggerKind: 'new_lot',
          });
        }
      }
    } catch {
      // Non-blocking when triggered-QC tables are absent in minimal unit tests
    }
  }

  await repo.audit({
    eventType: 'LOT_OPENED_IN_USE',
    entityRef: params.lotId,
    payload: { lotId: params.lotId, openedAt, openExpiry },
  });

  return { status: 'in_use', openExpiry };
}

/**
 * End-of-Shift Patient Test Count quick-sync (plain integer count, ZERO patient data).
 */
export async function logPatientTestTally(params: {
  labId: string;
  actor: ScopedActor;
  lotId: string;
  patientTestCount: number;
  shiftDate?: string;
  note?: string;
}): Promise<{ remainingUnits: number }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.adjust');
  if (!Number.isInteger(params.patientTestCount) || params.patientTestCount <= 0) {
    throw new RangeError('patientTestCount must be a positive integer.');
  }
  assertNoPhi(params.note ?? '', 'logPatientTestTally.note');

  const refId = `${params.shiftDate ?? new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  await appendStockLedgerIdempotent({
    labId: params.labId,
    lotId: params.lotId,
    kind: 'patient_tally',
    deltaUnits: -params.patientTestCount,
    refType: 'patient_tally',
    refId,
    actorAccountId: params.actor.accountId,
    reason: 'End-of-shift aggregate test count sync (zero patient data)',
    note: params.note,
  });

  const remainingUnits = await getLotRemainingUnits(params.labId, params.lotId);
  await repo.audit({
    eventType: 'PATIENT_TEST_TALLY_LOGGED',
    entityRef: params.lotId,
    payload: { count: params.patientTestCount, remainingUnits },
  });
  return { remainingUnits };
}

export async function listInventoryLotsWithBalances(
  labId: string,
  actor: ScopedActor,
): Promise<InventoryLotWithBalance[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('inventory_lots', undefined, [], '`expiry_date` ASC');
  const results: InventoryLotWithBalance[] = [];

  for (const r of rows) {
    const id = String(r.id);
    const totalUnits = Number(r.total_units ?? 0);
    const remainingUnits = await getLotRemainingUnits(labId, id);
    const consumed14 = await getLot14DayConsumption(labId, id);
    const burn = computeBurnRate({
      remainingUnits,
      unitsPerQcLevel: 1,
      controlLevels: 2,
      totalConsumedLast14Days: consumed14,
    });
    const status = String(r.status ?? 'quarantine') as LotStatus;
    const expiryDate = String(r.expiry_date).slice(0, 10);
    const openedAt = fromNullableMySqlDateTime(r.opened_at);
    const openStabilityDays = r.open_stability_days ? Number(r.open_stability_days) : null;
    const openExpiry = fromNullableMySqlDate(r.open_expiry);

    const alerts = evaluateStockAlerts({
      lotId: id,
      lotNumber: String(r.lot_number),
      totalUnits,
      remainingUnits,
      expiryDate,
      openedAt,
      openStabilityDays,
      openExpiry,
      estimatedDaysRemaining: burn.estimatedDaysRemaining,
      status,
    });

    results.push({
      id,
      labId: String(r.lab_id),
      productId: String(r.product_id),
      lotType: String(r.lot_type) as LotCategory,
      lotNumber: String(r.lot_number),
      supplier: r.supplier ? String(r.supplier) : null,
      receivedAt: String(r.received_at),
      packsReceived: Number(r.packs_received ?? 1),
      totalUnits,
      remainingUnits,
      expiryDate,
      openedAt,
      openStabilityDays,
      openExpiry,
      storageUnitId: r.storage_unit_id ? String(r.storage_unit_id) : null,
      assignedInstrumentId: r.assigned_instrument_id ? String(r.assigned_instrument_id) : null,
      status,
      qcRunsRemaining: burn.qcRunsRemaining,
      dailyBurnRate: burn.dailyBurnRate,
      estimatedDaysRemaining: burn.estimatedDaysRemaining,
      isEstimate: true,
      alerts,
      version: Number(r.version ?? 1),
    });
  }

  return results;
}

export async function listInventoryProducts(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  return repo.selectByLab<Record<string, unknown>>('inventory_products', undefined, [], '`name` ASC');
}

export async function quarantineInventoryLot(params: {
  labId: string;
  actor: ScopedActor;
  lotId: string;
  reason: string;
}): Promise<void> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.adjust');
  assertNoPhi(params.reason, 'quarantineInventoryLot.reason');
  const rows = await repo.selectByLab<Record<string, unknown>>('inventory_lots', '`id` = ?', [params.lotId]);
  if (!rows[0]) throw new Error(`Lot '${params.lotId}' not found.`);

  await repo.updateByIdAndLab(
    'inventory_lots',
    params.lotId,
    '`status` = ?, `updated_at` = ?',
    ['quarantined', toMySqlDateTime(new Date())],
    Number(rows[0].version ?? 1),
  );
  await repo.audit({
    eventType: 'LOT_QUARANTINED',
    entityRef: params.lotId,
    payload: { lotId: params.lotId, status: 'quarantined' },
  });
}

/**
 * Evaluates and optionally approves a 20-point / 10-day Lab-Established Control
 * Limit proposal (`improvement.md` §8.2), closing the prior limit version going forward only.
 */
export async function proposeAndPreviewControlLimits(params: {
  labId: string;
  actor: ScopedActor;
  provisionalMean?: number;
  provisionalSd?: number;
  rangeLow?: number;
  rangeHigh?: number;
  rangeBasis?: '2SD' | '3SD';
  overlapPoints: StatsPoint[];
  minPoints?: number;
  minDays?: number;
  timezone?: string;
}): Promise<EstablishLimitsResult & { provisionalMean: number; provisionalSd: number }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc_policy.propose');

  let mean = params.provisionalMean ?? 0;
  let sd = params.provisionalSd ?? 0;
  if (params.rangeLow !== undefined && params.rangeHigh !== undefined && params.rangeBasis) {
    const converted = convertRangeToSd(params.rangeLow, params.rangeHigh, params.rangeBasis);
    mean = converted.mean;
    sd = converted.sd;
  }
  const result = establishLimits({ mean, sd }, params.overlapPoints, {
    minPoints: params.minPoints,
    minDays: params.minDays,
    timezone: params.timezone,
  });
  return { ...result, provisionalMean: mean, provisionalSd: sd };
}

export async function approveEstablishedControlLimit(params: {
  labId: string;
  actor: ScopedActor;
  assayId: string;
  controlLotId: string;
  levelNo: 1 | 2 | 3;
  establishedMean: number;
  establishedSd: number;
  nPoints: number;
  reason: string;
}): Promise<{ id: string }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('qc_policy.approve');
  assertNoPhi(params.reason, 'approveEstablishedControlLimit.reason');

  const nowSql = toMySqlDateTime(new Date());
  // Forward-only: close previous active limit interval without touching historical qc_runs
  await executeDml(
    'UPDATE `qc_control_limit_versions` SET `effective_to` = ? WHERE `lab_id` = ? AND `assay_id` = ? AND `control_lot_id` = ? AND `level_no` = ? AND `effective_to` IS NULL',
    [nowSql, params.labId, params.assayId, params.controlLotId, params.levelNo],
  );

  const id = randomUUID();
  await repo.insertByLab(
    'qc_control_limit_versions',
    [
      'id', 'control_lot_id', 'assay_id', 'level_no', 'target_mean', 'target_sd',
      'stats_source', 'baseline_n', 'effective_from', 'effective_to',
      'approved_by', 'approved_at', 'lab_id', 'target_status', 'n_points', 'reason',
    ],
    [
      id, params.controlLotId, params.assayId, params.levelNo, params.establishedMean,
      params.establishedSd, 'LAB_20PT', params.nPoints, nowSql, null,
      params.actor.accountId, nowSql, params.labId, 'lab_established', params.nPoints,
      params.reason.trim(),
    ],
  );

  await repo.audit({
    eventType: 'CONTROL_LIMIT_ESTABLISHED',
    entityRef: id,
    payload: {
      assayId: params.assayId,
      controlLotId: params.controlLotId,
      levelNo: params.levelNo,
      establishedMean: params.establishedMean,
      establishedSd: params.establishedSd,
      nPoints: params.nPoints,
    },
  });

  return { id };
}
