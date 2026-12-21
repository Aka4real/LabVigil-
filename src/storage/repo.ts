import { sql, UpdateQueryResponse } from '@forge/sql';
import {
  AuditLedgerEntry,
  createAuditLedgerEntry,
  GENESIS_HASH,
} from '../engine/auditChain';
import { CapaSourceType } from '../engine/capaGate';
import { PtGradingStatus } from '../engine/clia2025Rulebook';
import {
  CompetencyCycleType,
  StaffAuthStatus,
  StaffRoleType,
  StorageUnitType,
} from '../engine/competency';
import { EvaluatedEp26Pair } from '../engine/ep26Drift';
import { assertNoPhi } from '../engine/phiGuard';
import { LookbackDisposition } from '../engine/rcvLookback';
import {
  AssayLockStatus,
  ControlLevelNo,
  ControlStatsSource,
  CorrectiveActionCode,
  ErrorClass,
  QcVerdict,
  QualityGoalPackId,
  RuleMode,
  WestgardRuleFinding,
  WestgardRuleKey,
} from '../engine/types';
import { SCHEMA_MIGRATIONS } from './migrations';

export type SqlPrimitive = string | number | boolean | null;

export const ALLOWED_TABLES = [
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
  'labs',
  'platform_admins',
  'lab_memberships',
  'role_definitions',
  'role_delegations',
  'user_signoff_pins',
  'lab_departments',
  'instruments',
  'instrument_slots',
  'instrument_staff',
  'instrument_events',
  'analytes',
  'test_panels',
  'panel_analytes',
  'assay_control_assignments',
  'inventory_products',
  'product_assays',
  'inventory_lots',
  'stock_ledger',
  'stock_alerts',
  'qc_events',
  'qc_values',
  'calibration_schedules',
  'calibrations',
  'tickets',
  'ticket_comments',
  'ticket_events',
  'attachments',
  'weekly_reviews',
  'weekly_review_sections',
  'weekly_review_amendments',
  'requisitions',
  'requisition_lines',
  'notifications',
  'notification_prefs',
  'scheduled_job_runs',
  'user_accounts',
  'auth_sessions',
  'lab_invites',
] as const;

export type LabVigilTableName = (typeof ALLOWED_TABLES)[number];

const ALLOWED_TABLE_SET = new Set<string>(ALLOWED_TABLES);
const SAFE_SQL_IDENTIFIER_RE = /^[a-z][a-z0-9_]*$/;

export class OptimisticLockConflictError extends Error {
  readonly code = 'OPTIMISTIC_LOCK_CONFLICT' as const;
  readonly statusCode = 409 as const;
  readonly table: LabVigilTableName;
  readonly recordId: string;
  readonly expectedVersion: number;

  constructor(table: LabVigilTableName, recordId: string, expectedVersion: number) {
    super(
      `Optimistic lock conflict updating ${table} id='${recordId}' at expected version=${expectedVersion}. Reload latest state and retry.`,
    );
    this.name = 'OptimisticLockConflictError';
    this.table = table;
    this.recordId = recordId;
    this.expectedVersion = expectedVersion;
  }
}

export class SingleStatementSqlError extends Error {
  readonly code = 'MULTI_STATEMENT_SQL_FORBIDDEN' as const;

  constructor(message: string) {
    super(message);
    this.name = 'SingleStatementSqlError';
  }
}

/**
 * Enforces Forge SQL TiDB single-statement invariant:
 * rejects multi-statement batches (`;`) and explicit transaction control statements.
 */
export function assertSingleStatementSql(query: string): void {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new SingleStatementSqlError('SQL query must be a non-empty single statement.');
  }
  // Strip single-quoted string literals so embedded semicolons inside string data never false-positive
  const withoutStrings = trimmed.replace(/'(?:''|[^'])*'/g, "''");
  const normalized = withoutStrings.endsWith(';')
    ? withoutStrings.slice(0, -1).trim()
    : withoutStrings;
  if (normalized.includes(';')) {
    throw new SingleStatementSqlError(
      'Multi-statement SQL is prohibited in Forge SQL (TiDB). Execute one statement per call.',
    );
  }
  if (/^\s*(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\b/i.test(normalized)) {
    throw new SingleStatementSqlError(
      'Multi-statement SQL transactions are not supported in Forge SQL. Use single-statement writes and optimistic locking.',
    );
  }
}

function assertValidTable(table: string): asserts table is LabVigilTableName {
  if (!ALLOWED_TABLE_SET.has(table)) {
    throw new Error(`Table '${table}' is not in LabVigil's 12-table Forge SQL allowlist.`);
  }
}

function assertValidColumn(column: string): void {
  if (!SAFE_SQL_IDENTIFIER_RE.test(column)) {
    throw new Error(`Invalid SQL column identifier '${column}'.`);
  }
}

/**
 * Formats an ISO timestamp into MySQL/TiDB `DATETIME` (`YYYY-MM-DD HH:MM:SS` UTC).
 */
export function toMySqlDateTime(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid timestamp '${String(iso)}'.`);
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Formats an ISO date/timestamp into MySQL/TiDB `DATE` (`YYYY-MM-DD` UTC).
 */
export function toMySqlDate(iso: string | Date): string {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) {
    return iso.trim();
  }
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date '${String(iso)}'.`);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Normalizes a timestamp to second-precision UTC ISO 8601 (`YYYY-MM-DDTHH:MM:SS.000Z`)
 * so TiDB `DATETIME` storage round-trips byte-identically for SHA-256 hash verification.
 */
export function normalizeSecondPrecisionIso(iso: string | Date): string {
  const date = iso instanceof Date ? new Date(iso.getTime()) : new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid timestamp '${String(iso)}'.`);
  }
  date.setUTCMilliseconds(0);
  return date.toISOString();
}

/**
 * Normalizes a TiDB `DATETIME`/`TIMESTAMP` column value back into canonical UTC ISO 8601.
 */
export function fromMySqlDateTime(value: unknown): string {
  if (value instanceof Date) {
    return normalizeSecondPrecisionIso(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)) {
      return normalizeSecondPrecisionIso(`${trimmed.replace(' ', 'T')}Z`);
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(trimmed)) {
      const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) ? trimmed : `${trimmed}Z`;
      return normalizeSecondPrecisionIso(withZone);
    }
    return normalizeSecondPrecisionIso(trimmed);
  }
  throw new RangeError(`Unexpected DATETIME value from Forge SQL: ${String(value)}`);
}

export function fromNullableMySqlDateTime(value: unknown): string | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return fromMySqlDateTime(value);
}

export function fromMySqlDate(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    return toMySqlDate(trimmed);
  }
  throw new RangeError(`Unexpected DATE value from Forge SQL: ${String(value)}`);
}

export function fromNullableMySqlDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return fromMySqlDate(value);
}

function toNum(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw new RangeError(`Expected numeric SQL value, received '${String(value)}'.`);
}

function toNullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return toNum(value);
}

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
  return false;
}

function toTinyInt(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

function parseJsonSafe<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  if (typeof value !== 'string') {
    return value as T;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Executes a single parameterized SELECT query via `@forge/sql`.
 */
export async function queryRows<TRow>(
  query: string,
  params: readonly SqlPrimitive[] = [],
): Promise<TRow[]> {
  assertSingleStatementSql(query);
  const statement = sql.prepare<TRow>(query);
  if (params.length > 0) {
    statement.bindParams(...params);
  }
  const result = await statement.execute();
  return Array.isArray(result.rows) ? result.rows : [];
}

/**
 * Executes a single parameterized INSERT / UPDATE / DELETE statement via `@forge/sql`
 * and returns TiDB's `UpdateQueryResponse` metadata (`affectedRows`, `insertId`, etc.).
 */
export async function executeDml(
  query: string,
  params: readonly SqlPrimitive[] = [],
): Promise<UpdateQueryResponse> {
  assertSingleStatementSql(query);
  const statement = sql.prepare<UpdateQueryResponse>(query);
  if (params.length > 0) {
    statement.bindParams(...params);
  }
  const result = await statement.execute();
  const rows = result.rows as UpdateQueryResponse | undefined;
  return {
    affectedRows: typeof rows?.affectedRows === 'number' ? rows.affectedRows : 0,
    fieldCount: typeof rows?.fieldCount === 'number' ? rows.fieldCount : 0,
    info: typeof rows?.info === 'string' ? rows.info : '',
    insertId: typeof rows?.insertId === 'number' ? rows.insertId : 0,
    serverStatus: typeof rows?.serverStatus === 'number' ? rows.serverStatus : 0,
    warningStatus: typeof rows?.warningStatus === 'number' ? rows.warningStatus : 0,
  };
}

export interface BatchInsertOptions {
  readonly mode?: 'INSERT' | 'INSERT_IGNORE';
  readonly chunkSize?: number;
}

export interface BatchInsertResult {
  readonly table: LabVigilTableName;
  readonly rowCount: number;
  readonly statementCount: number;
  readonly affectedRows: number;
}

/**
 * Executes parameterized multi-row batch `INSERT` statement(s) for high-speed
 * TiDB seeding and bulk ingestion without multi-statement transactions.
 */
export async function batchInsert(
  table: LabVigilTableName,
  columns: readonly string[],
  rows: readonly (readonly SqlPrimitive[])[],
  options: BatchInsertOptions = {},
): Promise<BatchInsertResult> {
  assertValidTable(table);
  if (columns.length === 0) {
    throw new RangeError('batchInsert requires at least one column.');
  }
  for (const col of columns) {
    assertValidColumn(col);
  }
  if (rows.length === 0) {
    return { table, rowCount: 0, statementCount: 0, affectedRows: 0 };
  }

  const chunkSize = Math.max(1, options.chunkSize ?? 100);
  const verb = options.mode === 'INSERT_IGNORE' ? 'INSERT IGNORE INTO' : 'INSERT INTO';
  const quotedCols = columns.map((c) => `\`${c}\``).join(', ');
  const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;

  let statementCount = 0;
  let affectedRows = 0;

  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const params: SqlPrimitive[] = [];
    const valueTuples: string[] = [];

    for (let i = 0; i < chunk.length; i += 1) {
      const row = chunk[i]!;
      if (row.length !== columns.length) {
        throw new RangeError(
          `Row ${offset + i} for table '${table}' has ${row.length} values, expected ${columns.length}.`,
        );
      }
      valueTuples.push(rowPlaceholder);
      for (const val of row) {
        params.push(val);
      }
    }

    const query = `${verb} \`${table}\` (${quotedCols}) VALUES ${valueTuples.join(', ')}`;
    const res = await executeDml(query, params);
    statementCount += 1;
    affectedRows += res.affectedRows;
  }

  return {
    table,
    rowCount: rows.length,
    statementCount,
    affectedRows,
  };
}

