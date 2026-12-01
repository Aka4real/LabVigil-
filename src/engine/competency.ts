export type StaffRoleType = 'MLS' | 'MLT' | 'POCT_RN_BSN' | 'TECH_SUPERVISOR' | 'PPM_PROVIDER';

export type CompetencyCycleType = 'YEAR1_6MO' | 'YEAR1_12MO' | 'ANNUAL' | 'NEW_METHOD';

export type StaffAuthStatus = 'AUTHORIZED' | 'DUE_SOON' | 'OVERDUE_HOLD';

export interface StaffCompetencyInput {
  staffCode: string;
  roleType: StaffRoleType;
  assayOrPlatform: string;
  isPoct: boolean;
  firstTestingDate: string; // YYYY-MM-DD
  initialTrainingDate: string; // YYYY-MM-DD
  cycleType: CompetencyCycleType;
  el1DirectObs: boolean;
  el2Reporting: boolean;
  el3RecordsReview: boolean;
  el4MaintObs: boolean; // Exempt for PPM_PROVIDER (5-element rule)
  el5BlindPt: boolean;
  el6ProblemSolving: boolean;
  virtualObsUsed: boolean; // QSO-25-10-CLIA compliant
  assessorQualified: boolean;
  completedDate?: string | null;
  dueDateOverride?: string | null;
}

export interface Iso15189AnnexAClause {
  readonly clause: 'A.2' | 'A.3' | 'A.4';
  readonly title: string;
  readonly mandate: string;
}

export const ISO_15189_ANNEX_A_POCT_CLAUSES: readonly Iso15189AnnexAClause[] = [
  {
    clause: 'A.2',
    title: 'POCT Governance & Service Agreement',
    mandate: 'Hospital-wide multidisciplinary POCT committee oversight and clinical service agreement (Clause 6.7.2 & Annex A.2).',
  },
  {
    clause: 'A.3',
    title: 'POCT Quality Assurance & Comparability',
    mandate: 'Routine IQC and scheduled comparability verification between ward POCT devices and central laboratory analyzers (Annex A.3).',
  },
  {
    clause: 'A.4',
    title: 'POCT Operator Training & Competency',
    mandate: 'Documented operator training, periodic 6-element competency assessment, and authorization lockout on lapse (Annex A.4).',
  },
] as const;

export interface StaffCompetencyEvaluation {
  staffCode: string;
  roleType: StaffRoleType;
  requiredElementCount: 5 | 6;
  completedElementCount: number;
  missingElements: string[];
  computedDueDate: string; // YYYY-MM-DD
  daysUntilDue: number;
  trainingPrecedesTesting: boolean;
  bsnPoctEligible: boolean;
  virtualObsPermitted: boolean;
  iso15189AnnexAClauses: readonly Iso15189AnnexAClause[];
  authStatus: StaffAuthStatus;
  blockingReasons: string[];
  citation: string;
}

