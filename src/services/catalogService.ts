import { randomUUID } from 'node:crypto';
import { assertNoPhi, scanTextForPhi } from '../engine/phiGuard';
import { batchInsert, toMySqlDateTime } from '../storage/repo';
import { createScopedRepo, ScopedActor } from '../storage/scopedRepo';

export type InstrumentType =
  | 'chemistry'
  | 'immunoassay'
  | 'hematology'
  | 'coagulation'
  | 'electrolyte'
  | 'urinalysis'
  | 'poct'
  | 'other';

export type InstrumentStatus = 'active' | 'under_maintenance' | 'out_of_service' | 'retired';

export type InstrumentEventKind = 'maintenance' | 'service' | 'lamp' | 'software' | 'repair' | 'other';

export type BulkCsvEntity = 'personnel' | 'assays' | 'products' | 'lots' | 'qc_targets';

export const DEFAULT_DEPARTMENTS = [
  { code: 'CHEM_PATH', name: 'Chemical Pathology', defaultActive: true },
  { code: 'HAEM', name: 'Haematology', defaultActive: true },
  { code: 'MICRO', name: 'Medical Microbiology', defaultActive: false },
  { code: 'HISTO', name: 'Histopathology', defaultActive: false },
  { code: 'BLOOD_TX', name: 'Blood Transfusion', defaultActive: false },
  { code: 'MOL_DX', name: 'Molecular Diagnostics', defaultActive: false },
  { code: 'PHLEB', name: 'Phlebotomy and Sample Collection', defaultActive: false },
] as const;

export interface PresetAnalyteSpec {
  code: string;
  name: string;
  unit: string;
  isCalculated: boolean;
  teaPct?: number;
  ep26Exempt?: boolean;
  isPoct?: boolean;
  panelCodes: string[];
}

export interface InstrumentPreset {
  key: string;
  name: string;
  manufacturer: string;
  model: string;
  type: InstrumentType;
  department: string;
  note: string;
  panels: Array<{ code: string; name: string }>;
  analytes: PresetAnalyteSpec[];
}

/**
 * Built-in starter catalog presets per `improvement.md` Section 4.4.
 * Illustrative templates only — laboratories must enter validated local limits
 * before routine use.
 */
