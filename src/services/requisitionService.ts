import { randomUUID } from 'node:crypto';
import { LotCategory } from '../engine/inventoryBurnRate';
import { assertNoPhi } from '../engine/phiGuard';
import {
  executeDml,
  fromNullableMySqlDateTime,
  normalizeSecondPrecisionIso,
  queryRows,
  toMySqlDate,
  toMySqlDateTime,
} from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';
import { receiveLot } from './inventoryService';
import { createTicket } from './ticketService';

export type RequisitionStatus =
  | 'draft'
  | 'submitted'
  | 'validated'
  | 'approved'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'rejected'
  | 'cancelled';

export interface RequisitionLineInput {
  productId: string;
  packsRequested: number;
  unitsPerPack?: number;
  estimatedUnitCost?: number | null;
}

export interface RequisitionRecord {
  id: string;
  labId: string;
  number: string;
  status: RequisitionStatus;
  ticketId: string | null;
  requestedBy: string;
  validatedBy: string | null;
  approvedBy: string | null;
  neededBy: string | null;
  supplier: string | null;
  urgency: string;
  justification: string | null;
  currency: string;
  totalEstimatedCost: number;
  version: number;
  createdAt: string;
  lines: Array<{
    id: string;
    productId: string;
    packsRequested: number;
    packsReceived: number;
    unitsPerPack: number;
    estimatedUnitCost: number | null;
  }>;
}

/**
 * Bench action ("Escalate for Reorder") allowed for any role with
 * `inventory.requisition_create` (`reorder_only` or `allow`).
 */
export async function escalateForReorder(params: {
  labId: string;
  actor: ScopedActor;
  lotId: string;
  note?: string;
}) {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.requisition_create', { requisitionAction: 'reorder' });
  const lotRows = await repo.selectByLab<Record<string, unknown>>('inventory_lots', '`id` = ?', [params.lotId]);
  const lotLabel = lotRows[0] ? String(lotRows[0].lot_number) : params.lotId;
  const ticket = await createTicket({
    labId: params.labId,
    actor: params.actor,
    type: 'stock_request',
    severity: 'high',
    title: `Low stock reorder request: lot ${lotLabel}${params.note ? ` — ${params.note}` : ''}`.slice(0, 240),
    lotId: params.lotId,
  });
  await repo.audit({
    eventType: 'LOT_REORDER_ESCALATED',
    entityRef: params.lotId,
    payload: { ticketId: ticket.id, ticketNumber: ticket.number },
  });
  return { ticket };
}

export async function createRequisition(params: {
  labId: string;
  actor: ScopedActor;
  ticketId?: string | null;
  supplier?: string | null;
  neededBy?: string | null;
  urgency?: string;
  justification?: string | null;
  currency?: string;
  lines: RequisitionLineInput[];
}): Promise<RequisitionRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.requisition_create', { requisitionAction: 'create_submit' });
  assertNoPhi(
    { supplier: params.supplier ?? '', justification: params.justification ?? '' },
    'createRequisition',
  );
  if (!params.lines || params.lines.length === 0) {
    throw new Error('At least one requisition line item is required.');
  }

  const cntRows = await queryRows<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM `requisitions` WHERE `lab_id` = ?',
    [params.labId],
  );
  const number = `REQ-${String(Number(cntRows[0]?.cnt ?? 0) + 1).padStart(4, '0')}`;
  const id = randomUUID();
  const totalEstimatedCost = params.lines.reduce(
    (s, l) => s + Math.max(0, l.packsRequested) * Math.max(0, l.estimatedUnitCost ?? 0),
    0,
  );
  const now = new Date();
  const nowSql = toMySqlDateTime(now);

  await repo.insertByLab(
    'requisitions',
    [
      'id', 'lab_id', 'number', 'status', 'ticket_id', 'requested_by',
      'validated_by', 'approved_by', 'needed_by', 'supplier', 'urgency',
      'justification', 'currency', 'total_estimated_cost', 'version',
      'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, number, 'draft', params.ticketId ?? null, params.actor.accountId,
      null, null, params.neededBy ? toMySqlDate(params.neededBy) : null,
      params.supplier ?? null, params.urgency ?? 'normal',
      params.justification ?? null, params.currency ?? 'USD',
      Math.round(totalEstimatedCost * 100) / 100, 1,
      nowSql, params.actor.accountId, nowSql,
    ],
  );

  const createdLines: RequisitionRecord['lines'] = [];
  for (const line of params.lines) {
    const lid = randomUUID();
    const upp = line.unitsPerPack ?? 100;
    await repo.insertByLab(
      'requisition_lines',
      [
        'id', 'lab_id', 'requisition_id', 'product_id',
        'packs_requested', 'packs_received', 'units_per_pack', 'estimated_unit_cost',
      ],
      [lid, params.labId, id, line.productId, line.packsRequested, 0, upp, line.estimatedUnitCost ?? null],
    );
    createdLines.push({
      id: lid,
      productId: line.productId,
      packsRequested: line.packsRequested,
      packsReceived: 0,
      unitsPerPack: upp,
      estimatedUnitCost: line.estimatedUnitCost ?? null,
    });
  }

  await repo.audit({
    eventType: 'REQUISITION_CREATED',
    entityRef: id,
    payload: { number, lineCount: createdLines.length, ticketId: params.ticketId ?? null },
  });

  return {
    id,
    labId: params.labId,
    number,
    status: 'draft',
    ticketId: params.ticketId ?? null,
    requestedBy: params.actor.accountId,
    validatedBy: null,
    approvedBy: null,
    neededBy: params.neededBy ?? null,
    supplier: params.supplier ?? null,
    urgency: params.urgency ?? 'normal',
    justification: params.justification ?? null,
    currency: params.currency ?? 'USD',
    totalEstimatedCost: Math.round(totalEstimatedCost * 100) / 100,
    version: 1,
    createdAt: normalizeSecondPrecisionIso(now),
    lines: createdLines,
  };
}

