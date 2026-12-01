export type CliaSubpartSection =
  | '493.927_GENERAL_IMMUNOLOGY'
  | '493.931_ROUTINE_CHEMISTRY'
  | '493.933_ENDOCRINOLOGY'
  | '493.937_TOXICOLOGY'
  | '493.941_HEMATOLOGY'
  | '493.959_IMMUNOHEMATOLOGY';

export interface Clia2025AnalyteEntry {
  readonly code: string;
  readonly name: string;
  readonly section: CliaSubpartSection;
  readonly status: 'NEWLY_REGULATED' | 'REMOVED' | 'BLOOD_BANK_100_PCT';
  readonly citation: string;
  readonly acceptanceCriteria: string;
}

/**
 * Exact 29 newly regulated CLIA 2025 Subpart I analytes (CMS-3355-F, effective Jan 1, 2025):
 * - 3 General Immunology (§ 493.927)
 * - 12 Routine Chemistry (§ 493.931)
 * - 11 Endocrinology (§ 493.933)
 * - 3 Toxicology (§ 493.937)
 */
export const NEWLY_REGULATED_CLIA_2025_ANALYTES: readonly Clia2025AnalyteEntry[] = [
  // § 493.927 General Immunology (3)
  { code: 'ANTI_HBS', name: 'Anti-HBs', section: '493.927_GENERAL_IMMUNOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.927', acceptanceCriteria: 'Reactive / Nonreactive (80%)' },
  { code: 'ANTI_HCV', name: 'Anti-HCV', section: '493.927_GENERAL_IMMUNOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.927', acceptanceCriteria: 'Reactive / Nonreactive (80%)' },
  { code: 'HS_CRP', name: 'C-reactive protein (high sensitivity)', section: '493.927_GENERAL_IMMUNOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.927', acceptanceCriteria: 'TV ± 30% or ± 1 mg/L (greater)' },

  // § 493.931 Routine Chemistry (12)
  { code: 'BNP', name: 'B-natriuretic peptide (BNP)', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 30%' },
  { code: 'PRO_BNP', name: 'proBNP', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 30%' },
  { code: 'CO2', name: 'Carbon dioxide', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 20%' },
  { code: 'LDL_DIRECT', name: 'LDL cholesterol (direct)', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 20%' },
  { code: 'FERRITIN', name: 'Ferritin', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 20%' },
  { code: 'GGT', name: 'Gamma glutamyl transferase (GGT)', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 15% or ± 5 U/L (greater)' },
  { code: 'HBA1C', name: 'Hemoglobin A1c', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 8%' },
  { code: 'PHOSPHORUS', name: 'Phosphorus', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 10% or ± 0.3 mg/dL (greater)' },
  { code: 'PSA_TOTAL', name: 'PSA (total)', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 20% or ± 0.2 ng/mL (greater)' },
  { code: 'TIBC_DIRECT', name: 'Total iron binding capacity (direct)', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 20%' },
  { code: 'TROPONIN_I', name: 'Troponin I', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 30% or ± 0.9 ng/mL (greater)' },
  { code: 'TROPONIN_T', name: 'Troponin T', section: '493.931_ROUTINE_CHEMISTRY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.931', acceptanceCriteria: 'TV ± 30% or ± 0.2 ng/mL (greater)' },

  // § 493.933 Endocrinology (11)
  { code: 'CA_125', name: 'Cancer antigen (CA) 125', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 20%' },
  { code: 'CEA', name: 'Carcinoembryonic antigen (CEA)', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 15% or ± 1 ng/mL (greater)' },
  { code: 'ESTRADIOL', name: 'Estradiol', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 30%' },
  { code: 'FOLATE', name: 'Folate (serum)', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 30% or ± 1 ng/mL (greater)' },
  { code: 'FSH', name: 'Follicle stimulating hormone (FSH)', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 18% or ± 2 IU/L (greater)' },
  { code: 'LH', name: 'Luteinizing hormone (LH)', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 20%' },
  { code: 'PTH', name: 'Parathyroid hormone (PTH)', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 30%' },
  { code: 'PROGESTERONE', name: 'Progesterone', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 25%' },
  { code: 'PROLACTIN', name: 'Prolactin', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 20%' },
  { code: 'TESTOSTERONE', name: 'Testosterone', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 30% or ± 20 ng/dL (greater)' },
  { code: 'VITAMIN_B12', name: 'Vitamin B12', section: '493.933_ENDOCRINOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.933', acceptanceCriteria: 'TV ± 25% or ± 30 pg/mL (greater)' },

  // § 493.937 Toxicology (3)
  { code: 'ACETAMINOPHEN', name: 'Acetaminophen (serum)', section: '493.937_TOXICOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.937', acceptanceCriteria: 'TV ± 15% or ± 3 mcg/mL (greater)' },
  { code: 'SALICYLATE', name: 'Salicylate', section: '493.937_TOXICOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.937', acceptanceCriteria: 'TV ± 15% or ± 2 mcg/mL (greater)' },
  { code: 'VANCOMYCIN', name: 'Vancomycin', section: '493.937_TOXICOLOGY', status: 'NEWLY_REGULATED', citation: '42 CFR 493.937', acceptanceCriteria: 'TV ± 15% or ± 2 mcg/mL (greater)' },
] as const;

/**
 * Exact 5 analytes removed from required Subpart I PT under CMS-3355-F.
 * Laboratories keeping these tests on menu must perform biannual (every 6 months)
 * alternative accuracy verification under 42 CFR 493.1236(c)(1).
 */
export const REMOVED_CLIA_2025_ANALYTES: readonly Clia2025AnalyteEntry[] = [
  { code: 'LDH_ISOENZYMES', name: 'LDH isoenzymes', section: '493.931_ROUTINE_CHEMISTRY', status: 'REMOVED', citation: '42 CFR 493.1236(c)(1)', acceptanceCriteria: 'Biannual alternative accuracy assessment' },
  { code: 'ETHOSUXIMIDE', name: 'Ethosuximide', section: '493.937_TOXICOLOGY', status: 'REMOVED', citation: '42 CFR 493.1236(c)(1)', acceptanceCriteria: 'Biannual alternative accuracy assessment' },
  { code: 'QUINIDINE', name: 'Quinidine', section: '493.937_TOXICOLOGY', status: 'REMOVED', citation: '42 CFR 493.1236(c)(1)', acceptanceCriteria: 'Biannual alternative accuracy assessment' },
  { code: 'PRIMIDONE', name: 'Primidone', section: '493.937_TOXICOLOGY', status: 'REMOVED', citation: '42 CFR 493.1236(c)(1)', acceptanceCriteria: 'Biannual alternative accuracy assessment' },
  { code: 'PROCAINAMIDE_NAPA', name: 'Procainamide / N-acetylprocainamide (NAPA)', section: '493.937_TOXICOLOGY', status: 'REMOVED', citation: '42 CFR 493.1236(c)(1)', acceptanceCriteria: 'Biannual alternative accuracy assessment' },
] as const;

/**
 * Immunohematology / Blood Bank PT analytes requiring 100% pass accuracy
 * (Unexpected Antibody Detection tightened from 80% to 100% effective Jan 1, 2025).
 */
export const IMMUNOHEMATOLOGY_100_PCT_ANALYTES: readonly Clia2025AnalyteEntry[] = [
  { code: 'ABO_GROUPING', name: 'ABO Grouping', section: '493.959_IMMUNOHEMATOLOGY', status: 'BLOOD_BANK_100_PCT', citation: '42 CFR 493.859 / 493.959', acceptanceCriteria: '100% accuracy required' },
  { code: 'D_RH_TYPING', name: 'D (Rho) Typing', section: '493.959_IMMUNOHEMATOLOGY', status: 'BLOOD_BANK_100_PCT', citation: '42 CFR 493.859 / 493.959', acceptanceCriteria: '100% accuracy required' },
  { code: 'COMPATIBILITY_TESTING', name: 'Compatibility Testing', section: '493.959_IMMUNOHEMATOLOGY', status: 'BLOOD_BANK_100_PCT', citation: '42 CFR 493.865 / 493.959', acceptanceCriteria: '100% accuracy required' },
  { code: 'UNEXPECTED_ANTIBODY', name: 'Unexpected Antibody Detection', section: '493.959_IMMUNOHEMATOLOGY', status: 'BLOOD_BANK_100_PCT', citation: '42 CFR 493.861 / 493.959', acceptanceCriteria: '100% accuracy required (tightened from 80% in CLIA 2025)' },
] as const;

const IMMUNOHEMATOLOGY_SET = new Set(IMMUNOHEMATOLOGY_100_PCT_ANALYTES.map((a) => a.code));
const REMOVED_SET = new Set(REMOVED_CLIA_2025_ANALYTES.map((a) => a.code));

export function getPtPassThresholdPct(analyteCode: string): number {
  return IMMUNOHEMATOLOGY_SET.has(analyteCode.trim().toUpperCase()) ? 100 : 80;
}

export function requiresBiannualAlternativeAssessment(analyteCode: string): boolean {
  return REMOVED_SET.has(analyteCode.trim().toUpperCase());
}

export interface TightenedClia2025Limit {
  readonly code: string;
  readonly name: string;
  readonly specialty: string;
  readonly legacyLimit: string;
  readonly clia2025Limit: string;
  readonly regulatoryShift: string;
  readonly citation: string;
}

/**
 * Authoritative CMS-3355-F tightened quantitative PT limits effective January 1, 2025.
 */
export const TIGHTENED_CLIA_2025_LIMITS: readonly TightenedClia2025Limit[] = [
  { code: 'HBA1C', name: 'Hemoglobin A1c', specialty: 'Routine Chemistry', legacyLimit: 'None', clia2025Limit: 'TV ± 8%', regulatoryShift: 'Newly Regulated', citation: '42 CFR 493.931' },
  { code: 'TROPONIN_I', name: 'Troponin I', specialty: 'Routine Chemistry', legacyLimit: 'None', clia2025Limit: 'TV ± 0.9 ng/mL or ± 30% (greater)', regulatoryShift: 'Newly Regulated', citation: '42 CFR 493.931' },
  { code: 'TROPONIN_T', name: 'Troponin T', specialty: 'Routine Chemistry', legacyLimit: 'None', clia2025Limit: 'TV ± 0.2 ng/mL or ± 30% (greater)', regulatoryShift: 'Newly Regulated', citation: '42 CFR 493.931' },
  { code: 'GLU', name: 'Glucose (non-home use)', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 6 mg/dL or ± 10%', clia2025Limit: 'TV ± 6 mg/dL or ± 8% (greater)', regulatoryShift: 'Tightened (-20% on % window)', citation: '42 CFR 493.931' },
  { code: 'K', name: 'Potassium', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 0.5 mmol/L', clia2025Limit: 'TV ± 0.3 mmol/L', regulatoryShift: 'Tightened (-40%)', citation: '42 CFR 493.931' },
  { code: 'CREAT', name: 'Creatinine', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 0.3 mg/dL or ± 15%', clia2025Limit: 'TV ± 0.2 mg/dL or ± 10% (greater)', regulatoryShift: 'Tightened (-33%)', citation: '42 CFR 493.931' },
  { code: 'AST', name: 'AST (Aspartate Aminotransferase)', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 20%', clia2025Limit: 'TV ± 15% or ± 6 U/L (greater)', regulatoryShift: 'Tightened (-25% on % window)', citation: '42 CFR 493.931' },
  { code: 'ALT', name: 'ALT (Alanine Aminotransferase)', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 20%', clia2025Limit: 'TV ± 15% or ± 6 U/L (greater)', regulatoryShift: 'Tightened (-25% on % window)', citation: '42 CFR 493.931' },
  { code: 'ALB', name: 'Albumin', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 10%', clia2025Limit: 'TV ± 8%', regulatoryShift: 'Tightened (-20%)', citation: '42 CFR 493.931' },
  { code: 'TP', name: 'Total Protein', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 10%', clia2025Limit: 'TV ± 8%', regulatoryShift: 'Tightened (-20%)', citation: '42 CFR 493.931' },
  { code: 'URIC_ACID', name: 'Uric Acid', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 17%', clia2025Limit: 'TV ± 10%', regulatoryShift: 'Tightened (-41%)', citation: '42 CFR 493.931' },
  { code: 'TRIG', name: 'Triglycerides', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 25%', clia2025Limit: 'TV ± 15%', regulatoryShift: 'Tightened (-40%)', citation: '42 CFR 493.931' },
  { code: 'MG', name: 'Magnesium', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 25%', clia2025Limit: 'TV ± 15%', regulatoryShift: 'Tightened (-40%)', citation: '42 CFR 493.931' },
  { code: 'ALP', name: 'Alkaline Phosphatase (ALP)', specialty: 'Routine Chemistry', legacyLimit: 'TV ± 30%', clia2025Limit: 'TV ± 20%', regulatoryShift: 'Tightened (-33%)', citation: '42 CFR 493.931' },
  { code: 'HGB', name: 'Hemoglobin', specialty: 'Hematology', legacyLimit: 'TV ± 7%', clia2025Limit: 'TV ± 4%', regulatoryShift: 'Tightened (-43%)', citation: '42 CFR 493.941' },
  { code: 'RBC', name: 'Red Blood Cell Count (RBC)', specialty: 'Hematology', legacyLimit: 'TV ± 6%', clia2025Limit: 'TV ± 4%', regulatoryShift: 'Tightened (-33%)', citation: '42 CFR 493.941' },
  { code: 'HCT', name: 'Hematocrit', specialty: 'Hematology', legacyLimit: 'TV ± 6%', clia2025Limit: 'TV ± 4%', regulatoryShift: 'Tightened (-33%)', citation: '42 CFR 493.941' },
  { code: 'WBC', name: 'White Blood Cell Count (WBC)', specialty: 'Hematology', legacyLimit: 'TV ± 15%', clia2025Limit: 'TV ± 10%', regulatoryShift: 'Tightened (-33%)', citation: '42 CFR 493.941' },
  { code: 'TSH', name: 'Thyroid Stimulating Hormone (TSH)', specialty: 'Endocrinology', legacyLimit: 'TV ± 3 SD', clia2025Limit: 'TV ± 20% or ± 0.2 mIU/L (greater)', regulatoryShift: 'Fixed limit replacing peer SD', citation: '42 CFR 493.933' },
  { code: 'FREE_T4', name: 'Free Thyroxine (Free T4)', specialty: 'Endocrinology', legacyLimit: 'TV ± 3 SD', clia2025Limit: 'TV ± 15% or ± 0.3 ng/dL (greater)', regulatoryShift: 'Fixed limit replacing peer SD', citation: '42 CFR 493.933' },
  { code: 'UNEXPECTED_ANTIBODY', name: 'Unexpected Antibody Detection', specialty: 'Immunohematology', legacyLimit: '80%', clia2025Limit: '100% accuracy', regulatoryShift: 'Tightened to zero-error', citation: '42 CFR 493.861 / 493.959' },
] as const;

export function lookupTightenedCliaLimit(analyteCode: string): TightenedClia2025Limit | null {
  const normalized = analyteCode.trim().toUpperCase();
  return TIGHTENED_CLIA_2025_LIMITS.find((entry) => entry.code === normalized) ?? null;
}

export interface AlternativeAccuracySchedule {
  analyteCode: string;
  required: boolean;
  cadenceMonths: number;
  nextDueDate: string | null;
  citation: string;
}

/**
 * Automatically schedules biannual (every 6 months) alternative accuracy verification
 * under 42 CFR 493.1236(c)(1) for any of the 5 analytes removed from Subpart I PT.
 */
export function getAlternativeAccuracySchedule(
  analyteCode: string,
  lastVerifiedDateIso: string,
): AlternativeAccuracySchedule {
  const code = analyteCode.trim().toUpperCase();
  const required = requiresBiannualAlternativeAssessment(code);
  if (!required) {
    return {
      analyteCode: code,
      required: false,
      cadenceMonths: 0,
      nextDueDate: null,
      citation: '42 CFR Part 493 Subpart I — Regulated PT applies',
    };
  }
  const parsed = new Date(lastVerifiedDateIso);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid lastVerifiedDateIso '${lastVerifiedDateIso}'.`);
  }
  const next = new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + 6, parsed.getUTCDate()),
  );
  return {
    analyteCode: code,
    required: true,
    cadenceMonths: 6,
    nextDueDate: next.toISOString().slice(0, 10),
    citation: '42 CFR 493.1236(c)(1) — Biannual alternative accuracy verification for removed/unregulated analyte',
  };
}

export type PtGradingStatus = 'SATISFACTORY' | 'UNSATISFACTORY' | 'UNGRADED' | 'LATE';

export interface PtEventInput {
  analyteCode: string;
  eventCode: string;
  eventDate: string; // YYYY-MM-DD
  scorePct: number;
  lateSubmission?: boolean;
  ungradedByProvider?: boolean;
}

export interface EvaluatedPtEvent {
  analyteCode: string;
  eventCode: string;
  eventDate: string;
  scorePct: number;
  passThresholdPct: number;
  gradingStatus: PtGradingStatus;
  retentionUntil: string;
  citation: string;
}

export interface PtStreakEvaluation {
  analyteCode: string;
  eventsEvaluated: number;
  unsatisfactoryInLast3: number;
  consecutiveUnsatisfactory: boolean;
  unsuccessfulPtEscalation: boolean;
  requiresCapa: boolean;
  citation: string;
  summary: string;
}

export type RetentionRecordCategory =
  | 'GENERAL_QC_PT_SOP'
  | 'METHOD_VERIFICATION'
  | 'CYTOLOGY_SLIDES'
  | 'PATHOLOGY_HISTOPATHOLOGY'
  | 'BLOOD_BANK_21CFR606';

export interface StatutoryRetentionResult {
  category: RetentionRecordCategory;
  yearsMinimum: number;
  retainUntilDate: string; // YYYY-MM-DD
  lifetimeOfSystemRequired: boolean;
  citation: string;
}

/**
 * Calculates statutory record retention deadline under 42 CFR § 493.1105 and 21 CFR § 606.160.
 */
export function calculateStatutoryRetentionDate(
  category: RetentionRecordCategory,
  referenceDateIso: string,
): StatutoryRetentionResult {
  const parsed = new Date(referenceDateIso);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid referenceDateIso '${referenceDateIso}'.`);
  }

  let yearsMinimum: number;
  let lifetimeOfSystemRequired = false;
  let citation: string;

  switch (category) {
    case 'GENERAL_QC_PT_SOP':
      yearsMinimum = 2;
      citation = '42 CFR 493.1105(a)(1)-(4) — 2-year retention (QC, PT, requisitions, discontinued SOPs)';
      break;
    case 'METHOD_VERIFICATION':
      yearsMinimum = 2;
      lifetimeOfSystemRequired = true;
      citation = '42 CFR 493.1105 & 493.1253 — Lifetime of test system (minimum 2 years)';
      break;
    case 'CYTOLOGY_SLIDES':
      yearsMinimum = 5;
      citation = '42 CFR 493.1105(a)(7)(i)(A) — 5-year cytology slide retention';
      break;
    case 'PATHOLOGY_HISTOPATHOLOGY':
      yearsMinimum = 10;
      citation = '42 CFR 493.1105(a)(7)(i)(B) — 10-year pathology/histopathology report & slide retention';
      break;
    case 'BLOOD_BANK_21CFR606':
      yearsMinimum = 10;
      citation = '21 CFR 606.160(d) — 10-year immunohematology / blood bank record retention';
      break;
  }

  const target = new Date(
    Date.UTC(parsed.getUTCFullYear() + yearsMinimum, parsed.getUTCMonth(), parsed.getUTCDate()),
  );

  return {
    category,
    yearsMinimum,
    retainUntilDate: target.toISOString().slice(0, 10),
    lifetimeOfSystemRequired,
    citation,
  };
}

/**
 * Evaluates a single CLIA 2025 PT testing event with 80% / 100% thresholds and
 * 42 CFR 493.1105 statutory retention date stamping.
 */
export function evaluatePtEvent(input: PtEventInput): EvaluatedPtEvent {
  const code = input.analyteCode.trim().toUpperCase();
  if (!Number.isFinite(input.scorePct) || input.scorePct < 0 || input.scorePct > 100) {
    throw new RangeError(`scorePct must be between 0 and 100, received ${input.scorePct}.`);
  }

  const passThresholdPct = getPtPassThresholdPct(code);
  let gradingStatus: PtGradingStatus;
  if (input.lateSubmission) {
    gradingStatus = 'LATE';
  } else if (input.ungradedByProvider) {
    gradingStatus = 'UNGRADED';
  } else {
    gradingStatus = input.scorePct >= passThresholdPct ? 'SATISFACTORY' : 'UNSATISFACTORY';
  }

  const retention = calculateStatutoryRetentionDate(
    IMMUNOHEMATOLOGY_SET.has(code) ? 'BLOOD_BANK_21CFR606' : 'GENERAL_QC_PT_SOP',
    input.eventDate,
  );

  return {
    analyteCode: code,
    eventCode: input.eventCode,
    eventDate: input.eventDate,
    scorePct: input.scorePct,
    passThresholdPct,
    gradingStatus,
    retentionUntil: retention.retainUntilDate,
    citation: IMMUNOHEMATOLOGY_SET.has(code)
      ? '42 CFR 493.861 / 493.959 (100% Blood Bank PT)'
      : '42 CFR Part 493 Subpart H & Subpart I (CMS-3355-F)',
  };
}

/**
 * Evaluates rolling 3-event unsuccessful PT performance (42 CFR Part 493 Subpart H):
 * Failure in 2 consecutive events OR 2 of 3 consecutive events triggers mandatory
 * unsuccessful PT escalation and linked CAPA remediation.
 */
export function evaluateRollingPtStreak(
  analyteCode: string,
  events: readonly Pick<EvaluatedPtEvent, 'eventDate' | 'gradingStatus'>[],
): PtStreakEvaluation {
  const code = analyteCode.trim().toUpperCase();
  const sorted = events
    .filter((e) => e.gradingStatus !== 'UNGRADED')
    .slice()
    .sort((a, b) => Date.parse(a.eventDate) - Date.parse(b.eventDate));

  const last3 = sorted.slice(-3);
  const isFailure = (status: PtGradingStatus) =>
    status === 'UNSATISFACTORY' || status === 'LATE';

  const unsatisfactoryInLast3 = last3.filter((e) => isFailure(e.gradingStatus)).length;
  const last2 = last3.slice(-2);
  const consecutiveUnsatisfactory =
    last2.length === 2 && last2.every((e) => isFailure(e.gradingStatus));
  const unsuccessfulPtEscalation = consecutiveUnsatisfactory || unsatisfactoryInLast3 >= 2;

  return {
    analyteCode: code,
    eventsEvaluated: sorted.length,
    unsatisfactoryInLast3,
    consecutiveUnsatisfactory,
    unsuccessfulPtEscalation,
    requiresCapa: unsuccessfulPtEscalation || (last3.length > 0 && isFailure(last3[last3.length - 1]!.gradingStatus)),
    citation: '42 CFR Part 493 Subpart H (Unsuccessful PT: 2 consecutive or 2 of 3 events)',
    summary: unsuccessfulPtEscalation
      ? `UNSUCCESSFUL PT ESCALATION for ${code}: ${unsatisfactoryInLast3} of last ${last3.length} events unsatisfactory${consecutiveUnsatisfactory ? ' (2 consecutive)' : ''}. Initiate immediate CAPA and cease-testing review.`
      : `${code} PT performance satisfactory across rolling 3-event window (${unsatisfactoryInLast3}/${last3.length} unsatisfactory).`,
  };
}

export interface PoctComparabilityInput {
  deviceId: string;
  assayCode: string;
  maxAllowableDiffPct: number;
  pairedComparisons: readonly { accessionToken: string; poctValue: number; centralLabValue: number }[];
}

export interface PoctComparabilityResult {
  deviceId: string;
  assayCode: string;
  sampleCount: number;
  meanAbsDiffPct: number;
  maxObservedDiffPct: number;
  comparable: boolean;
  citation: string;
}

/**
 * Evaluates ISO 15189:2022 Normative Annex A.3 ward POCT-to-central-lab comparability.
 */
export function evaluatePoctComparability(input: PoctComparabilityInput): PoctComparabilityResult {
  if (input.pairedComparisons.length === 0) {
    throw new RangeError('At least one paired POCT vs. central lab comparison is required.');
  }
  if (!Number.isFinite(input.maxAllowableDiffPct) || input.maxAllowableDiffPct <= 0) {
    throw new RangeError('maxAllowableDiffPct must be a positive finite number.');
  }

  const diffs = input.pairedComparisons.map((p) => {
    if (!Number.isFinite(p.centralLabValue) || p.centralLabValue <= 0 || !Number.isFinite(p.poctValue)) {
      throw new RangeError(`Invalid POCT comparison values for ${p.accessionToken}.`);
    }
    return Math.abs(((p.poctValue - p.centralLabValue) / p.centralLabValue) * 100);
  });

  const meanAbsDiffPct = Math.round((diffs.reduce((a, b) => a + b, 0) / diffs.length) * 100) / 100;
  const maxObservedDiffPct = Math.round(Math.max(...diffs) * 100) / 100;
  const comparable = maxObservedDiffPct <= input.maxAllowableDiffPct;

  return {
    deviceId: input.deviceId,
    assayCode: input.assayCode.trim().toUpperCase(),
    sampleCount: diffs.length,
    meanAbsDiffPct,
    maxObservedDiffPct,
    comparable,
    citation: 'ISO 15189:2022 Clause 6.7.2 & Normative Annex A.3 (POCT Comparability)',
  };
}