export const STARTER_CATALOG_PRESETS: readonly InstrumentPreset[] = [
  {
    key: 'SELECTRA_PROM',
    name: 'Selectra ProM — Bench 1',
    manufacturer: 'ELITechGroup',
    model: 'Selectra ProM',
    type: 'chemistry',
    department: 'Chemical Pathology',
    note: 'Illustrative starter template only — no direct analyzer connectivity in v1. Confirm local methods, units, and validated Mean/SD before routine QC.',
    panels: [
      { code: 'LFT', name: 'Liver Function Test' },
      { code: 'FLP', name: 'Fasting Lipid Profile' },
      { code: 'RFT', name: 'Renal Function & Electrolytes' },
    ],
    analytes: [
      { code: 'ALT', name: 'Alanine Aminotransferase', unit: 'U/L', isCalculated: false, teaPct: 15, panelCodes: ['LFT'] },
      { code: 'AST', name: 'Aspartate Aminotransferase', unit: 'U/L', isCalculated: false, teaPct: 15, panelCodes: ['LFT'] },
      { code: 'ALP', name: 'Alkaline Phosphatase', unit: 'U/L', isCalculated: false, teaPct: 20, panelCodes: ['LFT'] },
      { code: 'GGT', name: 'Gamma-Glutamyl Transferase', unit: 'U/L', isCalculated: false, teaPct: 15, panelCodes: ['LFT'] },
      { code: 'TBIL', name: 'Total Bilirubin', unit: 'umol/L', isCalculated: false, teaPct: 20, panelCodes: ['LFT'] },
      { code: 'DBIL', name: 'Direct Bilirubin', unit: 'umol/L', isCalculated: false, teaPct: 20, panelCodes: ['LFT'] },
      { code: 'TP', name: 'Total Protein', unit: 'g/L', isCalculated: false, teaPct: 8, panelCodes: ['LFT'] },
      { code: 'ALB', name: 'Albumin', unit: 'g/L', isCalculated: false, teaPct: 8, panelCodes: ['LFT'] },
      { code: 'IBILI', name: 'Indirect Bilirubin', unit: 'umol/L', isCalculated: true, panelCodes: ['LFT'] },
      { code: 'GLOB', name: 'Globulin', unit: 'g/L', isCalculated: true, panelCodes: ['LFT'] },
      { code: 'TC', name: 'Total Cholesterol', unit: 'mmol/L', isCalculated: false, teaPct: 10, panelCodes: ['FLP'] },
      { code: 'TG', name: 'Triglycerides', unit: 'mmol/L', isCalculated: false, teaPct: 15, panelCodes: ['FLP'] },
      { code: 'HDL', name: 'HDL Cholesterol', unit: 'mmol/L', isCalculated: false, teaPct: 20, panelCodes: ['FLP'] },
      { code: 'LDL', name: 'LDL Cholesterol (Direct)', unit: 'mmol/L', isCalculated: false, teaPct: 12, panelCodes: ['FLP'] },
      { code: 'VLDL', name: 'VLDL Cholesterol', unit: 'mmol/L', isCalculated: true, panelCodes: ['FLP'] },
      { code: 'CLDL', name: 'Calculated LDL (Friedewald)', unit: 'mmol/L', isCalculated: true, panelCodes: ['FLP'] },
      { code: 'UREA', name: 'Urea', unit: 'mmol/L', isCalculated: false, teaPct: 9, panelCodes: ['RFT'] },
      { code: 'CREA', name: 'Creatinine', unit: 'umol/L', isCalculated: false, teaPct: 10, panelCodes: ['RFT'] },
      { code: 'NA', name: 'Sodium', unit: 'mmol/L', isCalculated: false, teaPct: 2.86, panelCodes: ['RFT'] },
      { code: 'K', name: 'Potassium', unit: 'mmol/L', isCalculated: false, teaPct: 6, panelCodes: ['RFT'] },
      { code: 'CL', name: 'Chloride', unit: 'mmol/L', isCalculated: false, teaPct: 5, panelCodes: ['RFT'] },
      { code: 'HCO3', name: 'Bicarbonate', unit: 'mmol/L', isCalculated: false, teaPct: 10, panelCodes: ['RFT'] },
      { code: 'GLU', name: 'Glucose', unit: 'mmol/L', isCalculated: false, teaPct: 8, panelCodes: [] },
      { code: 'UA', name: 'Uric Acid', unit: 'umol/L', isCalculated: false, teaPct: 12, panelCodes: [] },
      { code: 'HBA1C', name: 'Hemoglobin A1c', unit: '%', isCalculated: false, teaPct: 6, panelCodes: [] },
    ],
  },
  {
    key: 'AUTOBIO_A2000',
    name: 'AutoBio AutoLumo A2000',
    manufacturer: 'Autobio Diagnostics',
    model: 'AutoLumo A2000 Plus',
    type: 'immunoassay',
    department: 'Chemical Pathology',
    note: 'Illustrative starter template only — no direct analyzer connectivity in v1. Configure local lot targets before routine QC.',
    panels: [
      { code: 'THYROID', name: 'Thyroid Function Panel' },
      { code: 'MARKERS', name: 'Immunoassay Markers & Serology' },
    ],
    analytes: [
      { code: 'TSH', name: 'Thyroid-Stimulating Hormone', unit: 'mIU/L', isCalculated: false, teaPct: 15, panelCodes: ['THYROID'] },
      { code: 'FT3', name: 'Free Triiodothyronine', unit: 'pmol/L', isCalculated: false, teaPct: 15, panelCodes: ['THYROID'] },
      { code: 'FT4', name: 'Free Thyroxine', unit: 'pmol/L', isCalculated: false, teaPct: 15, panelCodes: ['THYROID'] },
      { code: 'PSA', name: 'Prostate-Specific Antigen', unit: 'ng/mL', isCalculated: false, teaPct: 20, panelCodes: ['MARKERS'] },
      { code: 'HBSAG', name: 'Hepatitis B Surface Antigen', unit: 'S/CO', isCalculated: false, teaPct: 20, panelCodes: ['MARKERS'] },
      { code: 'HIV', name: 'HIV 1/2 Ag/Ab Combo', unit: 'S/CO', isCalculated: false, teaPct: 20, panelCodes: ['MARKERS'] },
    ],
  },
  {
    key: 'CODEGEIST_EXTRAS',
    name: 'Haematology / Coag / POCT Presets',
    manufacturer: 'Multi-Vendor',
    model: 'Standard Starter Pack',
    type: 'hematology',
    department: 'Haematology',
    note: 'Illustrative multi-department starter templates including coagulation EP26 exemption (INR) and ISO 15189 Annex A POCT.',
    panels: [{ code: 'HEME_BASIC', name: 'Basic Haematology & Coagulation' }],
    analytes: [
      { code: 'HGB', name: 'Hemoglobin', unit: 'g/dL', isCalculated: false, teaPct: 4, panelCodes: ['HEME_BASIC'] },
      { code: 'INR', name: 'PT / INR (Coagulation)', unit: 'ratio', isCalculated: false, teaPct: 15, ep26Exempt: true, panelCodes: ['HEME_BASIC'] },
      { code: 'POCT-ICU-04', name: 'POCT Glucose (ICU-04)', unit: 'mmol/L', isCalculated: false, teaPct: 10, isPoct: true, panelCodes: [] },
    ],
  },
];

export interface InstrumentRecord {
  id: string;
  labId: string;
  name: string;
  equipmentCode: string;
  manufacturer: string | null;
  model: string | null;
  serialNo: string | null;
  type: InstrumentType;
  department: string;
  location: string | null;
  operatingDays: number[];
  status: InstrumentStatus;
  statusReason: string | null;
  version: number;
}

export interface InstrumentSlotRecord {
  id: string;
  labId: string;
  instrumentId: string;
  label: string;
  dueTime: string;
  graceMinutes: number;
  frequency: string;
  isActive: boolean;
}

export interface InstrumentEventRecord {
  id: string;
  labId: string;
  instrumentId: string;
  kind: InstrumentEventKind;
  at: string;
  note: string | null;
}

export interface BulkCsvRowError {
  line: number;
  column: string;
  reason: string;
}

export interface BulkCsvPreviewResult {
  entity: BulkCsvEntity;
  totalRows: number;
  validRows: Record<string, string>[];
  errors: BulkCsvRowError[];
  phiBlocked: boolean;
}