export async function transitionRequisitionStatus(params: {
  labId: string;
  actor: ScopedActor;
  requisitionId: string;
  nextStatus: RequisitionStatus;
}): Promise<{ id: string; status: RequisitionStatus; version: number }> {
  const repo = createScopedRepo(params.labId, params.actor);

  if (params.nextStatus === 'approved' || params.nextStatus === 'rejected') {
    await repo.requireCapability('inventory.requisition_approve', { requisitionAction: 'approve' });
  } else if (params.nextStatus === 'validated') {
    await repo.requireCapability('inventory.requisition_create', { requisitionAction: 'validate_qty' });
  } else {
    await repo.requireCapability('inventory.requisition_create', { requisitionAction: 'create_submit' });
  }

  const rows = await repo.selectByLab<Record<string, unknown>>('requisitions', '`id` = ?', [params.requisitionId]);
  if (!rows[0]) throw new Error(`Requisition '${params.requisitionId}' not found.`);
  const version = Number(rows[0].version ?? 1);
  const nowSql = toMySqlDateTime(new Date());

  const sets = ['`status` = ?', '`updated_at` = ?'];
  const vals: Array<string | number | null> = [params.nextStatus, nowSql];
  if (params.nextStatus === 'validated') {
    sets.push('`validated_by` = ?');
    vals.push(params.actor.accountId);
  }
  if (params.nextStatus === 'approved') {
    sets.push('`approved_by` = ?');
    vals.push(params.actor.accountId);
  }

  await repo.updateByIdAndLab('requisitions', params.requisitionId, sets.join(', '), vals, version);
  await repo.audit({
    eventType: `REQUISITION_${params.nextStatus.toUpperCase()}`,
    entityRef: params.requisitionId,
    payload: { number: String(rows[0].number), nextStatus: params.nextStatus },
  });

  return { id: params.requisitionId, status: params.nextStatus, version: version + 1 };
}

/**
 * "Receive Into Inventory" prefilled flow from an approved/ordered requisition:
 * creates the new quarantine lot(s), updates `packs_received`, transitions
 * requisition to `received` (or `partially_received`), and closes linked `stock_request` ticket.
 */
