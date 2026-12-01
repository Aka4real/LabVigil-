import { kvs } from '@forge/kvs';
import { migrationRunner } from '@forge/sql';

export const SCHEMA_VERSION_KEY = 'schema:v012';
export const SCHEMA_VERSION = 'v012';

export interface SchemaMigrationDefinition {
  readonly name: string;
  readonly table: string;
  readonly ddl: string;
}

export const CREATE_LAB_ASSAYS_TABLE = `CREATE TABLE IF NOT EXISTS lab_assays (
  id VARCHAR(36) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  department VARCHAR(48) NOT NULL,
  analyzer_id VARCHAR(64) NOT NULL,
  is_poct TINYINT(1) NOT NULL DEFAULT 0,
  delivery_point VARCHAR(80) DEFAULT NULL,
  goal_pack VARCHAR(24) NOT NULL DEFAULT 'CLIA_2025',
  tea_pct DECIMAL(6,2) NOT NULL,
  bias_pct DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  cv_pct DECIMAL(6,2) NOT NULL,
  cvi_pct DECIMAL(6,2) DEFAULT NULL,
  sigma_score DECIMAL(6,2) DEFAULT NULL,
  qgi_score DECIMAL(6,2) DEFAULT NULL,
  rule_mode VARCHAR(24) NOT NULL DEFAULT 'CLASSIC_MULTIRULE',
  active_rules_json TEXT NOT NULL,
  policy_version VARCHAR(32) NOT NULL DEFAULT 'v1',
  control_levels TINYINT NOT NULL DEFAULT 2,
  ep26_exempt TINYINT(1) NOT NULL DEFAULT 0,
  lock_status VARCHAR(32) NOT NULL DEFAULT 'IN_CONTROL',
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_assays_dept (department, is_poct),
  INDEX idx_assays_lock (lock_status)
)`;

export const CREATE_QC_CONTROL_LOTS_TABLE = `CREATE TABLE IF NOT EXISTS qc_control_lots (
  id VARCHAR(36) PRIMARY KEY,
  assay_id VARCHAR(36) NOT NULL,
  material_name VARCHAR(120) NOT NULL,
  manufacturer VARCHAR(96) NOT NULL,
  level_no TINYINT NOT NULL,
  lot_number VARCHAR(64) NOT NULL,
  received_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  active_from DATETIME NOT NULL,
  active_to DATETIME DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  INDEX idx_ctrl_lot_assay (assay_id, level_no, is_active),
  INDEX idx_ctrl_lot_number (lot_number)
)`;

export const CREATE_QC_CONTROL_LIMIT_VERSIONS_TABLE = `CREATE TABLE IF NOT EXISTS qc_control_limit_versions (
  id VARCHAR(36) PRIMARY KEY,
  control_lot_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  level_no TINYINT NOT NULL,
  target_mean DECIMAL(10,4) NOT NULL,
  target_sd DECIMAL(10,4) NOT NULL,
  stats_source VARCHAR(24) NOT NULL DEFAULT 'LAB_20PT',
  baseline_n INT NOT NULL DEFAULT 20,
  effective_from DATETIME NOT NULL,
  effective_to DATETIME DEFAULT NULL,
  approved_by VARCHAR(128) DEFAULT NULL,
  approved_at DATETIME DEFAULT NULL,
  INDEX idx_limit_ver_lot (control_lot_id, effective_from),
  INDEX idx_limit_ver_assay (assay_id, level_no, effective_from)
)`;

export const CREATE_QC_RUNS_TABLE = `CREATE TABLE IF NOT EXISTS qc_runs (
  id VARCHAR(36) PRIMARY KEY,
  assay_id VARCHAR(36) NOT NULL,
  reagent_lot_id VARCHAR(36) NOT NULL,
  control_lot_l1_id VARCHAR(36) NOT NULL,
  control_lot_l2_id VARCHAR(36) NOT NULL,
  limit_version_l1_id VARCHAR(36) NOT NULL,
  limit_version_l2_id VARCHAR(36) NOT NULL,
  policy_version VARCHAR(32) NOT NULL,
  run_seq INT NOT NULL,
  run_timestamp DATETIME NOT NULL,
  operator_account_id VARCHAR(128) NOT NULL,
  l1_value DECIMAL(10,4) NOT NULL,
  l1_z DECIMAL(6,3) NOT NULL,
  l2_value DECIMAL(10,4) NOT NULL,
  l2_z DECIMAL(6,3) NOT NULL,
  l3_value DECIMAL(10,4) DEFAULT NULL,
  l3_z DECIMAL(6,3) DEFAULT NULL,
  verdict VARCHAR(24) NOT NULL,
  warnings_json TEXT,
  rejections_json TEXT,
  error_class VARCHAR(24) DEFAULT NULL,
  corrective_action_code VARCHAR(64) DEFAULT NULL,
  corrective_note TEXT,
  linked_capa_key VARCHAR(32) DEFAULT NULL,
  INDEX idx_qc_runs_assay_seq (assay_id, run_seq),
  INDEX idx_qc_runs_verdict (assay_id, verdict, run_timestamp)
)`;

