import { kvs } from '@forge/kvs';
import { migrationRunner } from '@forge/sql';

export const SCHEMA_VERSION_KEY = 'schema:v025';
export const SCHEMA_VERSION = 'v025';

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

export const CREATE_LABS_TABLE = `CREATE TABLE IF NOT EXISTS labs (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  slug VARCHAR(80) NOT NULL UNIQUE,
  facility_code VARCHAR(48) DEFAULT NULL,
  accreditation_no VARCHAR(80) DEFAULT NULL,
  accreditation_standard VARCHAR(80) DEFAULT 'ISO 15189:2022',
  address VARCHAR(255) DEFAULT NULL,
  country VARCHAR(80) NOT NULL DEFAULT 'US',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  contact_email VARCHAR(160) DEFAULT NULL,
  contact_phone VARCHAR(48) DEFAULT NULL,
  lab_type VARCHAR(64) DEFAULT 'Clinical Diagnostic',
  logo_attachment_id VARCHAR(36) DEFAULT NULL,
  departments_json TEXT,
  settings_json TEXT,
  onboarding_state_json TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'onboarding',
  plan VARCHAR(32) NOT NULL DEFAULT 'standard',
  support_access_enabled TINYINT(1) NOT NULL DEFAULT 0,
  support_access_expires_at DATETIME DEFAULT NULL,
  registered_at DATETIME NOT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_labs_status (status)
)`;

export const CREATE_PLATFORM_ADMINS_TABLE = `CREATE TABLE IF NOT EXISTS platform_admins (
  id VARCHAR(36) PRIMARY KEY,
  account_id VARCHAR(128) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL
)`;

export const CREATE_LAB_MEMBERSHIPS_TABLE = `CREATE TABLE IF NOT EXISTS lab_memberships (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  designation VARCHAR(96) DEFAULT NULL,
  department VARCHAR(64) DEFAULT NULL,
  role VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  staff_no VARCHAR(48) DEFAULT NULL,
  registration_no VARCHAR(64) DEFAULT NULL,
  assigned_benches_json TEXT,
  assigned_instrument_ids_json TEXT,
  capability_overrides_json TEXT,
  invited_by VARCHAR(128) DEFAULT NULL,
  last_activity_at DATETIME DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_membership (lab_id, user_id),
  INDEX idx_membership_lab_role (lab_id, role, status)
)`;

export const CREATE_ROLE_DEFINITIONS_TABLE = `CREATE TABLE IF NOT EXISTS role_definitions (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  role_key VARCHAR(48) NOT NULL,
  label VARCHAR(96) NOT NULL,
  capabilities_json TEXT NOT NULL,
  is_custom TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_role_def (lab_id, role_key)
)`;

export const CREATE_ROLE_DELEGATIONS_TABLE = `CREATE TABLE IF NOT EXISTS role_delegations (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  from_user VARCHAR(128) NOT NULL,
  to_user VARCHAR(128) NOT NULL,
  scope_json TEXT NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  revoked_at DATETIME DEFAULT NULL,
  reason VARCHAR(255) DEFAULT NULL,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  INDEX idx_delegation_lab_user (lab_id, to_user, ends_at)
)`;

export const CREATE_USER_SIGNOFF_PINS_TABLE = `CREATE TABLE IF NOT EXISTS user_signoff_pins (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(128) NOT NULL,
  pin_hash VARCHAR(128) NOT NULL,
  pin_salt VARCHAR(64) NOT NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_user_pin (lab_id, account_id)
)`;

export const ALTER_LAB_ASSAYS_V016 = `ALTER TABLE lab_assays
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS instrument_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS analyte_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS method VARCHAR(96) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS analytical_principle VARCHAR(120) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS unit VARCHAR(32) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS decimals TINYINT DEFAULT 2,
  ADD COLUMN IF NOT EXISTS range_low DECIMAL(12,4) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS range_high DECIMAL(12,4) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calibration_interval_days INT DEFAULT 30,
  ADD COLUMN IF NOT EXISTS onboard_stability_days INT DEFAULT 28,
  ADD COLUMN IF NOT EXISTS max_retries_override INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS default_reagent_product_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS default_calibrator_product_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS reporting_status VARCHAR(24) NOT NULL DEFAULT 'RELEASED',
  ADD COLUMN IF NOT EXISTS active TINYINT(1) NOT NULL DEFAULT 1`;