// ============================================================================
// Domain Record Interfaces (12 Tables)
// ============================================================================

export interface LabAssayRecord {
  id: string;
  code: string;
  name: string;
  department: string;
  analyzerId: string;
  isPoct: boolean;
  deliveryPoint: string | null;
  goalPack: QualityGoalPackId;
  teaPct: number;
  biasPct: number;
  cvPct: number;
  cviPct: number | null;
  sigmaScore: number | null;
  qgiScore: number | null;
  ruleMode: RuleMode;
  activeRules: WestgardRuleKey[];
  policyVersion: string;
  controlLevels: 2 | 3;
  ep26Exempt: boolean;
  lockStatus: AssayLockStatus;
  version: number;
  updatedAt: string;
}

export interface LabAssayUpdatePatch {
  goalPack?: QualityGoalPackId;
  teaPct?: number;
  biasPct?: number;
  cvPct?: number;
  cviPct?: number | null;
  sigmaScore?: number | null;
  qgiScore?: number | null;
  ruleMode?: RuleMode;
  activeRules?: readonly WestgardRuleKey[];
  policyVersion?: string;
  lockStatus?: AssayLockStatus;
}

export interface QcControlLotRecord {
  id: string;
  assayId: string;
  materialName: string;
  manufacturer: string;
  levelNo: ControlLevelNo;
  lotNumber: string;
  receivedDate: string;
  expiryDate: string;
  activeFrom: string;
  activeTo: string | null;
  isActive: boolean;
}

export interface QcControlLimitVersionRecord {
  id: string;
  controlLotId: string;
  assayId: string;
  levelNo: ControlLevelNo;
  targetMean: number;
  targetSd: number;
  statsSource: ControlStatsSource;
  baselineN: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface QcRunRecord {
  id: string;
  assayId: string;
  reagentLotId: string;
  controlLotL1Id: string;
  controlLotL2Id: string;
  limitVersionL1Id: string;
  limitVersionL2Id: string;
  policyVersion: string;
  runSeq: number;
  runTimestamp: string;
  operatorAccountId: string;
  l1Value: number;
  l1Z: number;
  l2Value: number;
  l2Z: number;
  l3Value: number | null;
  l3Z: number | null;
  verdict: QcVerdict;
  warnings: WestgardRuleFinding[];
  rejections: WestgardRuleFinding[];
  errorClass: ErrorClass;
  correctiveActionCode: CorrectiveActionCode | null;
  correctiveNote: string | null;
  linkedCapaKey: string | null;
}

export type ReagentLotStatus =
  | 'PENDING_VERIFICATION'
  | 'ACTIVE'
  | 'RETIRED'
  | 'QUARANTINED_DRIFT'
  | 'QUARANTINED_TEMP';

export interface ReagentLotRecord {
  id: string;
  assayId: string;
  lotNumber: string;
  supplier: string;
  sequenceOrder: number;
  storageUnitId: string;
  introducedAt: string;
  retiredAt: string | null;
  expiryDate: string;
  status: ReagentLotStatus;
  pairwiseBiasPct: number;
  cumulativeDriftPct: number;
}

export interface ReagentLtlvStudyRecord {
  id: string;
  assayId: string;
  currentLotId: string;
  candidateLotId: string;
  criticalDiffPct: number;
  rejectionLimitPct: number;
  sampleCount: number;
  pairedSamples: EvaluatedEp26Pair[];
  meanBiasPct: number;
  cumulativeDriftPct: number;
  pairwisePass: boolean;
  cumulativePass: boolean;
  evaluatedAt: string;
}

export interface PtEventRecord {
  id: string;
  assayId: string;
  providerName: string;
  eventCode: string;
  eventDate: string;
  scorePct: number;
  passThresholdPct: number;
  gradingStatus: PtGradingStatus;
  attestationSigned: boolean;
  unsuccessfulStreakFlag: boolean;
  linkedCapaKey: string | null;
  retentionUntil: string;
}

export interface EnvSensorLogRecord {
  id: string;
  storageUnitId: string;
  unitName: string;
  unitType: StorageUnitType;
  minLimitC: number;
  maxLimitC: number;
  recordedMinC: number;
  recordedMaxC: number;
  recordedCurrC: number;
  excursionFlag: boolean;
  durationMinutes: number;
  loggedAt: string;
  linkedCapaKey: string | null;
}

export interface StaffCompetencyRecord {
  id: string;
  staffCode: string;
  staffDisplayName: string;
  roleType: StaffRoleType;
  assayOrPlatform: string;
  isPoct: boolean;
  firstTestingDate: string;
  initialTrainingDate: string;
  cycleType: CompetencyCycleType;
  el1DirectObs: boolean;
  el2Reporting: boolean;
  el3RecordsReview: boolean;
  el4MaintObs: boolean;
  el5BlindPt: boolean;
  el6ProblemSolving: boolean;
  virtualObsUsed: boolean;
  assessorQualified: boolean;
  dueDate: string;
  completedDate: string | null;
  authStatus: StaffAuthStatus;
}

export interface CapaRecord {
  id: string;
  jiraIssueKey: string;
  jiraIssueId: string;
  sourceType: CapaSourceType;
  assayId: string | null;
  triggeringRunId: string | null;
  isoClause: string;
  cliaCitation: string;
  bracketStartTs: string | null;
  bracketEndTs: string | null;
  aggregateSpecimenCount: number;
  suspectedFactors: string[];
  rootCause: string | null;
  correctiveAction: string | null;
  repeatQcRunId: string | null;
  repeatQcVerified: boolean;
  lookbackCompleted: boolean;
  reviewerAccountId: string | null;
  reviewerSignedAt: string | null;
  confluencePageUrl: string | null;
  gateReady: boolean;
  retentionUntil: string;
  version: number;
  createdAt: string;
}

export interface CapaUpdatePatch {
  aggregateSpecimenCount?: number;
  suspectedFactors?: readonly string[];
  rootCause?: string | null;
  correctiveAction?: string | null;
  repeatQcRunId?: string | null;
  repeatQcVerified?: boolean;
  lookbackCompleted?: boolean;
  reviewerAccountId?: string | null;
  reviewerSignedAt?: string | null;
  confluencePageUrl?: string | null;
  gateReady?: boolean;
}

export interface CapaLookbackSpecimenRecord {
  id: string;
  capaId: string;
  accessionToken: string;
  originalValue: number;
  retestValue: number | null;
  pctShift: number | null;
  rcvThresholdPct: number;
  exceedsRcv: boolean;
  disposition: LookbackDisposition;
  clinicianNotifiedAt: string | null;
}

// ============================================================================
// Raw SQL Row Mappers
// ============================================================================

type RawRow = Record<string, unknown>;

function mapAssayRow(row: RawRow): LabAssayRecord {
  const levels = toNum(row.control_levels);
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    department: String(row.department),
    analyzerId: String(row.analyzer_id),
    isPoct: toBool(row.is_poct),
    deliveryPoint: row.delivery_point === null || row.delivery_point === undefined ? null : String(row.delivery_point),
    goalPack: String(row.goal_pack) as QualityGoalPackId,
    teaPct: toNum(row.tea_pct),
    biasPct: toNum(row.bias_pct),
    cvPct: toNum(row.cv_pct),
    cviPct: toNullableNum(row.cvi_pct),
    sigmaScore: toNullableNum(row.sigma_score),
    qgiScore: toNullableNum(row.qgi_score),
    ruleMode: String(row.rule_mode) as RuleMode,
    activeRules: parseJsonSafe<WestgardRuleKey[]>(row.active_rules_json, []),
    policyVersion: String(row.policy_version),
    controlLevels: levels === 3 ? 3 : 2,
    ep26Exempt: toBool(row.ep26_exempt),
    lockStatus: String(row.lock_status) as AssayLockStatus,
    version: toNum(row.version),
    updatedAt: fromMySqlDateTime(row.updated_at),
  };
}