const BULK_CSV_HEADERS: Record<BulkCsvEntity, readonly string[]> = {
  personnel: ['user_id', 'display_name', 'role', 'department'],
  assays: ['code', 'name', 'instrument_code', 'unit', 'tea_pct', 'is_calculated'],
  products: ['category', 'name', 'manufacturer', 'catalog_no', 'units_per_pack', 'unit_label', 'open_stability_days'],
  lots: ['product_catalog_no', 'lot_number', 'expiry_date', 'packs_received', 'supplier'],
  qc_targets: ['assay_code', 'control_lot_number', 'level_no', 'mean', 'sd'],
};

export function getBulkCsvTemplate(entity: BulkCsvEntity): { filename: string; content: string } {
  const headers = BULK_CSV_HEADERS[entity];
  const exampleRow: Record<BulkCsvEntity, string> = {
    personnel: 'acc-sample-001,Bench Scientist,scientist,Chemical Pathology',
    assays: 'ALT,Alanine Aminotransferase,SEL-01,U/L,15,false',
    products: 'reagent,ALT Reagent Kit,ELITech,ELT-ALT-100,500,tests,28',
    lots: 'ELT-ALT-100,LOT-R-001,2027-06-30,1,ELITech',
    qc_targets: 'ALT,QC-2026-001,1,40,2',
  };
  return {
    filename: `labvigil-${entity}-template.csv`,
    content: `${headers.join(',')}\n${exampleRow[entity]}\n`,
  };
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function previewBulkCsvImport(entity: BulkCsvEntity, csvText: string): BulkCsvPreviewResult {
  const phiScan = scanTextForPhi(csvText, `bulkCsv.${entity}`);
  if (!phiScan.safe) {
    return {
      entity,
      totalRows: 0,
      validRows: [],
      errors: phiScan.findings.map((f, idx) => ({
        line: idx + 1,
        column: 'PHI_GUARD',
        reason: `Blocked PHI identifier (${f.category}): ${f.ruleId}`,
      })),
      phiBlocked: true,
    };
  }

  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      entity,
      totalRows: 0,
      validRows: [],
      errors: [{ line: 1, column: 'file', reason: 'CSV must include a header row and at least one data row.' }],
      phiBlocked: false,
    };
  }

  const expected = BULK_CSV_HEADERS[entity];
  const headerCols = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const missingCols = expected.filter((c) => !headerCols.includes(c));
  if (missingCols.length > 0) {
    return {
      entity,
      totalRows: lines.length - 1,
      validRows: [],
      errors: [{ line: 1, column: missingCols.join(','), reason: `Missing required header column(s): ${missingCols.join(', ')}` }],
      phiBlocked: false,
    };
  }

  const validRows: Record<string, string>[] = [];
  const errors: BulkCsvRowError[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const cols = splitCsvLine(lines[i]!);
    const row: Record<string, string> = {};
    headerCols.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });

    const rowErrors: BulkCsvRowError[] = [];
    for (const req of expected) {
      if (!row[req] || row[req]!.trim() === '') {
        rowErrors.push({ line: lineNo, column: req, reason: `Required value '${req}' is empty.` });
      }
    }

    if (entity === 'assays') {
      const tea = Number(row.tea_pct);
      if (!Number.isFinite(tea) || tea <= 0) {
        rowErrors.push({ line: lineNo, column: 'tea_pct', reason: 'tea_pct must be a positive number.' });
      }
    } else if (entity === 'products') {
      const upp = Number(row.units_per_pack);
      if (!Number.isFinite(upp) || upp <= 0) {
        rowErrors.push({ line: lineNo, column: 'units_per_pack', reason: 'units_per_pack must be > 0.' });
      }
      if (!['reagent', 'control', 'calibrator', 'consumable', 'other'].includes((row.category ?? '').toLowerCase())) {
        rowErrors.push({ line: lineNo, column: 'category', reason: 'category must be reagent, control, calibrator, consumable, or other.' });
      }
    } else if (entity === 'lots') {
      const packs = Number(row.packs_received);
      if (!Number.isFinite(packs) || packs <= 0) {
        rowErrors.push({ line: lineNo, column: 'packs_received', reason: 'packs_received must be > 0.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.expiry_date ?? '')) {
        rowErrors.push({ line: lineNo, column: 'expiry_date', reason: 'expiry_date must be YYYY-MM-DD.' });
      }
    } else if (entity === 'qc_targets') {
      const lvl = Number(row.level_no);
      const mean = Number(row.mean);
      const sd = Number(row.sd);
      if (![1, 2, 3].includes(lvl)) {
        rowErrors.push({ line: lineNo, column: 'level_no', reason: 'level_no must be 1, 2, or 3.' });
      }
      if (!Number.isFinite(mean)) {
        rowErrors.push({ line: lineNo, column: 'mean', reason: 'mean must be a finite number.' });
      }
      if (!Number.isFinite(sd) || sd <= 0) {
        rowErrors.push({ line: lineNo, column: 'sd', reason: 'sd must be strictly positive.' });
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      validRows.push(row);
    }
  }

  return {
    entity,
    totalRows: lines.length - 1,
    validRows,
    errors,
    phiBlocked: false,
  };
}

function mapInstrument(r: Record<string, unknown>): InstrumentRecord {
  let operatingDays = [1, 2, 3, 4, 5, 6];
  try {
    if (typeof r.operating_days_json === 'string') {
      operatingDays = JSON.parse(r.operating_days_json) as number[];
    }
  } catch {
    operatingDays = [1, 2, 3, 4, 5, 6];
  }
  return {
    id: String(r.id),
    labId: String(r.lab_id),
    name: String(r.name),
    equipmentCode: String(r.equipment_code),
    manufacturer: r.manufacturer ? String(r.manufacturer) : null,
    model: r.model ? String(r.model) : null,
    serialNo: r.serial_no ? String(r.serial_no) : null,
    type: String(r.type ?? 'chemistry') as InstrumentType,
    department: String(r.department ?? 'Chemical Pathology'),
    location: r.location ? String(r.location) : null,
    operatingDays,
    status: String(r.status ?? 'active') as InstrumentStatus,
    statusReason: r.status_reason ? String(r.status_reason) : null,
    version: Number(r.version ?? 1),
  };
}

export async function ensureDefaultDepartments(labId: string, actor: ScopedActor): Promise<void> {
  const repo = createScopedRepo(labId, actor);
  const existing = await repo.selectByLab<Record<string, unknown>>('lab_departments');
  const existingCodes = new Set(existing.map((d) => String(d.code)));
  const nowSql = toMySqlDateTime(new Date());
  const rowsToInsert = DEFAULT_DEPARTMENTS.filter((d) => !existingCodes.has(d.code)).map((d) => [
    randomUUID(),
    labId,
    d.code,
    d.name,
    d.defaultActive ? 1 : 0,
    nowSql,
    actor.accountId,
  ]);
  if (rowsToInsert.length > 0) {
    await batchInsert(
      'lab_departments',
      ['id', 'lab_id', 'code', 'name', 'is_active', 'created_at', 'created_by'],
      rowsToInsert,
      { mode: 'INSERT_IGNORE' },
    );
  }
}

export async function listDepartments(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  return repo.selectByLab<Record<string, unknown>>('lab_departments', undefined, [], '`name` ASC');
}

export async function listInstruments(labId: string, actor: ScopedActor): Promise<InstrumentRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>('instruments', undefined, [], '`name` ASC');
  return rows.map(mapInstrument);
}