export const ALTER_QC_CONTROL_LOTS_V016 = `ALTER TABLE qc_control_lots
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS opened_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS onboard_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS open_stability_days INT DEFAULT 30,
  ADD COLUMN IF NOT EXISTS open_expiry DATE DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'in_use'`;

export const ALTER_QC_CONTROL_LIMIT_VERSIONS_V016 = `ALTER TABLE qc_control_limit_versions
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS target_status VARCHAR(24) NOT NULL DEFAULT 'lab_established',
  ADD COLUMN IF NOT EXISTS source_range_basis VARCHAR(16) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS n_points INT DEFAULT 20,
  ADD COLUMN IF NOT EXISTS proposed_by VARCHAR(128) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS reason VARCHAR(255) DEFAULT NULL`;

export const ALTER_QC_RUNS_V016 = `ALTER TABLE qc_runs
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS qc_event_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS session_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS attempt_no INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS parent_run_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calibration_id VARCHAR(36) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(64) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS trigger_kind VARCHAR(32) NOT NULL DEFAULT 'scheduled',
  ADD COLUMN IF NOT EXISTS post_escalation_run TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS comment TEXT`;

export const ALTER_REAGENT_LOTS_V016 = `ALTER TABLE reagent_lots
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS opened_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS onboard_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS open_stability_days INT DEFAULT 28,
  ADD COLUMN IF NOT EXISTS open_expiry DATE DEFAULT NULL`;

export const ALTER_REAGENT_LTLV_STUDIES_V016 = `ALTER TABLE reagent_ltlv_studies
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_PT_EVENTS_V016 = `ALTER TABLE pt_events
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_ENV_SENSORS_LOGS_V016 = `ALTER TABLE env_sensors_logs
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_STAFF_COMPETENCIES_V016 = `ALTER TABLE staff_competencies
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_CAPA_RECORDS_V016 = `ALTER TABLE capa_records
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_CAPA_LOOKBACK_SPECIMENS_V016 = `ALTER TABLE capa_lookback_specimens
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'`;

export const ALTER_AUDIT_LEDGER_V016 = `ALTER TABLE audit_ledger
  ADD COLUMN IF NOT EXISTS lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab',
  ADD COLUMN IF NOT EXISTS lab_seq_no BIGINT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS lab_prev_hash CHAR(64) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS lab_entry_hash CHAR(64) DEFAULT NULL`;

export const CREATE_LAB_DEPARTMENTS_TABLE = `CREATE TABLE IF NOT EXISTS lab_departments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(96) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  UNIQUE KEY uq_lab_dept (lab_id, code)
)`;

export const CREATE_INSTRUMENTS_TABLE = `CREATE TABLE IF NOT EXISTS instruments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  equipment_code VARCHAR(48) NOT NULL,
  manufacturer VARCHAR(96) DEFAULT NULL,
  model VARCHAR(96) DEFAULT NULL,
  serial_no VARCHAR(96) DEFAULT NULL,
  type VARCHAR(32) NOT NULL DEFAULT 'chemistry',
  department VARCHAR(64) NOT NULL DEFAULT 'Chemical Pathology',
  location VARCHAR(96) DEFAULT NULL,
  install_date DATE DEFAULT NULL,
  commissioning_date DATE DEFAULT NULL,
  operating_days_json TEXT,
  responsible_account_id VARCHAR(128) DEFAULT NULL,
  maintenance_schedule VARCHAR(120) DEFAULT NULL,
  last_maintenance_at DATETIME DEFAULT NULL,
  next_maintenance_at DATETIME DEFAULT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  status_reason VARCHAR(255) DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_inst_code (lab_id, equipment_code),
  INDEX idx_inst_lab_status (lab_id, status)
)`;

export const CREATE_INSTRUMENT_SLOTS_TABLE = `CREATE TABLE IF NOT EXISTS instrument_slots (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) NOT NULL,
  label VARCHAR(64) NOT NULL,
  due_time VARCHAR(8) NOT NULL DEFAULT '07:30',
  grace_minutes INT NOT NULL DEFAULT 90,
  frequency VARCHAR(24) NOT NULL DEFAULT 'daily',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  INDEX idx_slot_lab_inst (lab_id, instrument_id)
)`;

export const CREATE_INSTRUMENT_STAFF_TABLE = `CREATE TABLE IF NOT EXISTS instrument_staff (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(128) NOT NULL,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  UNIQUE KEY uq_inst_staff (lab_id, instrument_id, account_id)
)`;