function mapControlLotRow(row: RawRow): QcControlLotRecord {
  return {
    id: String(row.id),
    assayId: String(row.assay_id),
    materialName: String(row.material_name),
    manufacturer: String(row.manufacturer),
    levelNo: toNum(row.level_no) as ControlLevelNo,
    lotNumber: String(row.lot_number),
    receivedDate: fromMySqlDate(row.received_date),
    expiryDate: fromMySqlDate(row.expiry_date),
    activeFrom: fromMySqlDateTime(row.active_from),
    activeTo: fromNullableMySqlDateTime(row.active_to),
    isActive: toBool(row.is_active),
  };
}

function mapControlLimitVersionRow(row: RawRow): QcControlLimitVersionRecord {
  return {
    id: String(row.id),
    controlLotId: String(row.control_lot_id),
    assayId: String(row.assay_id),
    levelNo: toNum(row.level_no) as ControlLevelNo,
    targetMean: toNum(row.target_mean),
    targetSd: toNum(row.target_sd),
    statsSource: String(row.stats_source) as ControlStatsSource,
    baselineN: toNum(row.baseline_n),
    effectiveFrom: fromMySqlDateTime(row.effective_from),
    effectiveTo: fromNullableMySqlDateTime(row.effective_to),
    approvedBy: row.approved_by === null || row.approved_by === undefined ? null : String(row.approved_by),
    approvedAt: fromNullableMySqlDateTime(row.approved_at),
  };
}

function mapQcRunRow(row: RawRow): QcRunRecord {
  return {
    id: String(row.id),
    assayId: String(row.assay_id),
    reagentLotId: String(row.reagent_lot_id),
    controlLotL1Id: String(row.control_lot_l1_id),
    controlLotL2Id: String(row.control_lot_l2_id),
    limitVersionL1Id: String(row.limit_version_l1_id),
    limitVersionL2Id: String(row.limit_version_l2_id),
    policyVersion: String(row.policy_version),
    runSeq: toNum(row.run_seq),
    runTimestamp: fromMySqlDateTime(row.run_timestamp),
    operatorAccountId: String(row.operator_account_id),
    l1Value: toNum(row.l1_value),
    l1Z: toNum(row.l1_z),
    l2Value: toNum(row.l2_value),
    l2Z: toNum(row.l2_z),
    l3Value: toNullableNum(row.l3_value),
    l3Z: toNullableNum(row.l3_z),
    verdict: String(row.verdict) as QcVerdict,
    warnings: parseJsonSafe<WestgardRuleFinding[]>(row.warnings_json, []),
    rejections: parseJsonSafe<WestgardRuleFinding[]>(row.rejections_json, []),
    errorClass: row.error_class === null || row.error_class === undefined ? null : (String(row.error_class) as ErrorClass),
    correctiveActionCode:
      row.corrective_action_code === null || row.corrective_action_code === undefined
        ? null
        : (String(row.corrective_action_code) as CorrectiveActionCode),
    correctiveNote:
      row.corrective_note === null || row.corrective_note === undefined ? null : String(row.corrective_note),
    linkedCapaKey:
      row.linked_capa_key === null || row.linked_capa_key === undefined ? null : String(row.linked_capa_key),
  };
}

function mapReagentLotRow(row: RawRow): ReagentLotRecord {
  return {
    id: String(row.id),
    assayId: String(row.assay_id),
    lotNumber: String(row.lot_number),
    supplier: String(row.supplier),
    sequenceOrder: toNum(row.sequence_order),
    storageUnitId: String(row.storage_unit_id),
    introducedAt: fromMySqlDateTime(row.introduced_at),
    retiredAt: fromNullableMySqlDateTime(row.retired_at),
    expiryDate: fromMySqlDate(row.expiry_date),
    status: String(row.status) as ReagentLotStatus,
    pairwiseBiasPct: toNum(row.pairwise_bias_pct ?? 0),
    cumulativeDriftPct: toNum(row.cumulative_drift_pct ?? 0),
  };
}

function mapLtlvStudyRow(row: RawRow): ReagentLtlvStudyRecord {
  return {
    id: String(row.id),
    assayId: String(row.assay_id),
    currentLotId: String(row.current_lot_id),
    candidateLotId: String(row.candidate_lot_id),
    criticalDiffPct: toNum(row.critical_diff_pct),
    rejectionLimitPct: toNum(row.rejection_limit_pct),
    sampleCount: toNum(row.sample_count),
    pairedSamples: parseJsonSafe<EvaluatedEp26Pair[]>(row.paired_samples_json, []),
    meanBiasPct: toNum(row.mean_bias_pct),
    cumulativeDriftPct: toNum(row.cumulative_drift_pct),
    pairwisePass: toBool(row.pairwise_pass),
    cumulativePass: toBool(row.cumulative_pass),
    evaluatedAt: fromMySqlDateTime(row.evaluated_at),
  };
}

function mapPtEventRow(row: RawRow): PtEventRecord {
  return {
    id: String(row.id),
    assayId: String(row.assay_id),
    providerName: String(row.provider_name),
    eventCode: String(row.event_code),
    eventDate: fromMySqlDate(row.event_date),
    scorePct: toNum(row.score_pct),
    passThresholdPct: toNum(row.pass_threshold_pct),
    gradingStatus: String(row.grading_status) as PtGradingStatus,
    attestationSigned: toBool(row.attestation_signed),
    unsuccessfulStreakFlag: toBool(row.unsuccessful_streak_flag),
    linkedCapaKey:
      row.linked_capa_key === null || row.linked_capa_key === undefined ? null : String(row.linked_capa_key),
    retentionUntil: fromMySqlDate(row.retention_until),
  };
}