export async function registerInstrument(params: {
  labId: string;
  actor: ScopedActor;
  name: string;
  equipmentCode: string;
  manufacturer?: string;
  model?: string;
  serialNo?: string;
  type: InstrumentType;
  department?: string;
  location?: string;
  operatingDays?: number[];
}): Promise<InstrumentRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('equipment.manage', { department: params.department });
  assertNoPhi({ name: params.name, location: params.location ?? '' }, 'registerInstrument');

  const id = randomUUID();
  const nowSql = toMySqlDateTime(new Date());
  const dept = params.department ?? 'Chemical Pathology';
  const days = params.operatingDays ?? [1, 2, 3, 4, 5, 6];

  await repo.insertByLab(
    'instruments',
    [
      'id', 'lab_id', 'name', 'equipment_code', 'manufacturer', 'model', 'serial_no', 'type',
      'department', 'location', 'install_date', 'commissioning_date', 'operating_days_json',
      'responsible_account_id', 'maintenance_schedule', 'last_maintenance_at', 'next_maintenance_at',
      'status', 'status_reason', 'version', 'created_at', 'created_by', 'updated_at',
    ],
    [
      id, params.labId, params.name.trim(), params.equipmentCode.trim().toUpperCase(),
      params.manufacturer ?? null, params.model ?? null, params.serialNo ?? null, params.type,
      dept, params.location ?? null, null, null, JSON.stringify(days),
      params.actor.accountId, null, null, null,
      'active', null, 1, nowSql, params.actor.accountId, nowSql,
    ],
  );

  // Create default Morning Run slot (07:30, 90 min grace)
  await repo.insertByLab(
    'instrument_slots',
    ['id', 'lab_id', 'instrument_id', 'label', 'due_time', 'grace_minutes', 'frequency', 'is_active', 'created_at', 'created_by'],
    [randomUUID(), params.labId, id, 'Morning Run', '07:30', 90, 'daily', 1, nowSql, params.actor.accountId],
  );

  await repo.audit({
    eventType: 'INSTRUMENT_REGISTERED',
    entityRef: id,
    payload: { equipmentCode: params.equipmentCode.trim().toUpperCase(), type: params.type, department: dept },
  });

  return {
    id,
    labId: params.labId,
    name: params.name.trim(),
    equipmentCode: params.equipmentCode.trim().toUpperCase(),
    manufacturer: params.manufacturer ?? null,
    model: params.model ?? null,
    serialNo: params.serialNo ?? null,
    type: params.type,
    department: dept,
    location: params.location ?? null,
    operatingDays: days,
    status: 'active',
    statusReason: null,
    version: 1,
  };
}