export const CREATE_REAGENT_LOTS_TABLE = `CREATE TABLE IF NOT EXISTS reagent_lots (
  id VARCHAR(36) PRIMARY KEY,
  assay_id VARCHAR(36) NOT NULL,
  lot_number VARCHAR(64) NOT NULL,
  supplier VARCHAR(96) NOT NULL,
  sequence_order INT NOT NULL,
  storage_unit_id VARCHAR(36) NOT NULL,
  introduced_at DATETIME NOT NULL,
  retired_at DATETIME DEFAULT NULL,
  expiry_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL,
  pairwise_bias_pct DECIMAL(6,2) DEFAULT 0.00,
  cumulative_drift_pct DECIMAL(6,2) DEFAULT 0.00,
  INDEX idx_rlot_assay_seq (assay_id, sequence_order),
  INDEX idx_rlot_storage (storage_unit_id, status)
)`;

export const CREATE_REAGENT_LTLV_STUDIES_TABLE = `CREATE TABLE IF NOT EXISTS reagent_ltlv_studies (
  id VARCHAR(36) PRIMARY KEY,
  assay_id VARCHAR(36) NOT NULL,
  current_lot_id VARCHAR(36) NOT NULL,
  candidate_lot_id VARCHAR(36) NOT NULL,
  critical_diff_pct DECIMAL(6,2) NOT NULL,
  rejection_limit_pct DECIMAL(6,2) NOT NULL,
  sample_count INT NOT NULL,
  paired_samples_json TEXT NOT NULL,
  mean_bias_pct DECIMAL(6,2) NOT NULL,
  cumulative_drift_pct DECIMAL(6,2) NOT NULL,
  pairwise_pass TINYINT(1) NOT NULL,
  cumulative_pass TINYINT(1) NOT NULL,
  evaluated_at DATETIME NOT NULL,
  INDEX idx_ltlv_assay (assay_id, evaluated_at)
)`;

export const CREATE_PT_EVENTS_TABLE = `CREATE TABLE IF NOT EXISTS pt_events (
  id VARCHAR(36) PRIMARY KEY,
  assay_id VARCHAR(36) NOT NULL,
  provider_name VARCHAR(64) NOT NULL,
  event_code VARCHAR(32) NOT NULL,
  event_date DATE NOT NULL,
  score_pct DECIMAL(5,2) NOT NULL,
  pass_threshold_pct DECIMAL(5,2) NOT NULL,
  grading_status VARCHAR(24) NOT NULL,
  attestation_signed TINYINT(1) NOT NULL DEFAULT 0,
  unsuccessful_streak_flag TINYINT(1) NOT NULL DEFAULT 0,
  linked_capa_key VARCHAR(32) DEFAULT NULL,
  retention_until DATE NOT NULL,
  INDEX idx_pt_assay_date (assay_id, event_date)
)`;

export const CREATE_ENV_SENSORS_LOGS_TABLE = `CREATE TABLE IF NOT EXISTS env_sensors_logs (
  id VARCHAR(36) PRIMARY KEY,
  storage_unit_id VARCHAR(36) NOT NULL,
  unit_name VARCHAR(80) NOT NULL,
  unit_type VARCHAR(32) NOT NULL,
  min_limit_c DECIMAL(5,2) NOT NULL,
  max_limit_c DECIMAL(5,2) NOT NULL,
  recorded_min_c DECIMAL(5,2) NOT NULL,
  recorded_max_c DECIMAL(5,2) NOT NULL,
  recorded_curr_c DECIMAL(5,2) NOT NULL,
  excursion_flag TINYINT(1) NOT NULL DEFAULT 0,
  duration_minutes INT NOT NULL DEFAULT 0,
  logged_at DATETIME NOT NULL,
  linked_capa_key VARCHAR(32) DEFAULT NULL,
  INDEX idx_env_unit_date (storage_unit_id, logged_at),
  INDEX idx_env_excursion (excursion_flag, logged_at)
)`;