export const CREATE_INSTRUMENT_EVENTS_TABLE = `CREATE TABLE IF NOT EXISTS instrument_events (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) NOT NULL,
  kind VARCHAR(32) NOT NULL,
  at DATETIME NOT NULL,
  note TEXT,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  INDEX idx_inst_evt (lab_id, instrument_id, at)
)`;

export const CREATE_ANALYTES_TABLE = `CREATE TABLE IF NOT EXISTS analytes (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) DEFAULT NULL,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  default_unit VARCHAR(32) NOT NULL,
  department VARCHAR(64) NOT NULL DEFAULT 'Chemical Pathology',
  is_calculated TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  INDEX idx_analyte_lab_code (lab_id, code)
)`;

export const CREATE_TEST_PANELS_TABLE = `CREATE TABLE IF NOT EXISTS test_panels (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) DEFAULT NULL,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  department VARCHAR(64) NOT NULL DEFAULT 'Chemical Pathology',
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  UNIQUE KEY uq_lab_panel (lab_id, code)
)`;

export const CREATE_PANEL_ANALYTES_TABLE = `CREATE TABLE IF NOT EXISTS panel_analytes (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  panel_id VARCHAR(36) NOT NULL,
  analyte_id VARCHAR(36) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_panel_analyte (panel_id, analyte_id)
)`;

export const CREATE_ASSAY_CONTROL_ASSIGNMENTS_TABLE = `CREATE TABLE IF NOT EXISTS assay_control_assignments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  level_no TINYINT NOT NULL,
  control_lot_id VARCHAR(36) NOT NULL,
  active_from DATETIME NOT NULL,
  active_to DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  INDEX idx_aca_assay_lvl (lab_id, assay_id, level_no)
)`;

export const CREATE_INVENTORY_PRODUCTS_TABLE = `CREATE TABLE IF NOT EXISTS inventory_products (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  category VARCHAR(24) NOT NULL,
  name VARCHAR(120) NOT NULL,
  manufacturer VARCHAR(96) DEFAULT NULL,
  catalog_no VARCHAR(64) DEFAULT NULL,
  compatible_instrument_ids_json TEXT,
  storage_conditions VARCHAR(96) DEFAULT NULL,
  storage_unit_id VARCHAR(36) DEFAULT NULL,
  units_per_pack DECIMAL(12,2) NOT NULL DEFAULT 1,
  unit_label VARCHAR(24) NOT NULL DEFAULT 'tests',
  open_stability_days INT DEFAULT 28,
  low_stock_threshold_units DECIMAL(12,2) DEFAULT NULL,
  alert_pct_1 DECIMAL(5,2) NOT NULL DEFAULT 25,
  alert_pct_2 DECIMAL(5,2) NOT NULL DEFAULT 10,
  alert_days INT NOT NULL DEFAULT 7,
  default_supplier VARCHAR(96) DEFAULT NULL,
  default_reorder_packs INT DEFAULT 2,
  default_unit_cost DECIMAL(12,2) DEFAULT NULL,
  currency VARCHAR(8) DEFAULT 'USD',
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_product_cat (lab_id, catalog_no)
)`;

export const CREATE_PRODUCT_ASSAYS_TABLE = `CREATE TABLE IF NOT EXISTS product_assays (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  product_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  units_per_qc_level DECIMAL(10,3) NOT NULL DEFAULT 1,
  units_per_calibration DECIMAL(10,3) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_product_assay (product_id, assay_id)
)`;

export const CREATE_INVENTORY_LOTS_TABLE = `CREATE TABLE IF NOT EXISTS inventory_lots (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  product_id VARCHAR(36) NOT NULL,
  lot_type VARCHAR(24) NOT NULL,
  lot_number VARCHAR(64) NOT NULL,
  supplier VARCHAR(96) DEFAULT NULL,
  received_at DATETIME NOT NULL,
  received_by VARCHAR(128) NOT NULL,
  packs_received DECIMAL(10,2) NOT NULL DEFAULT 1,
  total_units DECIMAL(12,2) NOT NULL,
  expiry_date DATE NOT NULL,
  opened_at DATETIME DEFAULT NULL,
  onboard_at DATETIME DEFAULT NULL,
  open_stability_days INT DEFAULT 28,
  open_expiry DATE DEFAULT NULL,
  storage_location VARCHAR(96) DEFAULT NULL,
  storage_unit_id VARCHAR(36) DEFAULT NULL,
  assigned_instrument_id VARCHAR(36) DEFAULT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'quarantine',
  released_by VARCHAR(128) DEFAULT NULL,
  released_at DATETIME DEFAULT NULL,
  attachments_json TEXT,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_lab_prod_lot (lab_id, product_id, lot_number),
  INDEX idx_inv_lot_status (lab_id, status, expiry_date)
)`;