function mapEnvSensorLogRow(row: RawRow): EnvSensorLogRecord {
  return {
    id: String(row.id),
    storageUnitId: String(row.storage_unit_id),
    unitName: String(row.unit_name),
    unitType: String(row.unit_type) as StorageUnitType,
    minLimitC: toNum(row.min_limit_c),
    maxLimitC: toNum(row.max_limit_c),
    recordedMinC: toNum(row.recorded_min_c),
    recordedMaxC: toNum(row.recorded_max_c),
    recordedCurrC: toNum(row.recorded_curr_c),
    excursionFlag: toBool(row.excursion_flag),
    durationMinutes: toNum(row.duration_minutes),
    loggedAt: fromMySqlDateTime(row.logged_at),
    linkedCapaKey:
      row.linked_capa_key === null || row.linked_capa_key === undefined ? null : String(row.linked_capa_key),
  };
}

function mapStaffCompetencyRow(row: RawRow): StaffCompetencyRecord {
  return {
    id: String(row.id),
    staffCode: String(row.staff_code),
    staffDisplayName: String(row.staff_display_name),
    roleType: String(row.role_type) as StaffRoleType,
    assayOrPlatform: String(row.assay_or_platform),
    isPoct: toBool(row.is_poct),
    firstTestingDate: fromMySqlDate(row.first_testing_date),
    initialTrainingDate: fromMySqlDate(row.initial_training_date),
    cycleType: String(row.cycle_type) as CompetencyCycleType,
    el1DirectObs: toBool(row.el1_direct_obs),
    el2Reporting: toBool(row.el2_reporting),
    el3RecordsReview: toBool(row.el3_records_review),
    el4MaintObs: toBool(row.el4_maint_obs),
    el5BlindPt: toBool(row.el5_blind_pt),
    el6ProblemSolving: toBool(row.el6_problem_solving),
    virtualObsUsed: toBool(row.virtual_obs_used),
    assessorQualified: toBool(row.assessor_qualified),
    dueDate: fromMySqlDate(row.due_date),
    completedDate: fromNullableMySqlDate(row.completed_date),
    authStatus: String(row.auth_status) as StaffAuthStatus,
  };
}

function mapCapaRow(row: RawRow): CapaRecord {
  return {
    id: String(row.id),
    jiraIssueKey: String(row.jira_issue_key),
    jiraIssueId: String(row.jira_issue_id),
    sourceType: String(row.source_type) as CapaSourceType,
    assayId: row.assay_id === null || row.assay_id === undefined ? null : String(row.assay_id),
    triggeringRunId:
      row.triggering_run_id === null || row.triggering_run_id === undefined
        ? null
        : String(row.triggering_run_id),
    isoClause: String(row.iso_clause),
    cliaCitation: String(row.clia_citation),
    bracketStartTs: fromNullableMySqlDateTime(row.bracket_start_ts),
    bracketEndTs: fromNullableMySqlDateTime(row.bracket_end_ts),
    aggregateSpecimenCount: toNum(row.aggregate_specimen_count),
    suspectedFactors: parseJsonSafe<string[]>(row.suspected_factors_json, []),
    rootCause: row.root_cause === null || row.root_cause === undefined ? null : String(row.root_cause),
    correctiveAction:
      row.corrective_action === null || row.corrective_action === undefined
        ? null
        : String(row.corrective_action),
    repeatQcRunId:
      row.repeat_qc_run_id === null || row.repeat_qc_run_id === undefined ? null : String(row.repeat_qc_run_id),
    repeatQcVerified: toBool(row.repeat_qc_verified),
    lookbackCompleted: toBool(row.lookback_completed),
    reviewerAccountId:
      row.reviewer_account_id === null || row.reviewer_account_id === undefined
        ? null
        : String(row.reviewer_account_id),
    reviewerSignedAt: fromNullableMySqlDateTime(row.reviewer_signed_at),
    confluencePageUrl:
      row.confluence_page_url === null || row.confluence_page_url === undefined
        ? null
        : String(row.confluence_page_url),
    gateReady: toBool(row.gate_ready),
    retentionUntil: fromMySqlDate(row.retention_until),
    version: toNum(row.version),
    createdAt: fromMySqlDateTime(row.created_at),
  };
}

function mapLookbackSpecimenRow(row: RawRow): CapaLookbackSpecimenRecord {
  return {
    id: String(row.id),
    capaId: String(row.capa_id),
    accessionToken: String(row.accession_token),
    originalValue: toNum(row.original_value),
    retestValue: toNullableNum(row.retest_value),
    pctShift: toNullableNum(row.pct_shift),
    rcvThresholdPct: toNum(row.rcv_threshold_pct),
    exceedsRcv: toBool(row.exceeds_rcv),
    disposition: String(row.disposition) as LookbackDisposition,
    clinicianNotifiedAt: fromNullableMySqlDateTime(row.clinician_notified_at),
  };
}

function mapAuditLedgerRow(row: RawRow): AuditLedgerEntry {
  return {
    eventId: String(row.event_id),
    seqNo: toNum(row.seq_no),
    eventTs: fromMySqlDateTime(row.event_ts),
    actorAccountId: String(row.actor_account_id),
    eventType: String(row.event_type),
    entityRef: String(row.entity_ref),
    payloadJson: String(row.payload_json),
    prevHash: String(row.prev_hash),
    entryHash: String(row.entry_hash),
  };
}

// ============================================================================
// 1. lab_assays (with Optimistic Locking)
// ============================================================================

const LAB_ASSAYS_COLUMNS = [
  'id',
  'code',
  'name',
  'department',
  'analyzer_id',
  'is_poct',
  'delivery_point',
  'goal_pack',
  'tea_pct',
  'bias_pct',
  'cv_pct',
  'cvi_pct',
  'sigma_score',
  'qgi_score',
  'rule_mode',
  'active_rules_json',
  'policy_version',
  'control_levels',
  'ep26_exempt',
  'lock_status',
  'version',
  'updated_at',
] as const;

export async function listAssays(labId?: string): Promise<LabAssayRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `lab_assays` WHERE `lab_id` = ? ORDER BY is_poct ASC, department ASC, code ASC',
        [labId],
      )
    : await queryRows<RawRow>(
        'SELECT * FROM `lab_assays` ORDER BY is_poct ASC, department ASC, code ASC',
      );
  return rows.map(mapAssayRow);
}

export async function getAssayByCode(code: string): Promise<LabAssayRecord | null> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `lab_assays` WHERE code = ? LIMIT 1',
    [code.trim().toUpperCase()],
  );
  return rows[0] ? mapAssayRow(rows[0]) : null;
}

export async function getAssayById(id: string): Promise<LabAssayRecord | null> {
  const rows = await queryRows<RawRow>('SELECT * FROM `lab_assays` WHERE id = ? LIMIT 1', [id]);
  return rows[0] ? mapAssayRow(rows[0]) : null;
}

export async function insertAssaysBatch(
  assays: readonly LabAssayRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = assays.map((a): readonly SqlPrimitive[] => {
    assertNoPhi({ code: a.code, name: a.name, department: a.department }, 'lab_assays');
    return [
      a.id,
      a.code.trim().toUpperCase(),
      a.name,
      a.department,
      a.analyzerId,
      toTinyInt(a.isPoct),
      a.deliveryPoint,
      a.goalPack,
      a.teaPct,
      a.biasPct,
      a.cvPct,
      a.cviPct,
      a.sigmaScore,
      a.qgiScore,
      a.ruleMode,
      JSON.stringify(a.activeRules),
      a.policyVersion,
      a.controlLevels,
      toTinyInt(a.ep26Exempt),
      a.lockStatus,
      a.version,
      toMySqlDateTime(a.updatedAt),
    ];
  });
  return batchInsert('lab_assays', LAB_ASSAYS_COLUMNS, rows, options);
}

/**
 * Updates a `lab_assays` row enforcing optimistic locking (`WHERE id = ? AND version = ?`).
 * Throws `OptimisticLockConflictError` (status 409) when `affectedRows === 0`.
 */