export async function receiveFromRequisition(params: {
  labId: string;
  actor: ScopedActor;
  requisitionId: string;
  lineId: string;
  lotType: LotCategory;
  lotNumber: string;
  packsReceived: number;
  unitsPerPack: number;
  expiryDate: string;
  openStabilityDays?: number;
}): Promise<{ lotId: string; requisitionStatus: RequisitionStatus; closedTicketId: string | null }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('inventory.receive');

  const reqRows = await repo.selectByLab<Record<string, unknown>>('requisitions', '`id` = ?', [params.requisitionId]);
  if (!reqRows[0]) throw new Error(`Requisition '${params.requisitionId}' not found.`);
  const req = reqRows[0];

  const lot = await receiveLot({
    labId: params.labId,
    actor: params.actor,
    productId: String((await repo.selectByLab<Record<string, unknown>>('requisition_lines', '`id` = ?', [params.lineId]))[0]?.product_id ?? 'prod-unknown'),
    lotType: params.lotType,
    lotNumber: params.lotNumber,
    supplier: req.supplier ? String(req.supplier) : undefined,
    packsReceived: params.packsReceived,
    unitsPerPack: params.unitsPerPack,
    expiryDate: params.expiryDate,
    openStabilityDays: params.openStabilityDays,
  });

  await executeDml(
    'UPDATE `requisition_lines` SET `packs_received` = `packs_received` + ? WHERE `id` = ? AND `lab_id` = ?',
    [params.packsReceived, params.lineId, params.labId],
  );

  const lines = await repo.selectByLab<Record<string, unknown>>('requisition_lines', '`requisition_id` = ?', [params.requisitionId]);
  const allComplete = lines.length > 0 && lines.every((l) => Number(l.packs_received ?? 0) >= Number(l.packs_requested ?? 0));
  const nextStatus: RequisitionStatus = allComplete ? 'received' : 'partially_received';
  const nowSql = toMySqlDateTime(new Date());

  await repo.updateByIdAndLab(
    'requisitions',
    params.requisitionId,
    '`status` = ?, `updated_at` = ?',
    [nextStatus, nowSql],
    Number(req.version ?? 1),
  );

  let closedTicketId: string | null = null;
  if (allComplete && req.ticket_id) {
    closedTicketId = String(req.ticket_id);
    await executeDml(
      "UPDATE `tickets` SET `status` = 'closed', `closed_at` = ?, `resolved_at` = COALESCE(`resolved_at`, ?), `updated_at` = ? WHERE `id` = ? AND `lab_id` = ?",
      [nowSql, nowSql, nowSql, closedTicketId, params.labId],
    );
  }

  await repo.audit({
    eventType: 'REQUISITION_RECEIVED_INTO_INVENTORY',
    entityRef: params.requisitionId,
    payload: { lotId: lot.id, nextStatus, closedTicketId },
  });

  return { lotId: lot.id, requisitionStatus: nextStatus, closedTicketId };
}

export async function listRequisitionsForLab(
  labId: string,
  actor: ScopedActor,
): Promise<RequisitionRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const reqs = await repo.selectByLab<Record<string, unknown>>('requisitions', undefined, [], '`created_at` DESC');
  const lines = await repo.selectByLab<Record<string, unknown>>('requisition_lines').catch(() => []);
  const byReq = new Map<string, RequisitionRecord['lines']>();
  for (const l of lines) {
    const rid = String(l.requisition_id);
    const list = byReq.get(rid) ?? [];
    list.push({
      id: String(l.id),
      productId: String(l.product_id),
      packsRequested: Number(l.packs_requested),
      packsReceived: Number(l.packs_received ?? 0),
      unitsPerPack: Number(l.units_per_pack ?? 1),
      estimatedUnitCost: l.estimated_unit_cost !== null && l.estimated_unit_cost !== undefined ? Number(l.estimated_unit_cost) : null,
    });
    byReq.set(rid, list);
  }
  return reqs.map((r) => ({
    id: String(r.id),
    labId: String(r.lab_id),
    number: String(r.number),
    status: String(r.status) as RequisitionStatus,
    ticketId: r.ticket_id ? String(r.ticket_id) : null,
    requestedBy: String(r.requested_by),
    validatedBy: r.validated_by ? String(r.validated_by) : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    neededBy: r.needed_by ? String(r.needed_by).slice(0, 10) : null,
    supplier: r.supplier ? String(r.supplier) : null,
    urgency: String(r.urgency ?? 'normal'),
    justification: r.justification ? String(r.justification) : null,
    currency: String(r.currency ?? 'USD'),
    totalEstimatedCost: Number(r.total_estimated_cost ?? 0),
    version: Number(r.version ?? 1),
    createdAt: fromNullableMySqlDateTime(r.created_at as string | null) ?? String(r.created_at),
    lines: byReq.get(String(r.id)) ?? [],
  }));
}
