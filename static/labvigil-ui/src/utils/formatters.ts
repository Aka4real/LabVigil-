import type {
  CapaSourceType,
  CompetencyCycleType,
  CorrectiveActionCode,
  LookbackDisposition,
  QualityGoalPackId,
  RuleMode,
  StaffRoleType,
  StorageUnitType,
  WestgardRuleKey,
} from '../types';

export type SemanticTone = 'ok' | 'warn' | 'danger' | 'accent' | 'info' | 'neutral';

const ASSAY_UNITS: Record<string, string> = {
  HBA1C: '%',
  HGB: 'g/dL',
  GLU: 'mg/dL',
  K: 'mmol/L',
  NA: 'mmol/L',
  AST: 'U/L',
  INR: 'INR',
  'POCT-ICU-04': 'mg/dL',
};

const ASSAY_FRIENDLY_NAMES: Record<string, string> = {
  HBA1C: 'Hemoglobin A1c',
  HGB: 'Hemoglobin',
  GLU: 'Glucose (Serum)',
  K: 'Potassium',
  NA: 'Sodium',
  AST: 'Aspartate Aminotransferase',
  INR: 'Prothrombin Time / INR',
  'POCT-ICU-04': 'ICU Point-of-Care Glucose',
};

export function getAssayUnit(assayCode: string): string {
  return ASSAY_UNITS[assayCode.toUpperCase()] ?? 'units';
}

export function getAssayFriendlyName(assayCode: string, fallbackName?: string): string {
  if (fallbackName && fallbackName.trim() && fallbackName !== assayCode) {
    return fallbackName;
  }
  return ASSAY_FRIENDLY_NAMES[assayCode.toUpperCase()] ?? assayCode;
}

export function formatValueWithUnit(value: number, assayCode: string, decimals = 2): string {
  const unit = getAssayUnit(assayCode);
  if (unit === 'INR') {
    return `${value.toFixed(decimals)} INR`;
  }
  if (unit === '%') {
    return `${value.toFixed(decimals)}%`;
  }
  return `${value.toFixed(decimals)} ${unit}`;
}