export async function updateAssayWithOptimisticLock(
  id: string,
  expectedVersion: number,
  patch: LabAssayUpdatePatch,
): Promise<{ updated: true; newVersion: number }> {
  const setClauses: string[] = [];
  const params: SqlPrimitive[] = [];

  if (patch.goalPack !== undefined) {
    setClauses.push('`goal_pack` = ?');
    params.push(patch.goalPack);
  }
  if (patch.teaPct !== undefined) {
    setClauses.push('`tea_pct` = ?');
    params.push(patch.teaPct);
  }
  if (patch.biasPct !== undefined) {
    setClauses.push('`bias_pct` = ?');
    params.push(patch.biasPct);
  }
  if (patch.cvPct !== undefined) {
    setClauses.push('`cv_pct` = ?');
    params.push(patch.cvPct);
  }
  if (patch.cviPct !== undefined) {
    setClauses.push('`cvi_pct` = ?');
    params.push(patch.cviPct);
  }
  if (patch.sigmaScore !== undefined) {
    setClauses.push('`sigma_score` = ?');
    params.push(patch.sigmaScore);
  }
  if (patch.qgiScore !== undefined) {
    setClauses.push('`qgi_score` = ?');
    params.push(patch.qgiScore);
  }
  if (patch.ruleMode !== undefined) {
    setClauses.push('`rule_mode` = ?');
    params.push(patch.ruleMode);
  }
  if (patch.activeRules !== undefined) {
    setClauses.push('`active_rules_json` = ?');
    params.push(JSON.stringify(patch.activeRules));
  }
  if (patch.policyVersion !== undefined) {
    setClauses.push('`policy_version` = ?');
    params.push(patch.policyVersion);
  }
  if (patch.lockStatus !== undefined) {
    setClauses.push('`lock_status` = ?');
    params.push(patch.lockStatus);
  }

  if (setClauses.length === 0) {
    throw new RangeError('updateAssayWithOptimisticLock requires at least one field in patch.');
  }

  setClauses.push('`version` = `version` + 1');
  setClauses.push('`updated_at` = ?');
  params.push(toMySqlDateTime(new Date()));

  params.push(id, expectedVersion);

  const query = `UPDATE \`lab_assays\` SET ${setClauses.join(', ')} WHERE \`id\` = ? AND \`version\` = ?`;
  const result = await executeDml(query, params);
  if (result.affectedRows === 0) {
    throw new OptimisticLockConflictError('lab_assays', id, expectedVersion);
  }
  return { updated: true, newVersion: expectedVersion + 1 };
}

// ============================================================================
// 2. qc_control_lots & 3. qc_control_limit_versions
// ============================================================================

const QC_CONTROL_LOTS_COLUMNS = [
  'id',
  'assay_id',
  'material_name',
  'manufacturer',
  'level_no',
  'lot_number',
  'received_date',
  'expiry_date',
  'active_from',
  'active_to',
  'is_active',
] as const;

export async function listControlLotsByAssay(assayId: string): Promise<QcControlLotRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `qc_control_lots` WHERE assay_id = ? ORDER BY level_no ASC, active_from DESC',
    [assayId],
  );
  return rows.map(mapControlLotRow);
}

export async function insertControlLotsBatch(
  lots: readonly QcControlLotRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = lots.map((lot): readonly SqlPrimitive[] => [
    lot.id,
    lot.assayId,
    lot.materialName,
    lot.manufacturer,
    lot.levelNo,
    lot.lotNumber,
    toMySqlDate(lot.receivedDate),
    toMySqlDate(lot.expiryDate),
    toMySqlDateTime(lot.activeFrom),
    lot.activeTo ? toMySqlDateTime(lot.activeTo) : null,
    toTinyInt(lot.isActive),
  ]);
  return batchInsert('qc_control_lots', QC_CONTROL_LOTS_COLUMNS, rows, options);
}

const QC_CONTROL_LIMIT_VERSIONS_COLUMNS = [
  'id',
  'control_lot_id',
  'assay_id',
  'level_no',
  'target_mean',
  'target_sd',
  'stats_source',
  'baseline_n',
  'effective_from',
  'effective_to',
  'approved_by',
  'approved_at',
] as const;

export async function listControlLimitVersionsByAssay(
  assayId: string,
): Promise<QcControlLimitVersionRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `qc_control_limit_versions` WHERE assay_id = ? ORDER BY level_no ASC, effective_from DESC',
    [assayId],
  );
  return rows.map(mapControlLimitVersionRow);
}

export async function insertControlLimitVersionsBatch(
  versions: readonly QcControlLimitVersionRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = versions.map((v): readonly SqlPrimitive[] => [
    v.id,
    v.controlLotId,
    v.assayId,
    v.levelNo,
    v.targetMean,
    v.targetSd,
    v.statsSource,
    v.baselineN,
    toMySqlDateTime(v.effectiveFrom),
    v.effectiveTo ? toMySqlDateTime(v.effectiveTo) : null,
    v.approvedBy,
    v.approvedAt ? toMySqlDateTime(v.approvedAt) : null,
  ]);
  return batchInsert('qc_control_limit_versions', QC_CONTROL_LIMIT_VERSIONS_COLUMNS, rows, options);
}

export async function deactivateControlLot(
  controlLotId: string,
  activeToIso: string,
): Promise<UpdateQueryResponse> {
  return executeDml(
    'UPDATE `qc_control_lots` SET `is_active` = 0, `active_to` = ? WHERE `id` = ?',
    [toMySqlDateTime(activeToIso), controlLotId],
  );
}

export async function closeControlLimitVersionEffectiveTo(
  limitVersionId: string,
  effectiveToIso: string,
): Promise<UpdateQueryResponse> {
  return executeDml(
    'UPDATE `qc_control_limit_versions` SET `effective_to` = ? WHERE `id` = ?',
    [toMySqlDateTime(effectiveToIso), limitVersionId],
  );
}

// ============================================================================
// 4. qc_runs
// ============================================================================

const QC_RUNS_COLUMNS = [
  'id',
  'assay_id',
  'reagent_lot_id',
  'control_lot_l1_id',
  'control_lot_l2_id',
  'limit_version_l1_id',
  'limit_version_l2_id',
  'policy_version',
  'run_seq',
  'run_timestamp',
  'operator_account_id',
  'l1_value',
  'l1_z',
  'l2_value',
  'l2_z',
  'l3_value',
  'l3_z',
  'verdict',
  'warnings_json',
  'rejections_json',
  'error_class',
  'corrective_action_code',
  'corrective_note',
  'linked_capa_key',
] as const;

export async function listQcRunsByAssay(assayId: string, limit = 100): Promise<QcRunRecord[]> {
  const numericLimit = Number.isFinite(limit) ? Math.floor(limit) : 100;
  const safeLimit = Math.max(1, Math.min(500, numericLimit));
  const rows = await queryRows<RawRow>(
    `SELECT * FROM \`qc_runs\` WHERE assay_id = ? ORDER BY run_seq ASC LIMIT ${safeLimit}`,
    [assayId],
  );
  return rows.map(mapQcRunRow);
}

export async function getNextQcRunSeq(assayId: string): Promise<number> {
  const rows = await queryRows<RawRow>(
    'SELECT MAX(run_seq) AS max_seq FROM `qc_runs` WHERE assay_id = ?',
    [assayId],
  );
  const maxSeq = rows[0]?.max_seq;
  return maxSeq === null || maxSeq === undefined ? 1 : toNum(maxSeq) + 1;
}

export async function insertQcRunsBatch(
  runs: readonly QcRunRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = runs.map((run): readonly SqlPrimitive[] => {
    if (run.correctiveNote) {
      assertNoPhi(run.correctiveNote, `qc_runs[${run.runSeq}].correctiveNote`);
    }
    return [
      run.id,
      run.assayId,
      run.reagentLotId,
      run.controlLotL1Id,
      run.controlLotL2Id,
      run.limitVersionL1Id,
      run.limitVersionL2Id,
      run.policyVersion,
      run.runSeq,
      toMySqlDateTime(run.runTimestamp),
      run.operatorAccountId,
      run.l1Value,
      run.l1Z,
      run.l2Value,
      run.l2Z,
      run.l3Value,
      run.l3Z,
      run.verdict,
      JSON.stringify(run.warnings),
      JSON.stringify(run.rejections),
      run.errorClass,
      run.correctiveActionCode,
      run.correctiveNote,
      run.linkedCapaKey,
    ];
  });
  return batchInsert('qc_runs', QC_RUNS_COLUMNS, rows, options);
}

export async function insertQcRun(run: QcRunRecord): Promise<BatchInsertResult> {
  return insertQcRunsBatch([run]);
}