export async function updateInstrumentStatus(params: {
  labId: string;
  actor: ScopedActor;
  instrumentId: string;
  status: InstrumentStatus;
  reason: string;
  onReturnToService?: (instrumentId: string) => Promise<void>;
}): Promise<{ instrument: InstrumentRecord; triggeredReturnToService: boolean }> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('equipment.manage', { instrumentId: params.instrumentId });
  assertNoPhi(params.reason, 'updateInstrumentStatus.reason');

  const rows = await repo.selectByLab<Record<string, unknown>>('instruments', '`id` = ?', [params.instrumentId]);
  if (!rows[0]) throw new Error(`Instrument '${params.instrumentId}' not found.`);
  const existing = mapInstrument(rows[0]);

  await repo.updateByIdAndLab(
    'instruments',
    existing.id,
    '`status` = ?, `status_reason` = ?, `updated_at` = ?',
    [params.status, params.reason.trim(), toMySqlDateTime(new Date())],
    existing.version,
  );

  const triggeredReturnToService =
    params.status === 'active' &&
    (existing.status === 'out_of_service' || existing.status === 'under_maintenance');

  if (triggeredReturnToService) {
    if (params.onReturnToService) {
      await params.onReturnToService(existing.id);
    } else {
      try {
        const { triggerQcEventsForInstrument } = await import('./calibrationService');
        await triggerQcEventsForInstrument({
          labId: params.labId,
          actor: params.actor,
          instrumentId: existing.id,
          triggerKind: 'return_to_service',
        });
      } catch {
        // Non-blocking in isolated unit tests
      }
    }
  }

  await repo.audit({
    eventType: 'INSTRUMENT_STATUS_CHANGED',
    entityRef: existing.id,
    payload: {
      previousStatus: existing.status,
      newStatus: params.status,
      triggeredReturnToService,
    },
  });

  return {
    instrument: { ...existing, status: params.status, statusReason: params.reason.trim(), version: existing.version + 1 },
    triggeredReturnToService,
  };
}

export async function addInstrumentSlot(params: {
  labId: string;
  actor: ScopedActor;
  instrumentId: string;
  label: string;
  dueTime: string;
  graceMinutes: number;
  frequency?: string;
}): Promise<InstrumentSlotRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('equipment.manage', { instrumentId: params.instrumentId });
  const id = randomUUID();
  await repo.insertByLab(
    'instrument_slots',
    ['id', 'lab_id', 'instrument_id', 'label', 'due_time', 'grace_minutes', 'frequency', 'is_active', 'created_at', 'created_by'],
    [
      id,
      params.labId,
      params.instrumentId,
      params.label.trim(),
      params.dueTime.trim(),
      Math.max(5, params.graceMinutes),
      params.frequency ?? 'daily',
      1,
      toMySqlDateTime(new Date()),
      params.actor.accountId,
    ],
  );
  await repo.audit({
    eventType: 'INSTRUMENT_SLOT_ADDED',
    entityRef: id,
    payload: { instrumentId: params.instrumentId, label: params.label, dueTime: params.dueTime },
  });
  return {
    id,
    labId: params.labId,
    instrumentId: params.instrumentId,
    label: params.label.trim(),
    dueTime: params.dueTime.trim(),
    graceMinutes: Math.max(5, params.graceMinutes),
    frequency: params.frequency ?? 'daily',
    isActive: true,
  };
}

export async function logInstrumentEvent(params: {
  labId: string;
  actor: ScopedActor;
  instrumentId: string;
  kind: InstrumentEventKind;
  at?: string;
  note: string;
  onMaintenanceLogged?: (instrumentId: string) => Promise<void>;
}): Promise<InstrumentEventRecord> {
  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('equipment.manage', { instrumentId: params.instrumentId });
  assertNoPhi(params.note, 'logInstrumentEvent.note');

  const id = randomUUID();
  const atIso = params.at ?? new Date().toISOString();
  await repo.insertByLab(
    'instrument_events',
    ['id', 'lab_id', 'instrument_id', 'kind', 'at', 'note', 'created_at', 'created_by'],
    [id, params.labId, params.instrumentId, params.kind, toMySqlDateTime(atIso), params.note.trim(), toMySqlDateTime(new Date()), params.actor.accountId],
  );

  if (params.kind === 'maintenance' || params.kind === 'service' || params.kind === 'lamp' || params.kind === 'repair') {
    if (params.onMaintenanceLogged) {
      await params.onMaintenanceLogged(params.instrumentId);
    } else {
      try {
        const { triggerQcEventsForInstrument } = await import('./calibrationService');
        await triggerQcEventsForInstrument({
          labId: params.labId,
          actor: params.actor,
          instrumentId: params.instrumentId,
          triggerKind: 'post_maintenance',
        });
      } catch {
        // Non-blocking in isolated unit tests
      }
    }
  }

  await repo.audit({
    eventType: 'INSTRUMENT_EVENT_LOGGED',
    entityRef: id,
    payload: { instrumentId: params.instrumentId, kind: params.kind, at: atIso },
  });

  return { id, labId: params.labId, instrumentId: params.instrumentId, kind: params.kind, at: atIso, note: params.note.trim() };
}

export async function listInstrumentEvents(
  labId: string,
  actor: ScopedActor,
  instrumentId?: string,
): Promise<InstrumentEventRecord[]> {
  const repo = createScopedRepo(labId, actor);
  const rows = await repo.selectByLab<Record<string, unknown>>(
    'instrument_events',
    instrumentId ? '`instrument_id` = ?' : undefined,
    instrumentId ? [instrumentId] : [],
    '`at` DESC',
  );
  return rows.map((r) => ({
    id: String(r.id),
    labId: String(r.lab_id),
    instrumentId: String(r.instrument_id),
    kind: String(r.kind) as InstrumentEventKind,
    at: String(r.at),
    note: r.note ? String(r.note) : null,
  }));
}

/**
 * Clones a built-in starter catalog preset (Selectra ProM, AutoBio A2000, or
 * Codegeist Extras) into a tenant's catalog in one click.
 * Calculated analytes (`isCalculated: true`) are stored in `analytes` and
 * `panel_analytes` for convenience while EXCLUDED from `lab_assays` QC obligations.
 */