export function formatSigned(value: number, decimals = 2, suffix = ''): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}${suffix}`;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatTimestamp(iso: string | null | undefined, includeYear = true): string {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/.exec(iso.trim());
  if (!match) return iso;
  const [, year, monthStr, dayStr, hour, minute] = match;
  const monthIdx = Number(monthStr) - 1;
  const monthLabel = MONTH_SHORT[monthIdx] ?? monthStr;
  const day = Number(dayStr);
  const datePart = includeYear ? `${monthLabel} ${day}, ${year}` : `${monthLabel} ${day}`;
  if (hour && minute) {
    return `${datePart} · ${hour}:${minute}`;
  }
  return datePart;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return iso;
  const [, year, monthStr, dayStr] = match;
  const monthIdx = Number(monthStr) - 1;
  const monthLabel = MONTH_SHORT[monthIdx] ?? monthStr;
  return `${monthLabel} ${Number(dayStr)}, ${year}`;
}

const STATUS_LABELS: Record<string, string> = {
  IN_CONTROL: 'In Control',
  OUT_OF_CONTROL: 'On Hold · Out of Control',
  LOT_DRIFT_HOLD: 'Lot Drift Hold',
  ACCEPT: 'Accepted',
  WARNING: 'Early Warning',
  REJECT: 'Rejected · Hold',
  BLOCKED_REPEAT: 'Repeat Blocked',
  ACTIVE: 'Active',
  RETIRED: 'Retired',
  PENDING_VERIFICATION: 'Pending Verification',
  QUARANTINED_DRIFT: 'Quarantined · Drift',
  QUARANTINED_TEMP: 'Quarantined · Cold-Chain',
  AUTHORIZED: 'Authorized',
  DUE_SOON: 'Due Soon',
  OVERDUE_HOLD: 'Overdue · Hold',
  SATISFACTORY: 'Satisfactory',
  UNSATISFACTORY: 'Unsatisfactory',
  UNGRADED: 'Ungraded',
  LATE: 'Late Submission',
  CHAIN_INTACT: 'Chain Verified',
  CHAIN_TAMPERED: 'Tamper Alert',
  EMPTY: 'Empty Ledger',
  WORLD_CLASS: 'World Class (≥6σ)',
  EXCELLENT: 'Excellent (≥5σ)',
  GOOD: 'Good (≥4σ)',
  MARGINAL: 'Marginal (3–4σ)',
  UNACCEPTABLE: 'Low Sigma (<3σ)',
  PASS: 'Verified',
  NO_IMPACT: 'Within RCV · Cleared',
  PENDING_RETEST: 'Pending Retest',
  CORRECTED_REPORT_REQUIRED: 'Corrected Report Needed',
  CORRECTED_REPORT_ISSUED: 'Corrected Report Issued',
  COMPARABLE: 'Comparable',
  EXCURSION: 'Excursion Alert',
  EXEMPT_COAGULATION: 'Coagulation Exempt',
  WESTGARD_REJECT: 'QC Rule Rejection',
  PT_FAIL: 'Proficiency Failure',
  LOT_DRIFT: 'Reagent Lot Drift',
  TEMP_EXCURSION: 'Cold-Chain Excursion',
  COMP_LAPSE: 'Competency Hold',
  TEAMWORK_GRAPH: 'Teamwork Graph',
  JIRA_REST_FALLBACK: 'Jira Project Owners',
  PUBLISHED: 'Published',
  LAB_20PT: 'In-House 20-pt Verified',
  MFR_UNVERIFIED: 'Package Insert (Unverified)',
  QUARANTINE_CUMULATIVE_DRIFT: 'Quarantine · Cumulative Drift',
  REJECT_PAIRWISE: 'Reject · Pairwise Bias',
  REJECT_BOTH: 'Reject · Pairwise & Cumulative',
};

export function getStatusTone(status: string): SemanticTone {
  const upper = status.toUpperCase();
  if (
    upper === 'IN_CONTROL' ||
    upper === 'ACCEPT' ||
    upper === 'ACTIVE' ||
    upper === 'AUTHORIZED' ||
    upper === 'SATISFACTORY' ||
    upper === 'CHAIN_INTACT' ||
    upper === 'WORLD_CLASS' ||
    upper === 'EXCELLENT' ||
    upper === 'GOOD' ||
    upper === 'PASS' ||
    upper === 'NO_IMPACT' ||
    upper === 'CORRECTED_REPORT_ISSUED' ||
    upper === 'COMPARABLE' ||
    upper === 'LAB_20PT'
  ) {
    return 'ok';
  }
  if (
    upper === 'WARNING' ||
    upper === 'DUE_SOON' ||
    upper === 'MARGINAL' ||
    upper === 'PENDING_VERIFICATION' ||
    upper === 'PENDING_RETEST' ||
    upper === 'EXEMPT_COAGULATION' ||
    upper === 'MFR_UNVERIFIED'
  ) {
    return 'warn';
  }
  if (
    upper === 'OUT_OF_CONTROL' ||
    upper === 'REJECT' ||
    upper === 'BLOCKED_REPEAT' ||
    upper === 'LOT_DRIFT_HOLD' ||
    upper === 'QUARANTINED_DRIFT' ||
    upper === 'QUARANTINED_TEMP' ||
    upper === 'QUARANTINE_CUMULATIVE_DRIFT' ||
    upper === 'REJECT_PAIRWISE' ||
    upper === 'REJECT_BOTH' ||
    upper === 'OVERDUE_HOLD' ||
    upper === 'UNSATISFACTORY' ||
    upper === 'LATE' ||
    upper === 'UNACCEPTABLE' ||
    upper === 'CHAIN_TAMPERED' ||
    upper === 'CORRECTED_REPORT_REQUIRED' ||
    upper === 'EXCURSION' ||
    upper === 'WESTGARD_REJECT' ||
    upper === 'PT_FAIL' ||
    upper === 'LOT_DRIFT' ||
    upper === 'TEMP_EXCURSION' ||
    upper === 'COMP_LAPSE'
  ) {
    return 'danger';
  }
  if (upper === 'TEAMWORK_GRAPH' || upper === 'PUBLISHED') {
    return 'accent';
  }
  if (upper === 'JIRA_REST_FALLBACK') {
    return 'info';
  }
  return 'neutral';
}

export function formatStatusLabel(status: string): string {
  const upper = status.toUpperCase();
  if (STATUS_LABELS[upper]) {
    return STATUS_LABELS[upper];
  }
  return status
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export const WESTGARD_RULE_INFO: Record<
  WestgardRuleKey,
  { short: string; plain: string; category: 'Warning' | 'Random Error' | 'Systematic Bias' }
> = {
  '1_2s': {
    short: '1-2s Warning',
    plain: 'Single control exceeded ±2 SD — early warning watch',
    category: 'Warning',
  },
  '1_3s': {
    short: '1-3s Reject',
    plain: 'Single control exceeded ±3 SD — random error / acute shift',
    category: 'Random Error',
  },
  R_4s: {
    short: 'R-4s Reject',
    plain: 'Within-run spread between levels exceeded 4 SD — imprecision',
    category: 'Random Error',
  },
  '2_2s': {
    short: '2-2s Reject',
    plain: 'Two consecutive observations exceeded same ±2 SD — systematic bias',
    category: 'Systematic Bias',
  },
  '2of3_2s': {
    short: '2-of-3 2s',
    plain: 'Two of last three runs exceeded same ±2 SD — systematic trend',
    category: 'Systematic Bias',
  },
  '3_1s': {
    short: '3-1s Reject',
    plain: 'Three consecutive observations exceeded same ±1 SD',
    category: 'Systematic Bias',
  },
  '4_1s': {
    short: '4-1s Reject',
    plain: 'Four consecutive observations exceeded same ±1 SD — sustained shift',
    category: 'Systematic Bias',
  },
  '6_x': {
    short: '6-x Shift',
    plain: 'Six consecutive observations fell on one side of the mean',
    category: 'Systematic Bias',
  },
  '8_x': {
    short: '8-x Shift',
    plain: 'Eight consecutive observations fell on one side of the mean',
    category: 'Systematic Bias',
  },
  '9_x': {
    short: '9-x Shift',
    plain: 'Nine consecutive observations fell on one side of the mean',
    category: 'Systematic Bias',
  },
  '10_x': {
    short: '10-x Shift',
    plain: 'Ten consecutive observations fell on one side of the mean',
    category: 'Systematic Bias',
  },
  '12_x': {
    short: '12-x Shift',
    plain: 'Twelve consecutive observations fell on one side of the mean',
    category: 'Systematic Bias',
  },
};

export function formatRuleBadge(rule: WestgardRuleKey): string {
  return rule.replace('_', '-');
}

export function formatRuleMode(mode: RuleMode): string {
  return mode === 'CLASSIC_MULTIRULE' ? 'Classic Multirule' : 'Westgard Sigma';
}

export function formatGoalPack(pack: QualityGoalPackId): string {
  if (pack === 'CLIA_2025') return 'CLIA 2025';
  if (pack === 'CAP_NGSP') return 'CAP / NGSP';
  return 'EFLM Biological';
}

export const ACTION_CODE_LABELS: Record<CorrectiveActionCode, string> = {
  NEW_REAGENT_LOT: 'Quarantine & Switch Reagent Lot',
  RECALIBRATED: 'Recalibrate Analytical Method',
  NEW_QC_VIAL: 'Load Fresh QC Material Vial',
  PROBE_MAINTENANCE: 'Sample Probe & Fluidics Maintenance',
  CONTROL_RECONSTITUTED: 'Reconstitute Fresh Lyophilized Control',
};

export const CAPA_SOURCE_LABELS: Record<CapaSourceType, string> = {
  WESTGARD_REJECT: 'QC Rule Rejection',
  LOT_DRIFT: 'Reagent Lot Drift (EP26)',
  TEMP_EXCURSION: 'Cold-Chain Temperature Excursion',
  PT_FAIL: 'Proficiency Testing Escalation',
  COMP_LAPSE: 'Staff Competency Hold',
};

export const LOOKBACK_DISPOSITION_LABELS: Record<LookbackDisposition, string> = {
  NO_IMPACT: 'Within 95% RCV · Cleared',
  PENDING_RETEST: 'Pending Specimen Retest',
  CORRECTED_REPORT_REQUIRED: 'Corrected Report Required',
  CORRECTED_REPORT_ISSUED: 'Corrected Report Issued',
};

export const STORAGE_TYPE_LABELS: Record<StorageUnitType, string> = {
  FRIDGE_2_8: 'Refrigerated (2°C to 8°C)',
  FREEZER_M20: 'Freezer (-25°C to -15°C)',
  FREEZER_M70: 'Ultra-Low Freezer (-80°C to -65°C)',
  AMBIENT: 'Controlled Ambient (15°C to 25°C)',
};

export const STAFF_ROLE_LABELS: Record<StaffRoleType, string> = {
  MLS: 'Medical Laboratory Scientist (MLS)',
  MLT: 'Medical Laboratory Technician (MLT)',
  TECH_SUPERVISOR: 'Technical Supervisor',
  PPM_PROVIDER: 'PPM Clinician (5-Element Rule)',
  POCT_RN_BSN: 'Point-of-Care Nurse (RN, BSN)',
};

export const COMPETENCY_CYCLE_LABELS: Record<CompetencyCycleType, string> = {
  YEAR1_6MO: 'Year 1 · 6-Month Evaluation',
  YEAR1_12MO: 'Year 1 · 12-Month Evaluation',
  ANNUAL: 'Annual Renewal',
  NEW_METHOD: 'New Method Authorization',
};

export function computePreviewZ(
  rawInput: string,
  mean: number,
  sd: number,
): { valid: false } | { valid: true; z: number; absZ: number; tone: SemanticTone; zoneLabel: string } {
  const num = Number(rawInput);
  if (!rawInput.trim() || !Number.isFinite(num) || !Number.isFinite(sd) || sd <= 0) {
    return { valid: false };
  }
  const z = (num - mean) / sd;
  const absZ = Math.abs(z);
  if (absZ > 3) {
    return { valid: true, z, absZ, tone: 'danger', zoneLabel: '> 3s Reject Zone' };
  }
  if (absZ > 2) {
    return { valid: true, z, absZ, tone: 'warn', zoneLabel: '2s–3s Warning Zone' };
  }
  if (absZ > 1) {
    return { valid: true, z, absZ, tone: 'ok', zoneLabel: '1s–2s Acceptable' };
  }
  return { valid: true, z, absZ, tone: 'ok', zoneLabel: 'Within ±1s Target' };
}

export function formatAuditEventType(eventType: string): { label: string; category: 'QC' | 'LOT' | 'CAPA' | 'READINESS' | 'SYSTEM' } {
  const upper = eventType.toUpperCase();
  if (upper.includes('QC') || upper.includes('LIMIT') || upper.includes('RULE') || upper.includes('GOAL')) {
    return {
      label: eventType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'QC',
    };
  }
  if (upper.includes('LOT') || upper.includes('EP26')) {
    return {
      label: eventType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'LOT',
    };
  }
  if (upper.includes('CAPA') || upper.includes('LOOKBACK') || upper.includes('CONFLUENCE')) {
    return {
      label: eventType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'CAPA',
    };
  }
  if (upper.includes('PT') || upper.includes('ENV') || upper.includes('COMP')) {
    return {
      label: eventType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'READINESS',
    };
  }
  return {
    label: eventType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
    category: 'SYSTEM',
  };
}