export const CREATE_STOCK_LEDGER_TABLE = `CREATE TABLE IF NOT EXISTS stock_ledger (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  lot_id VARCHAR(36) NOT NULL,
  at DATETIME NOT NULL,
  kind VARCHAR(24) NOT NULL,
  delta_units DECIMAL(12,3) NOT NULL,
  ref_type VARCHAR(32) NOT NULL,
  ref_id VARCHAR(64) NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  reason VARCHAR(255) DEFAULT NULL,
  note TEXT,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_stock_ledger_idem (lab_id, lot_id, ref_type, ref_id),
  INDEX idx_stock_ledger_lot (lab_id, lot_id, at)
)`;

export const CREATE_STOCK_ALERTS_TABLE = `CREATE TABLE IF NOT EXISTS stock_alerts (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  lot_id VARCHAR(36) NOT NULL,
  alert_type VARCHAR(40) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  threshold_key VARCHAR(64) NOT NULL,
  message VARCHAR(255) NOT NULL,
  acknowledged_by VARCHAR(128) DEFAULT NULL,
  acknowledged_at DATETIME DEFAULT NULL,
  escalation_count INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_stock_alert_key (lab_id, lot_id, threshold_key)
)`;

export const CREATE_QC_EVENTS_TABLE = `CREATE TABLE IF NOT EXISTS qc_events (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) DEFAULT NULL,
  slot_id VARCHAR(36) DEFAULT NULL,
  event_date DATE NOT NULL,
  trigger_kind VARCHAR(32) NOT NULL DEFAULT 'scheduled',
  due_at DATETIME NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'due',
  attempts_count INT NOT NULL DEFAULT 0,
  cleared_at DATETIME DEFAULT NULL,
  cleared_by VARCHAR(128) DEFAULT NULL,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_qc_evt_lab_date (lab_id, event_date, status),
  INDEX idx_qc_evt_assay (lab_id, assay_id, event_date)
)`;

export const CREATE_QC_VALUES_TABLE = `CREATE TABLE IF NOT EXISTS qc_values (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  run_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  level_no TINYINT NOT NULL,
  control_lot_id VARCHAR(36) NOT NULL,
  target_id VARCHAR(36) NOT NULL,
  measured_value DECIMAL(12,4) NOT NULL,
  z_score DECIMAL(8,4) NOT NULL,
  exclude_from_stats TINYINT(1) NOT NULL DEFAULT 0,
  exclude_reason VARCHAR(255) DEFAULT NULL,
  void_reason VARCHAR(255) DEFAULT NULL,
  voided_by VARCHAR(128) DEFAULT NULL,
  voided_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_qc_val_run (lab_id, run_id),
  INDEX idx_qc_val_assay_lot (lab_id, assay_id, control_lot_id, level_no)
)`;

export const CREATE_CALIBRATION_SCHEDULES_TABLE = `CREATE TABLE IF NOT EXISTS calibration_schedules (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) DEFAULT NULL,
  interval_days INT NOT NULL DEFAULT 30,
  last_valid_cal_at DATETIME DEFAULT NULL,
  next_due_at DATETIME DEFAULT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_cal_sched_lab_assay (lab_id, assay_id)
)`;

export const CREATE_CALIBRATIONS_TABLE = `CREATE TABLE IF NOT EXISTS calibrations (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  assay_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(36) DEFAULT NULL,
  calibrator_lot_id VARCHAR(36) DEFAULT NULL,
  reagent_lot_id VARCHAR(36) DEFAULT NULL,
  performed_at DATETIME NOT NULL,
  performed_by VARCHAR(128) NOT NULL,
  reason VARCHAR(64) NOT NULL DEFAULT 'scheduled',
  calibration_type VARCHAR(24) NOT NULL DEFAULT 'two_point',
  factor_or_slope DECIMAL(12,6) DEFAULT NULL,
  r_squared DECIMAL(8,6) DEFAULT NULL,
  values_json TEXT,
  acceptance_criteria VARCHAR(255) DEFAULT NULL,
  outcome VARCHAR(16) NOT NULL DEFAULT 'passed',
  status VARCHAR(24) NOT NULL DEFAULT 'valid',
  expires_at DATETIME DEFAULT NULL,
  reviewed_by VARCHAR(128) DEFAULT NULL,
  reviewed_at DATETIME DEFAULT NULL,
  remarks TEXT,
  attachments_json TEXT,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_cal_lab_assay (lab_id, assay_id, status),
  INDEX idx_cal_expires (lab_id, status, expires_at)
)`;