// ============================================================================
// 5. reagent_lots & 6. reagent_ltlv_studies
// ============================================================================

const REAGENT_LOTS_COLUMNS = [
  'id',
  'assay_id',
  'lot_number',
  'supplier',
  'sequence_order',
  'storage_unit_id',
  'introduced_at',
  'retired_at',
  'expiry_date',
  'status',
  'pairwise_bias_pct',
  'cumulative_drift_pct',
] as const;

export async function listReagentLotsByAssay(assayId: string): Promise<ReagentLotRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `reagent_lots` WHERE assay_id = ? ORDER BY sequence_order ASC',
    [assayId],
  );
  return rows.map(mapReagentLotRow);
}

export async function listAllReagentLots(labId?: string): Promise<ReagentLotRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `reagent_lots` WHERE `lab_id` = ? ORDER BY assay_id ASC, sequence_order ASC',
        [labId],
      )
    : await queryRows<RawRow>(
        'SELECT * FROM `reagent_lots` ORDER BY assay_id ASC, sequence_order ASC',
      );
  return rows.map(mapReagentLotRow);
}

export async function listReagentLotsByStorageUnit(
  storageUnitId: string,
): Promise<ReagentLotRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `reagent_lots` WHERE storage_unit_id = ? ORDER BY introduced_at DESC',
    [storageUnitId],
  );
  return rows.map(mapReagentLotRow);
}

export async function insertReagentLotsBatch(
  lots: readonly ReagentLotRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = lots.map((lot): readonly SqlPrimitive[] => [
    lot.id,
    lot.assayId,
    lot.lotNumber,
    lot.supplier,
    lot.sequenceOrder,
    lot.storageUnitId,
    toMySqlDateTime(lot.introducedAt),
    lot.retiredAt ? toMySqlDateTime(lot.retiredAt) : null,
    toMySqlDate(lot.expiryDate),
    lot.status,
    lot.pairwiseBiasPct,
    lot.cumulativeDriftPct,
  ]);
  return batchInsert('reagent_lots', REAGENT_LOTS_COLUMNS, rows, options);
}

export async function updateReagentLotStatus(
  lotId: string,
  status: ReagentLotStatus,
): Promise<UpdateQueryResponse> {
  return executeDml('UPDATE `reagent_lots` SET `status` = ? WHERE `id` = ?', [status, lotId]);
}

export async function quarantineReagentLotsByStorageUnit(
  storageUnitId: string,
): Promise<UpdateQueryResponse> {
  return executeDml(
    "UPDATE `reagent_lots` SET `status` = 'QUARANTINED_TEMP' WHERE `storage_unit_id` = ? AND `status` = 'ACTIVE'",
    [storageUnitId],
  );
}

const REAGENT_LTLV_STUDIES_COLUMNS = [
  'id',
  'assay_id',
  'current_lot_id',
  'candidate_lot_id',
  'critical_diff_pct',
  'rejection_limit_pct',
  'sample_count',
  'paired_samples_json',
  'mean_bias_pct',
  'cumulative_drift_pct',
  'pairwise_pass',
  'cumulative_pass',
  'evaluated_at',
] as const;

export async function listLtlvStudiesByAssay(assayId: string): Promise<ReagentLtlvStudyRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `reagent_ltlv_studies` WHERE assay_id = ? ORDER BY evaluated_at ASC',
    [assayId],
  );
  return rows.map(mapLtlvStudyRow);
}

export async function insertLtlvStudiesBatch(
  studies: readonly ReagentLtlvStudyRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = studies.map((s): readonly SqlPrimitive[] => [
    s.id,
    s.assayId,
    s.currentLotId,
    s.candidateLotId,
    s.criticalDiffPct,
    s.rejectionLimitPct,
    s.sampleCount,
    JSON.stringify(s.pairedSamples),
    s.meanBiasPct,
    s.cumulativeDriftPct,
    toTinyInt(s.pairwisePass),
    toTinyInt(s.cumulativePass),
    toMySqlDateTime(s.evaluatedAt),
  ]);
  return batchInsert('reagent_ltlv_studies', REAGENT_LTLV_STUDIES_COLUMNS, rows, options);
}

// ============================================================================
// 7. pt_events, 8. env_sensors_logs, 9. staff_competencies
// ============================================================================

const PT_EVENTS_COLUMNS = [
  'id',
  'assay_id',
  'provider_name',
  'event_code',
  'event_date',
  'score_pct',
  'pass_threshold_pct',
  'grading_status',
  'attestation_signed',
  'unsuccessful_streak_flag',
  'linked_capa_key',
  'retention_until',
] as const;

export async function listPtEvents(labId?: string): Promise<PtEventRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `pt_events` WHERE `lab_id` = ? ORDER BY event_date DESC, event_code ASC',
        [labId],
      )
    : await queryRows<RawRow>(
        'SELECT * FROM `pt_events` ORDER BY event_date DESC, event_code ASC',
      );
  return rows.map(mapPtEventRow);
}

export async function listPtEventsByAssay(assayId: string): Promise<PtEventRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `pt_events` WHERE assay_id = ? ORDER BY event_date ASC',
    [assayId],
  );
  return rows.map(mapPtEventRow);
}

export async function insertPtEventsBatch(
  events: readonly PtEventRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = events.map((e): readonly SqlPrimitive[] => [
    e.id,
    e.assayId,
    e.providerName,
    e.eventCode,
    toMySqlDate(e.eventDate),
    e.scorePct,
    e.passThresholdPct,
    e.gradingStatus,
    toTinyInt(e.attestationSigned),
    toTinyInt(e.unsuccessfulStreakFlag),
    e.linkedCapaKey,
    toMySqlDate(e.retentionUntil),
  ]);
  return batchInsert('pt_events', PT_EVENTS_COLUMNS, rows, options);
}

const ENV_SENSORS_LOGS_COLUMNS = [
  'id',
  'storage_unit_id',
  'unit_name',
  'unit_type',
  'min_limit_c',
  'max_limit_c',
  'recorded_min_c',
  'recorded_max_c',
  'recorded_curr_c',
  'excursion_flag',
  'duration_minutes',
  'logged_at',
  'linked_capa_key',
] as const;

export async function listEnvSensorLogs(labId?: string): Promise<EnvSensorLogRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `env_sensors_logs` WHERE `lab_id` = ? ORDER BY logged_at DESC',
        [labId],
      )
    : await queryRows<RawRow>(
        'SELECT * FROM `env_sensors_logs` ORDER BY logged_at DESC',
      );
  return rows.map(mapEnvSensorLogRow);
}

export async function insertEnvSensorLogsBatch(
  logs: readonly EnvSensorLogRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = logs.map((l): readonly SqlPrimitive[] => [
    l.id,
    l.storageUnitId,
    l.unitName,
    l.unitType,
    l.minLimitC,
    l.maxLimitC,
    l.recordedMinC,
    l.recordedMaxC,
    l.recordedCurrC,
    toTinyInt(l.excursionFlag),
    l.durationMinutes,
    toMySqlDateTime(l.loggedAt),
    l.linkedCapaKey,
  ]);
  return batchInsert('env_sensors_logs', ENV_SENSORS_LOGS_COLUMNS, rows, options);
}

const STAFF_COMPETENCIES_COLUMNS = [
  'id',
  'staff_code',
  'staff_display_name',
  'role_type',
  'assay_or_platform',
  'is_poct',
  'first_testing_date',
  'initial_training_date',
  'cycle_type',
  'el1_direct_obs',
  'el2_reporting',
  'el3_records_review',
  'el4_maint_obs',
  'el5_blind_pt',
  'el6_problem_solving',
  'virtual_obs_used',
  'assessor_qualified',
  'due_date',
  'completed_date',
  'auth_status',
] as const;

export async function listStaffCompetencies(labId?: string): Promise<StaffCompetencyRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `staff_competencies` WHERE `lab_id` = ? ORDER BY due_date ASC, staff_code ASC',
        [labId],
      )
    : await queryRows<RawRow>(
        'SELECT * FROM `staff_competencies` ORDER BY due_date ASC, staff_code ASC',
      );
  return rows.map(mapStaffCompetencyRow);
}