export const CREATE_STAFF_COMPETENCIES_TABLE = `CREATE TABLE IF NOT EXISTS staff_competencies (
  id VARCHAR(36) PRIMARY KEY,
  staff_code VARCHAR(32) NOT NULL,
  staff_display_name VARCHAR(96) NOT NULL,
  role_type VARCHAR(32) NOT NULL,
  assay_or_platform VARCHAR(80) NOT NULL,
  is_poct TINYINT(1) NOT NULL DEFAULT 0,
  first_testing_date DATE NOT NULL,
  initial_training_date DATE NOT NULL,
  cycle_type VARCHAR(24) NOT NULL,
  el1_direct_obs TINYINT(1) NOT NULL DEFAULT 0,
  el2_reporting TINYINT(1) NOT NULL DEFAULT 0,
  el3_records_review TINYINT(1) NOT NULL DEFAULT 0,
  el4_maint_obs TINYINT(1) NOT NULL DEFAULT 0,
  el5_blind_pt TINYINT(1) NOT NULL DEFAULT 0,
  el6_problem_solving TINYINT(1) NOT NULL DEFAULT 0,
  virtual_obs_used TINYINT(1) NOT NULL DEFAULT 0,
  assessor_qualified TINYINT(1) NOT NULL DEFAULT 1,
  due_date DATE NOT NULL,
  completed_date DATE DEFAULT NULL,
  auth_status VARCHAR(24) NOT NULL,
  INDEX idx_comp_status (auth_status, due_date),
  INDEX idx_comp_staff (staff_code, assay_or_platform)
)`;

export const CREATE_CAPA_RECORDS_TABLE = `CREATE TABLE IF NOT EXISTS capa_records (
  id VARCHAR(36) PRIMARY KEY,
  jira_issue_key VARCHAR(32) NOT NULL UNIQUE,
  jira_issue_id VARCHAR(32) NOT NULL,
  source_type VARCHAR(32) NOT NULL,
  assay_id VARCHAR(36) DEFAULT NULL,
  triggering_run_id VARCHAR(36) DEFAULT NULL,
  iso_clause VARCHAR(48) NOT NULL,
  clia_citation VARCHAR(48) NOT NULL,
  bracket_start_ts DATETIME DEFAULT NULL,
  bracket_end_ts DATETIME DEFAULT NULL,
  aggregate_specimen_count INT NOT NULL DEFAULT 0,
  suspected_factors_json TEXT,
  root_cause TEXT,
  corrective_action TEXT,
  repeat_qc_run_id VARCHAR(36) DEFAULT NULL,
  repeat_qc_verified TINYINT(1) NOT NULL DEFAULT 0,
  lookback_completed TINYINT(1) NOT NULL DEFAULT 0,
  reviewer_account_id VARCHAR(128) DEFAULT NULL,
  reviewer_signed_at DATETIME DEFAULT NULL,
  confluence_page_url VARCHAR(512) DEFAULT NULL,
  gate_ready TINYINT(1) NOT NULL DEFAULT 0,
  retention_until DATE NOT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  INDEX idx_capa_gate (gate_ready, source_type),
  INDEX idx_capa_assay (assay_id, created_at)
)`;

export const CREATE_CAPA_LOOKBACK_SPECIMENS_TABLE = `CREATE TABLE IF NOT EXISTS capa_lookback_specimens (
  id VARCHAR(36) PRIMARY KEY,
  capa_id VARCHAR(36) NOT NULL,
  accession_token VARCHAR(32) NOT NULL,
  original_value DECIMAL(10,4) NOT NULL,
  retest_value DECIMAL(10,4) DEFAULT NULL,
  pct_shift DECIMAL(6,2) DEFAULT NULL,
  rcv_threshold_pct DECIMAL(6,2) NOT NULL,
  exceeds_rcv TINYINT(1) NOT NULL DEFAULT 0,
  disposition VARCHAR(32) NOT NULL DEFAULT 'PENDING_RETEST',
  clinician_notified_at DATETIME DEFAULT NULL,
  INDEX idx_lookback_capa (capa_id, disposition)
)`;