export const CREATE_TICKETS_TABLE = `CREATE TABLE IF NOT EXISTS tickets (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  number VARCHAR(32) NOT NULL,
  type VARCHAR(32) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'high',
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  title VARCHAR(255) NOT NULL,
  assay_id VARCHAR(36) DEFAULT NULL,
  instrument_id VARCHAR(36) DEFAULT NULL,
  qc_event_id VARCHAR(36) DEFAULT NULL,
  lot_id VARCHAR(36) DEFAULT NULL,
  linked_capa_key VARCHAR(32) DEFAULT NULL,
  jira_issue_key VARCHAR(32) DEFAULT NULL,
  raised_by VARCHAR(128) NOT NULL,
  assigned_to VARCHAR(128) DEFAULT NULL,
  escalation_level INT NOT NULL DEFAULT 0,
  ack_due_at DATETIME DEFAULT NULL,
  acknowledged_at DATETIME DEFAULT NULL,
  resolved_at DATETIME DEFAULT NULL,
  closed_at DATETIME DEFAULT NULL,
  checklist_json TEXT,
  suspected_root_cause VARCHAR(64) DEFAULT NULL,
  suspects_json TEXT,
  root_cause VARCHAR(64) DEFAULT NULL,
  root_cause_note TEXT,
  corrective_action TEXT,
  preventive_action TEXT,
  preventive_owner VARCHAR(128) DEFAULT NULL,
  target_completion_date DATE DEFAULT NULL,
  repeat_qc_run_id VARCHAR(36) DEFAULT NULL,
  repeat_qc_verified TINYINT(1) NOT NULL DEFAULT 0,
  effectiveness_verified TINYINT(1) NOT NULL DEFAULT 0,
  patient_impact_json TEXT,
  self_closure_warning TINYINT(1) NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_ticket_lab_number (lab_id, number),
  INDEX idx_ticket_lab_status (lab_id, status, severity),
  INDEX idx_ticket_ack_due (lab_id, status, ack_due_at)
)`;

export const CREATE_TICKET_COMMENTS_TABLE = `CREATE TABLE IF NOT EXISTS ticket_comments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  ticket_id VARCHAR(36) NOT NULL,
  author_account_id VARCHAR(128) NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_tcomment_ticket (lab_id, ticket_id, created_at)
)`;

export const CREATE_TICKET_EVENTS_TABLE = `CREATE TABLE IF NOT EXISTS ticket_events (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  ticket_id VARCHAR(36) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  detail_json TEXT,
  created_at DATETIME NOT NULL,
  INDEX idx_tevent_ticket (lab_id, ticket_id, created_at)
)`;

export const CREATE_ATTACHMENTS_TABLE = `CREATE TABLE IF NOT EXISTS attachments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  entity_type VARCHAR(32) NOT NULL,
  entity_id VARCHAR(36) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(96) DEFAULT NULL,
  external_ref VARCHAR(255) DEFAULT NULL,
  uploaded_by VARCHAR(128) NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_attach_entity (lab_id, entity_type, entity_id)
)`;

export const CREATE_WEEKLY_REVIEWS_TABLE = `CREATE TABLE IF NOT EXISTS weekly_reviews (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  week_start DATE NOT NULL,
  week_end DATE NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending_review',
  due_at DATETIME NOT NULL,
  instrument_ids_json TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  snapshot_hash VARCHAR(64) DEFAULT NULL,
  signed_by VARCHAR(128) DEFAULT NULL,
  signed_role VARCHAR(48) DEFAULT NULL,
  signed_at DATETIME DEFAULT NULL,
  second_signed_by VARCHAR(128) DEFAULT NULL,
  second_signed_at DATETIME DEFAULT NULL,
  meaning VARCHAR(255) DEFAULT NULL,
  pin_verified TINYINT(1) NOT NULL DEFAULT 0,
  comment TEXT,
  exceptions_json TEXT,
  returned_to VARCHAR(128) DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_weekly_review_lab_week (lab_id, week_start),
  INDEX idx_wrev_lab_status (lab_id, status, due_at)
)`;