function addMonthsIso(isoDate: string, months: number): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid ISO date '${isoDate}'.`);
  }
  const next = new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + months, parsed.getUTCDate()),
  );
  return next.toISOString().slice(0, 10);
}

/**
 * Computes mandatory CLIA competency due date from `firstTestingDate`:
 * - `YEAR1_6MO`: +6 months from `firstTestingDate`
 * - `YEAR1_12MO`: +12 months from `firstTestingDate`
 * - `ANNUAL`: +12 months from `completedDate` (or `firstTestingDate` if first cycle)
 */
export function computeCompetencyDueDate(
  firstTestingDate: string,
  cycleType: CompetencyCycleType,
  lastCompletedDate?: string | null,
): string {
  if (cycleType === 'YEAR1_6MO') {
    return addMonthsIso(firstTestingDate, 6);
  }
  if (cycleType === 'YEAR1_12MO') {
    return addMonthsIso(firstTestingDate, 12);
  }
  if (cycleType === 'NEW_METHOD') {
    return addMonthsIso(firstTestingDate, 6);
  }
  const anchor = lastCompletedDate ?? firstTestingDate;
  return addMonthsIso(anchor, 12);
}

/**
 * Evaluates CLIA 6-element personnel competency (5 elements for PPM under 42 CFR 493.1413/1451),
 * QSO-25-10-CLIA virtual observation & BSN glucometer guidance, and ISO 15189:2022 Annex A.4 POCT authorization.
 */
export function evaluateStaffCompetency(
  input: StaffCompetencyInput,
  asOfDateIso: string,
): StaffCompetencyEvaluation {
  const asOfMs = Date.parse(asOfDateIso);
  const firstTestMs = Date.parse(input.firstTestingDate);
  const initTrainMs = Date.parse(input.initialTrainingDate);

  if (Number.isNaN(asOfMs) || Number.isNaN(firstTestMs) || Number.isNaN(initTrainMs)) {
    throw new RangeError('asOfDateIso, firstTestingDate, and initialTrainingDate must be valid ISO dates.');
  }

  const isPpm = input.roleType === 'PPM_PROVIDER';
  const requiredElementCount: 5 | 6 = isPpm ? 5 : 6;
  const missingElements: string[] = [];

  if (!input.el1DirectObs) missingElements.push('EL1_DIRECT_OBSERVATION');
  if (!input.el2Reporting) missingElements.push('EL2_RECORDING_REPORTING');
  if (!input.el3RecordsReview) missingElements.push('EL3_RECORDS_REVIEW');
  if (!isPpm && !input.el4MaintObs) missingElements.push('EL4_MAINTENANCE_FUNCTION_CHECKS');
  if (!input.el5BlindPt) missingElements.push('EL5_BLIND_PT_OR_INTERNAL_SAMPLES');
  if (!input.el6ProblemSolving) missingElements.push('EL6_PROBLEM_SOLVING');

  const completedElementCount = requiredElementCount - missingElements.length;
  const computedDueDate =
    input.dueDateOverride ??
    computeCompetencyDueDate(input.firstTestingDate, input.cycleType, null);
  const dueMs = Date.parse(computedDueDate);
  const daysUntilDue = Math.ceil((dueMs - asOfMs) / (24 * 60 * 60 * 1000));

  const trainingPrecedesTesting = initTrainMs <= firstTestMs;
  const bsnPoctEligible = input.roleType === 'POCT_RN_BSN' && input.isPoct;
  const virtualObsPermitted = input.virtualObsUsed && input.assessorQualified;
  const iso15189AnnexAClauses = input.isPoct ? ISO_15189_ANNEX_A_POCT_CLAUSES : [];

  const blockingReasons: string[] = [];
  if (!trainingPrecedesTesting) {
    blockingReasons.push(
      'Initial training date must precede or equal first patient testing date (42 CFR 493.1451).',
    );
  }
  if (!input.assessorQualified) {
    blockingReasons.push(
      'Competency assessor does not meet CLIA Technical Consultant / Technical Supervisor qualification criteria.',
    );
  }

  const allElementsComplete = missingElements.length === 0 && Boolean(input.completedDate);

  let authStatus: StaffAuthStatus;
  if (blockingReasons.length > 0) {
    authStatus = 'OVERDUE_HOLD';
  } else if (allElementsComplete) {
    authStatus = 'AUTHORIZED';
  } else if (daysUntilDue < 0) {
    authStatus = 'OVERDUE_HOLD';
    blockingReasons.push(
      `Competency cycle ${input.cycleType} is overdue by ${Math.abs(daysUntilDue)} day(s) with missing elements: ${missingElements.join(', ')}.`,
    );
  } else if (daysUntilDue <= 30) {
    authStatus = 'DUE_SOON';
  } else {
    // Active testing within valid window prior to first cycle due date
    authStatus = 'DUE_SOON';
  }

  const citation = input.isPoct
    ? '42 CFR 493.1451, QSO-25-10-CLIA & ISO 15189:2022 Clause 6.2 / Annex A.4'
    : '42 CFR 493.1413 / 493.1451 (CLIA 6-Element Competency) & ISO 15189:2022 Clause 6.2';

  return {
    staffCode: input.staffCode,
    roleType: input.roleType,
    requiredElementCount,
    completedElementCount,
    missingElements,
    computedDueDate,
    daysUntilDue,
    trainingPrecedesTesting,
    bsnPoctEligible,
    virtualObsPermitted,
    iso15189AnnexAClauses,
    authStatus,
    blockingReasons,
    citation,
  };
}

export type StorageUnitType = 'FRIDGE_2_8' | 'FREEZER_M20' | 'FREEZER_M70' | 'AMBIENT';

export interface EnvironmentalReadingInput {
  storageUnitId: string;
  unitName: string;
  unitType: StorageUnitType;
  minLimitC: number;
  maxLimitC: number;
  recordedMinC: number;
  recordedMaxC: number;
  recordedCurrC: number;
  durationMinutes?: number;
}

export interface EnvironmentalExcursionResult {
  storageUnitId: string;
  unitName: string;
  excursionDetected: boolean;
  direction: 'LOW' | 'HIGH' | 'BOTH' | null;
  shouldQuarantineStoredLots: boolean;
  recommendedLotStatus: 'ACTIVE' | 'QUARANTINED_TEMP';
  citation: string;
  summary: string;
}

/**
 * Evaluates daily min/max/current temperature readings for cold-chain storage
 * units (42 CFR 493.1252(b) & ISO 15189:2022 Clause 6.3 / 6.6) and triggers
 * automatic reagent-lot quarantine (`QUARANTINED_TEMP`) on any excursion.
 */
export function evaluateEnvironmentalExcursion(
  input: EnvironmentalReadingInput,
): EnvironmentalExcursionResult {
  const nums = [
    input.minLimitC,
    input.maxLimitC,
    input.recordedMinC,
    input.recordedMaxC,
    input.recordedCurrC,
  ];
  if (nums.some((n) => !Number.isFinite(n))) {
    throw new RangeError('All temperature limits and readings must be finite numbers.');
  }
  if (input.minLimitC >= input.maxLimitC) {
    throw new RangeError('minLimitC must be strictly less than maxLimitC.');
  }
  if (input.recordedMinC > input.recordedMaxC) {
    throw new RangeError('recordedMinC must not exceed recordedMaxC.');
  }

  const belowMin = input.recordedMinC < input.minLimitC || input.recordedCurrC < input.minLimitC;
  const aboveMax = input.recordedMaxC > input.maxLimitC || input.recordedCurrC > input.maxLimitC;
  const excursionDetected = belowMin || aboveMax;

  let direction: EnvironmentalExcursionResult['direction'] = null;
  if (belowMin && aboveMax) direction = 'BOTH';
  else if (belowMin) direction = 'LOW';
  else if (aboveMax) direction = 'HIGH';

  return {
    storageUnitId: input.storageUnitId,
    unitName: input.unitName,
    excursionDetected,
    direction,
    shouldQuarantineStoredLots: excursionDetected,
    recommendedLotStatus: excursionDetected ? 'QUARANTINED_TEMP' : 'ACTIVE',
    citation: '42 CFR 493.1252(b) & ISO 15189:2022 Clauses 6.3 / 6.6',
    summary: excursionDetected
      ? `COLD-CHAIN EXCURSION (${direction}) on ${input.unitName}: recorded ${input.recordedMinC}°C–${input.recordedMaxC}°C (curr ${input.recordedCurrC}°C) outside ${input.minLimitC}°C–${input.maxLimitC}°C. Auto-quarantine stored reagent lots (QUARANTINED_TEMP) and open CAPA.`
      : `${input.unitName} within ${input.minLimitC}°C–${input.maxLimitC}°C (recorded ${input.recordedMinC}°C–${input.recordedMaxC}°C, curr ${input.recordedCurrC}°C).`,
  };
}