export async function insertStaffCompetenciesBatch(
  profiles: readonly StaffCompetencyRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = profiles.map((p): readonly SqlPrimitive[] => [
    p.id,
    p.staffCode,
    p.staffDisplayName,
    p.roleType,
    p.assayOrPlatform,
    toTinyInt(p.isPoct),
    toMySqlDate(p.firstTestingDate),
    toMySqlDate(p.initialTrainingDate),
    p.cycleType,
    toTinyInt(p.el1DirectObs),
    toTinyInt(p.el2Reporting),
    toTinyInt(p.el3RecordsReview),
    toTinyInt(p.el4MaintObs),
    toTinyInt(p.el5BlindPt),
    toTinyInt(p.el6ProblemSolving),
    toTinyInt(p.virtualObsUsed),
    toTinyInt(p.assessorQualified),
    toMySqlDate(p.dueDate),
    p.completedDate ? toMySqlDate(p.completedDate) : null,
    p.authStatus,
  ]);
  return batchInsert('staff_competencies', STAFF_COMPETENCIES_COLUMNS, rows, options);
}

export async function getStaffCompetencyByCode(
  staffCode: string,
): Promise<StaffCompetencyRecord | null> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `staff_competencies` WHERE staff_code = ? LIMIT 1',
    [staffCode.trim()],
  );
  return rows[0] ? mapStaffCompetencyRow(rows[0]) : null;
}

export async function updateStaffCompetencyById(
  id: string,
  p: StaffCompetencyRecord,
): Promise<UpdateQueryResponse> {
  return executeDml(
    'UPDATE `staff_competencies` SET `staff_display_name` = ?, `role_type` = ?, `assay_or_platform` = ?, `is_poct` = ?, `first_testing_date` = ?, `initial_training_date` = ?, `cycle_type` = ?, `el1_direct_obs` = ?, `el2_reporting` = ?, `el3_records_review` = ?, `el4_maint_obs` = ?, `el5_blind_pt` = ?, `el6_problem_solving` = ?, `virtual_obs_used` = ?, `assessor_qualified` = ?, `due_date` = ?, `completed_date` = ?, `auth_status` = ? WHERE `id` = ?',
    [
      p.staffDisplayName,
      p.roleType,
      p.assayOrPlatform,
      toTinyInt(p.isPoct),
      toMySqlDate(p.firstTestingDate),
      toMySqlDate(p.initialTrainingDate),
      p.cycleType,
      toTinyInt(p.el1DirectObs),
      toTinyInt(p.el2Reporting),
      toTinyInt(p.el3RecordsReview),
      toTinyInt(p.el4MaintObs),
      toTinyInt(p.el5BlindPt),
      toTinyInt(p.el6ProblemSolving),
      toTinyInt(p.virtualObsUsed),
      toTinyInt(p.assessorQualified),
      toMySqlDate(p.dueDate),
      p.completedDate ? toMySqlDate(p.completedDate) : null,
      p.authStatus,
      id,
    ],
  );
}

// ============================================================================
// 10. capa_records (with Optimistic Locking) & 11. capa_lookback_specimens
// ============================================================================

const CAPA_RECORDS_COLUMNS = [
  'id',
  'jira_issue_key',
  'jira_issue_id',
  'source_type',
  'assay_id',
  'triggering_run_id',
  'iso_clause',
  'clia_citation',
  'bracket_start_ts',
  'bracket_end_ts',
  'aggregate_specimen_count',
  'suspected_factors_json',
  'root_cause',
  'corrective_action',
  'repeat_qc_run_id',
  'repeat_qc_verified',
  'lookback_completed',
  'reviewer_account_id',
  'reviewer_signed_at',
  'confluence_page_url',
  'gate_ready',
  'retention_until',
  'version',
  'created_at',
] as const;

export async function listCapaRecords(labId?: string): Promise<CapaRecord[]> {
  const rows = labId
    ? await queryRows<RawRow>(
        'SELECT * FROM `capa_records` WHERE `lab_id` = ? ORDER BY created_at DESC',
        [labId],
      )
    : await queryRows<RawRow>('SELECT * FROM `capa_records` ORDER BY created_at DESC');
  return rows.map(mapCapaRow);
}

export async function getCapaByJiraKey(jiraIssueKey: string): Promise<CapaRecord | null> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `capa_records` WHERE jira_issue_key = ? LIMIT 1',
    [jiraIssueKey.trim()],
  );
  return rows[0] ? mapCapaRow(rows[0]) : null;
}

export async function getCapaById(id: string): Promise<CapaRecord | null> {
  const rows = await queryRows<RawRow>('SELECT * FROM `capa_records` WHERE id = ? LIMIT 1', [id]);
  return rows[0] ? mapCapaRow(rows[0]) : null;
}

export async function insertCapaRecordsBatch(
  capas: readonly CapaRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = capas.map((c): readonly SqlPrimitive[] => {
    assertNoPhi(
      {
        jiraIssueKey: c.jiraIssueKey,
        suspectedFactors: c.suspectedFactors,
        rootCause: c.rootCause ?? '',
        correctiveAction: c.correctiveAction ?? '',
      },
      `capa_records[${c.jiraIssueKey}]`,
    );
    return [
      c.id,
      c.jiraIssueKey,
      c.jiraIssueId,
      c.sourceType,
      c.assayId,
      c.triggeringRunId,
      c.isoClause,
      c.cliaCitation,
      c.bracketStartTs ? toMySqlDateTime(c.bracketStartTs) : null,
      c.bracketEndTs ? toMySqlDateTime(c.bracketEndTs) : null,
      c.aggregateSpecimenCount,
      JSON.stringify(c.suspectedFactors),
      c.rootCause,
      c.correctiveAction,
      c.repeatQcRunId,
      toTinyInt(c.repeatQcVerified),
      toTinyInt(c.lookbackCompleted),
      c.reviewerAccountId,
      c.reviewerSignedAt ? toMySqlDateTime(c.reviewerSignedAt) : null,
      c.confluencePageUrl,
      toTinyInt(c.gateReady),
      toMySqlDate(c.retentionUntil),
      c.version,
      toMySqlDateTime(c.createdAt),
    ];
  });
  return batchInsert('capa_records', CAPA_RECORDS_COLUMNS, rows, options);
}

export async function insertCapaRecord(capa: CapaRecord): Promise<BatchInsertResult> {
  return insertCapaRecordsBatch([capa]);
}

/**
 * Updates a `capa_records` row enforcing optimistic locking (`WHERE id = ? AND version = ?`)
 * and Zero-PHI Safe Harbor validation on free-text investigation fields.
 */
export async function updateCapaWithOptimisticLock(
  id: string,
  expectedVersion: number,
  patch: CapaUpdatePatch,
): Promise<{ updated: true; newVersion: number }> {
  assertNoPhi(
    {
      suspectedFactors: patch.suspectedFactors ?? [],
      rootCause: patch.rootCause ?? '',
      correctiveAction: patch.correctiveAction ?? '',
    },
    `capa_records.update[${id}]`,
  );

  const setClauses: string[] = [];
  const params: SqlPrimitive[] = [];

  if (patch.aggregateSpecimenCount !== undefined) {
    setClauses.push('`aggregate_specimen_count` = ?');
    params.push(patch.aggregateSpecimenCount);
  }
  if (patch.suspectedFactors !== undefined) {
    setClauses.push('`suspected_factors_json` = ?');
    params.push(JSON.stringify(patch.suspectedFactors));
  }
  if (patch.rootCause !== undefined) {
    setClauses.push('`root_cause` = ?');
    params.push(patch.rootCause);
  }
  if (patch.correctiveAction !== undefined) {
    setClauses.push('`corrective_action` = ?');
    params.push(patch.correctiveAction);
  }
  if (patch.repeatQcRunId !== undefined) {
    setClauses.push('`repeat_qc_run_id` = ?');
    params.push(patch.repeatQcRunId);
  }
  if (patch.repeatQcVerified !== undefined) {
    setClauses.push('`repeat_qc_verified` = ?');
    params.push(toTinyInt(patch.repeatQcVerified));
  }
  if (patch.lookbackCompleted !== undefined) {
    setClauses.push('`lookback_completed` = ?');
    params.push(toTinyInt(patch.lookbackCompleted));
  }
  if (patch.reviewerAccountId !== undefined) {
    setClauses.push('`reviewer_account_id` = ?');
    params.push(patch.reviewerAccountId);
  }
  if (patch.reviewerSignedAt !== undefined) {
    setClauses.push('`reviewer_signed_at` = ?');
    params.push(patch.reviewerSignedAt ? toMySqlDateTime(patch.reviewerSignedAt) : null);
  }
  if (patch.confluencePageUrl !== undefined) {
    setClauses.push('`confluence_page_url` = ?');
    params.push(patch.confluencePageUrl);
  }
  if (patch.gateReady !== undefined) {
    setClauses.push('`gate_ready` = ?');
    params.push(toTinyInt(patch.gateReady));
  }

  if (setClauses.length === 0) {
    throw new RangeError('updateCapaWithOptimisticLock requires at least one field in patch.');
  }

  setClauses.push('`version` = `version` + 1');
  params.push(id, expectedVersion);

  const query = `UPDATE \`capa_records\` SET ${setClauses.join(', ')} WHERE \`id\` = ? AND \`version\` = ?`;
  const result = await executeDml(query, params);
  if (result.affectedRows === 0) {
    throw new OptimisticLockConflictError('capa_records', id, expectedVersion);
  }
  return { updated: true, newVersion: expectedVersion + 1 };
}