export const CREATE_WEEKLY_REVIEW_SECTIONS_TABLE = `CREATE TABLE IF NOT EXISTS weekly_review_sections (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  review_id VARCHAR(36) NOT NULL,
  instrument_id VARCHAR(64) NOT NULL,
  opened_by VARCHAR(128) NOT NULL,
  opened_at DATETIME NOT NULL,
  UNIQUE KEY uq_wrev_section_open (review_id, instrument_id, opened_by)
)`;

export const CREATE_WEEKLY_REVIEW_AMENDMENTS_TABLE = `CREATE TABLE IF NOT EXISTS weekly_review_amendments (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  review_id VARCHAR(36) NOT NULL,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  approved_by VARCHAR(128) NOT NULL,
  approved_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_wrev_amend_review (lab_id, review_id, created_at)
)`;

export const CREATE_REQUISITIONS_TABLE = `CREATE TABLE IF NOT EXISTS requisitions (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  number VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft',
  ticket_id VARCHAR(36) DEFAULT NULL,
  requested_by VARCHAR(128) NOT NULL,
  validated_by VARCHAR(128) DEFAULT NULL,
  approved_by VARCHAR(128) DEFAULT NULL,
  needed_by DATE DEFAULT NULL,
  supplier VARCHAR(96) DEFAULT NULL,
  urgency VARCHAR(16) NOT NULL DEFAULT 'normal',
  justification TEXT,
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  total_estimated_cost DECIMAL(14,2) DEFAULT 0.00,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_req_lab_number (lab_id, number),
  INDEX idx_req_lab_status (lab_id, status)
)`;

export const CREATE_REQUISITION_LINES_TABLE = `CREATE TABLE IF NOT EXISTS requisition_lines (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  requisition_id VARCHAR(36) NOT NULL,
  product_id VARCHAR(36) NOT NULL,
  packs_requested DECIMAL(10,2) NOT NULL,
  packs_received DECIMAL(10,2) NOT NULL DEFAULT 0,
  units_per_pack DECIMAL(10,2) NOT NULL DEFAULT 1,
  estimated_unit_cost DECIMAL(12,2) DEFAULT NULL,
  INDEX idx_req_line_parent (lab_id, requisition_id)
)`;

export const CREATE_NOTIFICATIONS_TABLE = `CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  recipient_account_id VARCHAR(128) NOT NULL,
  type VARCHAR(48) NOT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'normal',
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  entity_type VARCHAR(32) DEFAULT NULL,
  entity_id VARCHAR(64) DEFAULT NULL,
  read_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_notif_recipient (lab_id, recipient_account_id, read_at, created_at)
)`;

export const CREATE_NOTIFICATION_PREFS_TABLE = `CREATE TABLE IF NOT EXISTS notification_prefs (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  muted TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_notif_pref (lab_id, account_id, event_type)
)`;

export const CREATE_SCHEDULED_JOB_RUNS_TABLE = `CREATE TABLE IF NOT EXISTS scheduled_job_runs (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  job_name VARCHAR(48) NOT NULL,
  window_key VARCHAR(64) NOT NULL,
  started_at DATETIME NOT NULL,
  finished_at DATETIME DEFAULT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'running',
  summary_json TEXT,
  UNIQUE KEY uq_job_window (job_name, lab_id, window_key),
  INDEX idx_job_lab_started (lab_id, started_at)
)`;

export const ALTER_LABS_V025 = `ALTER TABLE labs
  ADD COLUMN IF NOT EXISTS lab_code VARCHAR(24) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_demo TINYINT(1) NOT NULL DEFAULT 0`;

export const CREATE_USER_ACCOUNTS_TABLE = `CREATE TABLE IF NOT EXISTS user_accounts (
  id VARCHAR(36) PRIMARY KEY,
  email VARCHAR(160) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(128) NOT NULL,
  password_salt VARCHAR(64) NOT NULL,
  password_failed_attempts INT NOT NULL DEFAULT 0,
  password_locked_until DATETIME DEFAULT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_approval',
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_user_accounts_status (status)
)`;