export const CREATE_AUDIT_LEDGER_TABLE = `CREATE TABLE IF NOT EXISTS audit_ledger (
  event_id VARCHAR(36) PRIMARY KEY,
  seq_no BIGINT NOT NULL UNIQUE,
  event_ts DATETIME NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  entity_ref VARCHAR(64) NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  INDEX idx_audit_entity (entity_ref, seq_no)
)`;

export const SCHEMA_MIGRATIONS: readonly SchemaMigrationDefinition[] = [
  { name: 'v001_lab_assays', table: 'lab_assays', ddl: CREATE_LAB_ASSAYS_TABLE },
  { name: 'v002_qc_control_lots', table: 'qc_control_lots', ddl: CREATE_QC_CONTROL_LOTS_TABLE },
  {
    name: 'v003_qc_control_limit_versions',
    table: 'qc_control_limit_versions',
    ddl: CREATE_QC_CONTROL_LIMIT_VERSIONS_TABLE,
  },
  { name: 'v004_qc_runs', table: 'qc_runs', ddl: CREATE_QC_RUNS_TABLE },
  { name: 'v005_reagent_lots', table: 'reagent_lots', ddl: CREATE_REAGENT_LOTS_TABLE },
  { name: 'v006_reagent_ltlv_studies', table: 'reagent_ltlv_studies', ddl: CREATE_REAGENT_LTLV_STUDIES_TABLE },
  { name: 'v007_pt_events', table: 'pt_events', ddl: CREATE_PT_EVENTS_TABLE },
  { name: 'v008_env_sensors_logs', table: 'env_sensors_logs', ddl: CREATE_ENV_SENSORS_LOGS_TABLE },
  { name: 'v009_staff_competencies', table: 'staff_competencies', ddl: CREATE_STAFF_COMPETENCIES_TABLE },
  { name: 'v010_capa_records', table: 'capa_records', ddl: CREATE_CAPA_RECORDS_TABLE },
  {
    name: 'v011_capa_lookback_specimens',
    table: 'capa_lookback_specimens',
    ddl: CREATE_CAPA_LOOKBACK_SPECIMENS_TABLE,
  },
  { name: 'v012_audit_ledger', table: 'audit_ledger', ddl: CREATE_AUDIT_LEDGER_TABLE },
] as const;

export interface SchemaReadyMarker {
  version: string;
  appliedCount: number;
  completedAt: string;
}

export interface MigrationRunResult {
  version: string;
  appliedCount: number;
  skipped: boolean;
}

/**
 * Registers all 12 idempotent TiDB DDL migrations with the Forge SQL migrationRunner.
 */
export function buildMigrationRunner() {
  let runner = migrationRunner;
  for (const migration of SCHEMA_MIGRATIONS) {
    runner = runner.enqueue(migration.name, migration.ddl);
  }
  return runner;
}

/**
 * Checks whether the v012 schema marker is present in Forge KVS.
 */
export async function isSchemaReady(): Promise<boolean> {
  const marker = await kvs.get<SchemaReadyMarker | boolean>(SCHEMA_VERSION_KEY);
  return Boolean(marker);
}

/**
 * Executes all 12 idempotent Forge SQL DDL migrations via migrationRunner and
 * persists the `schema:v012` KVS marker so subsequent watchdog/UI checks short-circuit.
 */
export async function applySchemaMigrations(force = false): Promise<MigrationRunResult> {
  if (!force && (await isSchemaReady())) {
    return {
      version: SCHEMA_VERSION,
      appliedCount: SCHEMA_MIGRATIONS.length,
      skipped: true,
    };
  }

  const runner = buildMigrationRunner();
  await runner.run();

  const applied = await migrationRunner.list();
  for (const entry of applied) {
    console.log(`[LabVigil][Migration] ${entry.name} migrated at ${entry.migratedAt.toISOString()}`);
  }

  const marker: SchemaReadyMarker = {
    version: SCHEMA_VERSION,
    appliedCount: applied.length,
    completedAt: new Date().toISOString(),
  };
  await kvs.set(SCHEMA_VERSION_KEY, marker);

  return {
    version: SCHEMA_VERSION,
    appliedCount: applied.length,
    skipped: false,
  };
}

/**
 * On-demand idempotent guard invoked by UI resolvers if the app opens
 * immediately after install before the async consumer completes.
 */
export async function ensureSchemaReady(): Promise<boolean> {
  if (await isSchemaReady()) {
    return true;
  }
  await applySchemaMigrations(false);
  return true;
}