const CAPA_LOOKBACK_SPECIMENS_COLUMNS = [
  'id',
  'capa_id',
  'accession_token',
  'original_value',
  'retest_value',
  'pct_shift',
  'rcv_threshold_pct',
  'exceeds_rcv',
  'disposition',
  'clinician_notified_at',
] as const;

export async function listLookbackSpecimensByCapaId(
  capaId: string,
): Promise<CapaLookbackSpecimenRecord[]> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `capa_lookback_specimens` WHERE capa_id = ? ORDER BY accession_token ASC',
    [capaId],
  );
  return rows.map(mapLookbackSpecimenRow);
}

export async function insertLookbackSpecimensBatch(
  specimens: readonly CapaLookbackSpecimenRecord[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = specimens.map((s): readonly SqlPrimitive[] => {
    assertNoPhi(s.accessionToken, 'capa_lookback_specimens.accessionToken');
    return [
      s.id,
      s.capaId,
      s.accessionToken.trim(),
      s.originalValue,
      s.retestValue,
      s.pctShift,
      s.rcvThresholdPct,
      toTinyInt(s.exceedsRcv),
      s.disposition,
      s.clinicianNotifiedAt ? toMySqlDateTime(s.clinicianNotifiedAt) : null,
    ];
  });
  return batchInsert('capa_lookback_specimens', CAPA_LOOKBACK_SPECIMENS_COLUMNS, rows, options);
}

export async function updateLookbackSpecimen(
  id: string,
  patch: Pick<
    CapaLookbackSpecimenRecord,
    'retestValue' | 'pctShift' | 'exceedsRcv' | 'disposition' | 'clinicianNotifiedAt'
  >,
): Promise<UpdateQueryResponse> {
  return executeDml(
    'UPDATE `capa_lookback_specimens` SET `retest_value` = ?, `pct_shift` = ?, `exceeds_rcv` = ?, `disposition` = ?, `clinician_notified_at` = ? WHERE `id` = ?',
    [
      patch.retestValue,
      patch.pctShift,
      toTinyInt(patch.exceedsRcv),
      patch.disposition,
      patch.clinicianNotifiedAt ? toMySqlDateTime(patch.clinicianNotifiedAt) : null,
      id,
    ],
  );
}

// ============================================================================
// 12. audit_ledger (Append-Only SHA-256 Chain)
// ============================================================================

const AUDIT_LEDGER_COLUMNS = [
  'event_id',
  'seq_no',
  'event_ts',
  'actor_account_id',
  'event_type',
  'entity_ref',
  'payload_json',
  'prev_hash',
  'entry_hash',
] as const;

export async function listAuditLedger(limit?: number): Promise<AuditLedgerEntry[]> {
  if (limit !== undefined) {
    const numericLimit = Number.isFinite(limit) ? Math.floor(limit) : 100;
    const safeLimit = Math.max(1, Math.min(1000, numericLimit));
    const rows = await queryRows<RawRow>(
      `SELECT * FROM \`audit_ledger\` ORDER BY seq_no DESC LIMIT ${safeLimit}`,
    );
    return rows.map(mapAuditLedgerRow).reverse();
  }
  const rows = await queryRows<RawRow>('SELECT * FROM `audit_ledger` ORDER BY seq_no ASC');
  return rows.map(mapAuditLedgerRow);
}

export async function getLatestAuditEntry(): Promise<AuditLedgerEntry | null> {
  const rows = await queryRows<RawRow>(
    'SELECT * FROM `audit_ledger` ORDER BY seq_no DESC LIMIT 1',
  );
  return rows[0] ? mapAuditLedgerRow(rows[0]) : null;
}

export async function insertAuditEntriesBatch(
  entries: readonly AuditLedgerEntry[],
  options?: BatchInsertOptions,
): Promise<BatchInsertResult> {
  const rows = entries.map((e): readonly SqlPrimitive[] => [
    e.eventId,
    e.seqNo,
    toMySqlDateTime(e.eventTs),
    e.actorAccountId,
    e.eventType,
    e.entityRef,
    e.payloadJson,
    e.prevHash,
    e.entryHash,
  ]);
  return batchInsert('audit_ledger', AUDIT_LEDGER_COLUMNS, rows, options);
}

/**
 * Appends a single SHA-256 hash-chained row to `audit_ledger` by linking to the
 * current tip's `seq_no` and `entry_hash` (or `GENESIS_HASH` when empty).
 */
export async function appendAuditEntry(params: {
  eventId: string;
  eventTs?: string | Date;
  actorAccountId: string;
  eventType: string;
  entityRef: string;
  payload: Record<string, unknown>;
}): Promise<AuditLedgerEntry> {
  const latest = await getLatestAuditEntry();
  const nextSeq = latest ? latest.seqNo + 1 : 1;
  const prevHash = latest ? latest.entryHash : GENESIS_HASH;
  const eventTs = normalizeSecondPrecisionIso(params.eventTs ?? new Date());

  const entry = createAuditLedgerEntry(
    {
      seqNo: nextSeq,
      eventId: params.eventId,
      eventTs,
      actorAccountId: params.actorAccountId,
      eventType: params.eventType,
      entityRef: params.entityRef,
      payload: params.payload,
    },
    prevHash,
  );

  await insertAuditEntriesBatch([entry]);
  return entry;
}

// ============================================================================
// Maintenance & Seeding Helpers
// ============================================================================

export async function countTableRows(table: LabVigilTableName): Promise<number> {
  assertValidTable(table);
  const rows = await queryRows<RawRow>(`SELECT COUNT(*) AS cnt FROM \`${table}\``);
  return rows[0]?.cnt !== undefined ? toNum(rows[0].cnt) : 0;
}

export async function getAllTableRowCounts(): Promise<Record<LabVigilTableName, number>> {
  const counts = {} as Record<LabVigilTableName, number>;
  for (const table of ALLOWED_TABLES) {
    counts[table] = await countTableRows(table);
  }
  return counts;
}

/**
 * Cleanly resets all 12 LabVigil tables using 12 single-statement `DELETE FROM`
 * queries (no multi-statement transactions, no foreign keys).
 */
export async function truncateAllTables(): Promise<Record<LabVigilTableName, number>> {
  const deleted = {} as Record<LabVigilTableName, number>;
  // Clear child/dependent logical tables once each in reverse order (deduplicating ALTER migrations)
  const seen = new Set<LabVigilTableName>();
  const uniqueTables: LabVigilTableName[] = [];
  for (const m of [...SCHEMA_MIGRATIONS].reverse()) {
    const tbl = m.table as LabVigilTableName;
    if (!seen.has(tbl) && ALLOWED_TABLE_SET.has(tbl)) {
      seen.add(tbl);
      uniqueTables.push(tbl);
    }
  }
  for (const table of uniqueTables) {
    assertValidTable(table);
    const res = await executeDml(`DELETE FROM \`${table}\``);
    deleted[table] = res.affectedRows;
  }
  return deleted;
}