export const CREATE_AUTH_SESSIONS_TABLE = `CREATE TABLE IF NOT EXISTS auth_sessions (
  id VARCHAR(36) PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  user_id VARCHAR(36) NOT NULL,
  lab_id VARCHAR(36) NOT NULL,
  forge_account_id VARCHAR(128) DEFAULT NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME DEFAULT NULL,
  last_seen_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_auth_sessions_user (user_id, revoked_at)
)`;

export const CREATE_LAB_INVITES_TABLE = `CREATE TABLE IF NOT EXISTS lab_invites (
  id VARCHAR(36) PRIMARY KEY,
  lab_id VARCHAR(36) NOT NULL,
  email VARCHAR(160) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  intended_role VARCHAR(32) NOT NULL,
  department VARCHAR(64) DEFAULT 'Chemical Pathology',
  token_hash CHAR(64) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  invited_by VARCHAR(128) NOT NULL,
  target_user_id VARCHAR(36) DEFAULT NULL,
  expires_at DATETIME NOT NULL,
  accepted_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_lab_invites_lab_status (lab_id, status)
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
  // M1: Multi-Tenancy, Onboarding & RBAC
  { name: 'v013a_labs', table: 'labs', ddl: CREATE_LABS_TABLE },
  { name: 'v013b_platform_admins', table: 'platform_admins', ddl: CREATE_PLATFORM_ADMINS_TABLE },
  { name: 'v013c_lab_memberships', table: 'lab_memberships', ddl: CREATE_LAB_MEMBERSHIPS_TABLE },
  { name: 'v013d_role_definitions', table: 'role_definitions', ddl: CREATE_ROLE_DEFINITIONS_TABLE },
  { name: 'v013e_role_delegations', table: 'role_delegations', ddl: CREATE_ROLE_DELEGATIONS_TABLE },
  { name: 'v013f_user_signoff_pins', table: 'user_signoff_pins', ddl: CREATE_USER_SIGNOFF_PINS_TABLE },
  // M1: Additive multi-tenant extensions on v001-v012
  { name: 'v016a_alter_lab_assays', table: 'lab_assays', ddl: ALTER_LAB_ASSAYS_V016 },
  { name: 'v016b_alter_qc_control_lots', table: 'qc_control_lots', ddl: ALTER_QC_CONTROL_LOTS_V016 },
  { name: 'v016c_alter_qc_control_limit_versions', table: 'qc_control_limit_versions', ddl: ALTER_QC_CONTROL_LIMIT_VERSIONS_V016 },
  { name: 'v016d_alter_qc_runs', table: 'qc_runs', ddl: ALTER_QC_RUNS_V016 },
  { name: 'v016e_alter_reagent_lots', table: 'reagent_lots', ddl: ALTER_REAGENT_LOTS_V016 },
  { name: 'v016f_alter_reagent_ltlv_studies', table: 'reagent_ltlv_studies', ddl: ALTER_REAGENT_LTLV_STUDIES_V016 },
  { name: 'v016g_alter_pt_events', table: 'pt_events', ddl: ALTER_PT_EVENTS_V016 },
  { name: 'v016h_alter_env_sensors_logs', table: 'env_sensors_logs', ddl: ALTER_ENV_SENSORS_LOGS_V016 },
  { name: 'v016i_alter_staff_competencies', table: 'staff_competencies', ddl: ALTER_STAFF_COMPETENCIES_V016 },
  { name: 'v016j_alter_capa_records', table: 'capa_records', ddl: ALTER_CAPA_RECORDS_V016 },
  { name: 'v016k_alter_capa_lookback_specimens', table: 'capa_lookback_specimens', ddl: ALTER_CAPA_LOOKBACK_SPECIMENS_V016 },
  { name: 'v016l_alter_audit_ledger', table: 'audit_ledger', ddl: ALTER_AUDIT_LEDGER_V016 },
  // M2: Departments, Equipment, Analytes & Panels
  { name: 'v014a_lab_departments', table: 'lab_departments', ddl: CREATE_LAB_DEPARTMENTS_TABLE },
  { name: 'v014b_instruments', table: 'instruments', ddl: CREATE_INSTRUMENTS_TABLE },
  { name: 'v014c_instrument_slots', table: 'instrument_slots', ddl: CREATE_INSTRUMENT_SLOTS_TABLE },
  { name: 'v014d_instrument_staff', table: 'instrument_staff', ddl: CREATE_INSTRUMENT_STAFF_TABLE },
  { name: 'v014e_instrument_events', table: 'instrument_events', ddl: CREATE_INSTRUMENT_EVENTS_TABLE },
  { name: 'v015a_analytes', table: 'analytes', ddl: CREATE_ANALYTES_TABLE },
  { name: 'v015b_test_panels', table: 'test_panels', ddl: CREATE_TEST_PANELS_TABLE },
  { name: 'v015c_panel_analytes', table: 'panel_analytes', ddl: CREATE_PANEL_ANALYTES_TABLE },
  { name: 'v015d_assay_control_assignments', table: 'assay_control_assignments', ddl: CREATE_ASSAY_CONTROL_ASSIGNMENTS_TABLE },
  // M3: Batch Inventory, Ledger & Alerts
  { name: 'v017a_inventory_products', table: 'inventory_products', ddl: CREATE_INVENTORY_PRODUCTS_TABLE },
  { name: 'v017b_product_assays', table: 'product_assays', ddl: CREATE_PRODUCT_ASSAYS_TABLE },
  { name: 'v017c_inventory_lots', table: 'inventory_lots', ddl: CREATE_INVENTORY_LOTS_TABLE },
  { name: 'v018a_stock_ledger', table: 'stock_ledger', ddl: CREATE_STOCK_LEDGER_TABLE },
  { name: 'v018b_stock_alerts', table: 'stock_alerts', ddl: CREATE_STOCK_ALERTS_TABLE },
  // M4: QC Obligation Events & Normalized Values
  { name: 'v021a_qc_events', table: 'qc_events', ddl: CREATE_QC_EVENTS_TABLE },
  { name: 'v021b_qc_values', table: 'qc_values', ddl: CREATE_QC_VALUES_TABLE },
  // M5: Calibration Schedules & Records
  { name: 'v020a_calibration_schedules', table: 'calibration_schedules', ddl: CREATE_CALIBRATION_SCHEDULES_TABLE },
  { name: 'v020b_calibrations', table: 'calibrations', ddl: CREATE_CALIBRATIONS_TABLE },
  // M6: Unified Tickets, Comments, Events & Attachments
  { name: 'v022a_tickets', table: 'tickets', ddl: CREATE_TICKETS_TABLE },
  { name: 'v022b_ticket_comments', table: 'ticket_comments', ddl: CREATE_TICKET_COMMENTS_TABLE },
  { name: 'v022c_ticket_events', table: 'ticket_events', ddl: CREATE_TICKET_EVENTS_TABLE },
  { name: 'v022d_attachments', table: 'attachments', ddl: CREATE_ATTACHMENTS_TABLE },
  // M7: Weekly Director Reviews, Section-Open Tracking & Amendments
  { name: 'v023a_weekly_reviews', table: 'weekly_reviews', ddl: CREATE_WEEKLY_REVIEWS_TABLE },
  { name: 'v023b_weekly_review_sections', table: 'weekly_review_sections', ddl: CREATE_WEEKLY_REVIEW_SECTIONS_TABLE },
  { name: 'v023c_weekly_review_amendments', table: 'weekly_review_amendments', ddl: CREATE_WEEKLY_REVIEW_AMENDMENTS_TABLE },
  // M8: Requisitions, Notifications & Idempotent Scheduled Jobs
  { name: 'v019a_requisitions', table: 'requisitions', ddl: CREATE_REQUISITIONS_TABLE },
  { name: 'v019b_requisition_lines', table: 'requisition_lines', ddl: CREATE_REQUISITION_LINES_TABLE },
  { name: 'v024a_notifications', table: 'notifications', ddl: CREATE_NOTIFICATIONS_TABLE },
  { name: 'v024b_notification_prefs', table: 'notification_prefs', ddl: CREATE_NOTIFICATION_PREFS_TABLE },
  { name: 'v024c_scheduled_job_runs', table: 'scheduled_job_runs', ddl: CREATE_SCHEDULED_JOB_RUNS_TABLE },
  // v025: Lab Account Auth, Approval Workflow, Invite Links & Hidden Demo Isolation
  { name: 'v025a_alter_labs_auth', table: 'labs', ddl: ALTER_LABS_V025 },
  { name: 'v025b_user_accounts', table: 'user_accounts', ddl: CREATE_USER_ACCOUNTS_TABLE },
  { name: 'v025c_auth_sessions', table: 'auth_sessions', ddl: CREATE_AUTH_SESSIONS_TABLE },
  { name: 'v025d_lab_invites', table: 'lab_invites', ddl: CREATE_LAB_INVITES_TABLE },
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