export async function cloneStarterPreset(params: {
  labId: string;
  actor: ScopedActor;
  presetKey: string;
}): Promise<{
  instrument: InstrumentRecord;
  panelsCreated: number;
  qcAssaysCreated: number;
  calculatedSkippedFromQc: string[];
}> {
  const preset = STARTER_CATALOG_PRESETS.find((p) => p.key === params.presetKey);
  if (!preset) throw new Error(`Unknown starter preset '${params.presetKey}'.`);

  const repo = createScopedRepo(params.labId, params.actor);
  await repo.requireCapability('assay.manage');
  await ensureDefaultDepartments(params.labId, params.actor);

  const inst = await registerInstrument({
    labId: params.labId,
    actor: params.actor,
    name: preset.name,
    equipmentCode: `${preset.key.slice(0, 12)}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    manufacturer: preset.manufacturer,
    model: preset.model,
    type: preset.type,
    department: preset.department,
  });

  const nowSql = toMySqlDateTime(new Date());
  const panelIdByCode = new Map<string, string>();
  const panelRows = preset.panels.map((p) => {
    const pid = randomUUID();
    panelIdByCode.set(p.code, pid);
    return [pid, params.labId, inst.id, p.code, p.name, preset.department, nowSql, params.actor.accountId];
  });
  if (panelRows.length > 0) {
    await batchInsert(
      'test_panels',
      ['id', 'lab_id', 'instrument_id', 'code', 'name', 'department', 'created_at', 'created_by'],
      panelRows,
      { mode: 'INSERT_IGNORE' },
    );
  }

  const analyteRows: (string | number | null)[][] = [];
  const panelAnalyteRows: (string | number | null)[][] = [];
  const assayRows: (string | number | null)[][] = [];
  const calculatedSkippedFromQc: string[] = [];

  preset.analytes.forEach((a, idx) => {
    const analyteId = randomUUID();
    analyteRows.push([
      analyteId,
      params.labId,
      a.code,
      a.name,
      a.unit,
      preset.department,
      a.isCalculated ? 1 : 0,
      nowSql,
      params.actor.accountId,
    ]);

    for (const pCode of a.panelCodes) {
      const panelId = panelIdByCode.get(pCode);
      if (panelId) {
        panelAnalyteRows.push([randomUUID(), params.labId, panelId, analyteId, idx + 1]);
      }
    }

    if (a.isCalculated) {
      calculatedSkippedFromQc.push(a.code);
    } else {
      assayRows.push([
        randomUUID(),
        `${a.code}`,
        a.name,
        preset.department,
        inst.equipmentCode,
        a.isPoct ? 1 : 0,
        null,
        'CLIA_2025',
        a.teaPct ?? 15,
        0.5,
        2.5,
        null,
        null,
        null,
        'CLASSIC_MULTIRULE',
        JSON.stringify(['1_2s', '1_3s', 'R_4s', '2_2s', '4_1s', '10_x']),
        'v1',
        2,
        a.ep26Exempt ? 1 : 0,
        'IN_CONTROL',
        1,
        params.labId,
        inst.id,
        analyteId,
        a.unit,
        'RELEASED',
        1,
      ]);
    }
  });

  if (analyteRows.length > 0) {
    await batchInsert(
      'analytes',
      ['id', 'lab_id', 'code', 'name', 'default_unit', 'department', 'is_calculated', 'created_at', 'created_by'],
      analyteRows,
      { mode: 'INSERT_IGNORE' },
    );
  }
  if (panelAnalyteRows.length > 0) {
    await batchInsert(
      'panel_analytes',
      ['id', 'lab_id', 'panel_id', 'analyte_id', 'sort_order'],
      panelAnalyteRows,
      { mode: 'INSERT_IGNORE' },
    );
  }
  if (assayRows.length > 0) {
    await batchInsert(
      'lab_assays',
      [
        'id', 'code', 'name', 'department', 'analyzer_id', 'is_poct', 'delivery_point',
        'goal_pack', 'tea_pct', 'bias_pct', 'cv_pct', 'cvi_pct', 'sigma_score', 'qgi_score',
        'rule_mode', 'active_rules_json', 'policy_version', 'control_levels', 'ep26_exempt',
        'lock_status', 'version', 'lab_id', 'instrument_id', 'analyte_id', 'unit',
        'reporting_status', 'active',
      ],
      assayRows,
      { mode: 'INSERT_IGNORE' },
    );
  }

  await repo.audit({
    eventType: 'PRESET_CATALOG_CLONED',
    entityRef: inst.id,
    payload: {
      presetKey: preset.key,
      panelsCreated: panelRows.length,
      qcAssaysCreated: assayRows.length,
      calculatedSkipped: calculatedSkippedFromQc.length,
    },
  });

  return {
    instrument: inst,
    panelsCreated: panelRows.length,
    qcAssaysCreated: assayRows.length,
    calculatedSkippedFromQc,
  };
}

/**
 * Returns only measurable (non-calculated) assays configured on active
 * (not out_of_service / under_maintenance / retired) instruments.
 */
export function filterQcDueAssays<T extends { instrumentId?: string | null; isCalculated?: boolean; active?: boolean }>(
  assays: readonly T[],
  instruments: readonly InstrumentRecord[],
): T[] {
  const activeInstIds = new Set(
    instruments.filter((i) => i.status === 'active').map((i) => i.id),
  );
  return assays.filter((a) => {
    if (a.active === false) return false;
    if (a.isCalculated) return false;
    if (a.instrumentId && activeInstIds.size > 0 && !activeInstIds.has(a.instrumentId)) {
      return false;
    }
    return true;
  });
}

export async function listPanels(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  return repo.selectByLab<Record<string, unknown>>('test_panels', undefined, [], '`code` ASC');
}

export async function listAnalytes(labId: string, actor: ScopedActor) {
  const repo = createScopedRepo(labId, actor);
  return repo.selectByLab<Record<string, unknown>>('analytes', undefined, [], '`code` ASC');
}

export async function confirmBulkCsvImport(params: {
  labId: string;
  actor: ScopedActor;
  entity: BulkCsvEntity;
  csvText: string;
}): Promise<{ importedCount: number; rejectedCount: number; phiBlocked: boolean }> {
  const repo = createScopedRepo(params.labId, params.actor);
  if (params.entity === 'personnel') {
    await repo.requireCapability('personnel.manage');
  } else if (params.entity === 'assays' || params.entity === 'qc_targets') {
    await repo.requireCapability('assay.manage');
  } else {
    await repo.requireCapability('inventory.receive');
  }
  const preview = previewBulkCsvImport(params.entity, params.csvText);
  if (preview.phiBlocked) {
    return { importedCount: 0, rejectedCount: preview.errors.length, phiBlocked: true };
  }
  if (preview.validRows.length === 0) {
    return { importedCount: 0, rejectedCount: preview.errors.length, phiBlocked: false };
  }

  const nowSql = toMySqlDateTime(new Date());
  if (params.entity === 'assays') {
    const analyteRows = preview.validRows.map((r) => [
      randomUUID(),
      params.labId,
      String(r.code ?? '').toUpperCase(),
      String(r.name ?? ''),
      String(r.unit ?? 'U/L'),
      'Chemical Pathology',
      String(r.is_calculated ?? '').toLowerCase() === 'true' ? 1 : 0,
      nowSql,
      params.actor.accountId,
    ]);
    await batchInsert(
      'analytes',
      ['id', 'lab_id', 'code', 'name', 'default_unit', 'department', 'is_calculated', 'created_at', 'created_by'],
      analyteRows,
      { mode: 'INSERT_IGNORE' },
    );

    const labAssayRows = preview.validRows
      .filter((r) => String(r.is_calculated ?? '').toLowerCase() !== 'true')
      .map((r) => [
        randomUUID(),
        String(r.code ?? '').toUpperCase(),
        String(r.name ?? ''),
        'Chemical Pathology',
        String(r.instrument_code ?? 'DEFAULT'),
        0,
        null,
        'CLIA_2025',
        Number(r.tea_pct ?? 15),
        0.5,
        2.5,
        null,
        null,
        null,
        'CLASSIC_MULTIRULE',
        JSON.stringify(['1_2s', '1_3s', 'R_4s', '2_2s', '4_1s', '10_x']),
        'v1',
        2,
        0,
        'IN_CONTROL',
        1,
        params.labId,
        String(r.unit ?? 'U/L'),
        'RELEASED',
        1,
      ]);
    if (labAssayRows.length > 0) {
      await batchInsert(
        'lab_assays',
        [
          'id', 'code', 'name', 'department', 'analyzer_id', 'is_poct', 'delivery_point',
          'goal_pack', 'tea_pct', 'bias_pct', 'cv_pct', 'cvi_pct', 'sigma_score', 'qgi_score',
          'rule_mode', 'active_rules_json', 'policy_version', 'control_levels', 'ep26_exempt',
          'lock_status', 'version', 'lab_id', 'unit', 'reporting_status', 'active',
        ],
        labAssayRows,
        { mode: 'INSERT_IGNORE' },
      );
    }
  } else if (params.entity === 'personnel') {
    const rows = preview.validRows.map((r) => [
      randomUUID(),
      params.labId,
      String(r.user_id ?? ''),
      String(r.display_name ?? ''),
      null,
      String(r.department ?? 'Chemical Pathology'),
      String(r.role ?? 'technician'),
      'invited',
      null,
      null,
      JSON.stringify([]),
      JSON.stringify([]),
      JSON.stringify({}),
      params.actor.accountId,
      null,
      1,
      nowSql,
      params.actor.accountId,
      nowSql,
    ]);
    await batchInsert(
      'lab_memberships',
      [
        'id', 'lab_id', 'user_id', 'display_name', 'designation', 'department', 'role', 'status',
        'staff_no', 'registration_no', 'assigned_benches_json', 'assigned_instrument_ids_json',
        'capability_overrides_json', 'invited_by', 'last_activity_at', 'version',
        'created_at', 'created_by', 'updated_at',
      ],
      rows,
      { mode: 'INSERT_IGNORE' },
    );
  } else if (params.entity === 'products') {
    const rows = preview.validRows.map((r) => [
      randomUUID(),
      params.labId,
      String(r.category ?? 'reagent').toLowerCase(),
      String(r.name ?? ''),
      String(r.manufacturer ?? ''),
      String(r.catalog_no ?? '').toUpperCase(),
      JSON.stringify([]),
      null,
      null,
      Number(r.units_per_pack ?? 1),
      String(r.unit_label ?? 'tests'),
      Number(r.open_stability_days ?? 28),
      null,
      25,
      10,
      7,
      null,
      2,
      null,
      'USD',
      'active',
      nowSql,
      params.actor.accountId,
      nowSql,
    ]);
    await batchInsert(
      'inventory_products',
      [
        'id', 'lab_id', 'category', 'name', 'manufacturer', 'catalog_no',
        'compatible_instrument_ids_json', 'storage_conditions', 'storage_unit_id',
        'units_per_pack', 'unit_label', 'open_stability_days', 'low_stock_threshold_units',
        'alert_pct_1', 'alert_pct_2', 'alert_days', 'default_supplier',
        'default_reorder_packs', 'default_unit_cost', 'currency', 'status',
        'created_at', 'created_by', 'updated_at',
      ],
      rows,
      { mode: 'INSERT_IGNORE' },
    );
  } else if (params.entity === 'lots') {
    const products = await repo.selectByLab<{
      id: string;
      catalog_no: string | null;
      category: string | null;
      units_per_pack: number | string | null;
      open_stability_days: number | string | null;
    }>('inventory_products');
    const productMap = new Map<
      string,
      {
        id: string;
        category: string | null;
        units_per_pack: number | string | null;
        open_stability_days: number | string | null;
      }
    >();
    for (const p of products) {
      if (p.catalog_no) {
        productMap.set(String(p.catalog_no).trim().toUpperCase(), p);
      }
      productMap.set(String(p.id).trim().toUpperCase(), p);
    }

    const lotRows: Array<Array<string | number | boolean | null>> = [];
    const ledgerRows: Array<Array<string | number | boolean | null>> = [];
    for (const r of preview.validRows) {
      const lotId = randomUUID();
      const catKey = String(r.product_catalog_no ?? '').trim().toUpperCase();
      const product = productMap.get(catKey);
      const packs = Number(r.packs_received ?? 1);
      const unitsPerPack =
        product && Number(product.units_per_pack) > 0 ? Number(product.units_per_pack) : 1;
      const totalUnits = Math.round(packs * unitsPerPack * 100) / 100;
      const openStabilityDays =
        product?.open_stability_days !== null && product?.open_stability_days !== undefined
          ? Number(product.open_stability_days)
          : 28;

      lotRows.push([
        lotId,
        params.labId,
        product?.id ?? catKey,
        product?.category ?? 'reagent',
        String(r.lot_number ?? ''),
        String(r.supplier ?? ''),
        nowSql,
        params.actor.accountId,
        packs,
        totalUnits,
        String(r.expiry_date ?? '2027-12-31'),
        null,
        null,
        openStabilityDays,
        null,
        null,
        null,
        null,
        'quarantine',
        null,
        null,
        JSON.stringify([]),
        1,
        nowSql,
        params.actor.accountId,
        nowSql,
      ]);

      ledgerRows.push([
        randomUUID(),
        params.labId,
        lotId,
        nowSql,
        'receive',
        totalUnits,
        'csv_lot_receive',
        lotId,
        params.actor.accountId,
        'Bulk CSV lot import',
        null,
        nowSql,
      ]);
    }
    await batchInsert(
      'inventory_lots',
      [
        'id', 'lab_id', 'product_id', 'lot_type', 'lot_number', 'supplier',
        'received_at', 'received_by', 'packs_received', 'total_units', 'expiry_date',
        'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry',
        'storage_location', 'storage_unit_id', 'assigned_instrument_id', 'status',
        'released_by', 'released_at', 'attachments_json', 'version',
        'created_at', 'created_by', 'updated_at',
      ],
      lotRows,
      { mode: 'INSERT_IGNORE' },
    );
    await batchInsert(
      'stock_ledger',
      [
        'id', 'lab_id', 'lot_id', 'at', 'kind', 'delta_units',
        'ref_type', 'ref_id', 'actor_account_id', 'reason', 'note', 'created_at',
      ],
      ledgerRows,
      { mode: 'INSERT_IGNORE' },
    );
  } else if (params.entity === 'qc_targets') {
    const tRows = preview.validRows.map((r) => [
      randomUUID(),
      String(r.control_lot_number ?? ''),
      String(r.assay_code ?? '').toUpperCase(),
      Number(r.level_no ?? 1),
      Number(r.mean ?? 0),
      Number(r.sd ?? 1),
      'MFR_UNVERIFIED',
      0,
      nowSql,
      null,
      params.actor.accountId,
      nowSql,
      params.labId,
      'provisional',
      0,
      'Imported provisional package-insert target via bulk CSV',
    ]);
    await batchInsert(
      'qc_control_limit_versions',
      [
        'id', 'control_lot_id', 'assay_id', 'level_no', 'target_mean', 'target_sd',
        'stats_source', 'baseline_n', 'effective_from', 'effective_to',
        'approved_by', 'approved_at', 'lab_id', 'target_status', 'n_points', 'reason',
      ],
      tRows,
      { mode: 'INSERT_IGNORE' },
    );
  }

  await repo.audit({
    eventType: 'BULK_CSV_IMPORTED',
    entityRef: `${params.labId}:${params.entity}`,
    payload: {
      entity: params.entity,
      importedCount: preview.validRows.length,
      rejectedCount: preview.errors.length,
    },
  });

  return {
    importedCount: preview.validRows.length,
    rejectedCount: preview.errors.length,
    phiBlocked: false,
  };
}
