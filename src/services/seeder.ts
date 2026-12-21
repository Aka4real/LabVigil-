import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import {
  AuditLedgerEntry,
  canonicalJsonStringify,
  createAuditLedgerEntry,
  GENESIS_HASH,
  verifyAuditChain,
} from '../engine/auditChain';
import {
  calculateStatutoryRetentionDate,
  evaluatePtEvent,
  evaluateRollingPtStreak,
} from '../engine/clia2025Rulebook';
import {
  evaluateEnvironmentalExcursion,
  evaluateStaffCompetency,
} from '../engine/competency';
import { evaluateReagentLotVerification } from '../engine/ep26Drift';
import { investigateFailure, InvestigationResult } from '../engine/investigator';
import { evaluateLookbackAccession } from '../engine/rcvLookback';
import {
  evaluateCatalogAssaySigma,
  evaluateSigma,
  QUALITY_GOAL_PACKS,
} from '../engine/sigma';
import {
  ControlLimitVersion,
  HistoricalQcRun,
  WestgardPolicyConfig,
  WestgardRuleKey,
} from '../engine/types';
import { evaluateQcRun, evaluateRun, RunPoint } from '../engine/westgard';
import { ensureSchemaReady } from '../storage/migrations';
import {
  batchInsert,
  CapaLookbackSpecimenRecord,
  CapaRecord,
  countTableRows,
  EnvSensorLogRecord,
  insertAssaysBatch,
  insertAuditEntriesBatch,
  insertCapaRecordsBatch,
  insertControlLimitVersionsBatch,
  insertControlLotsBatch,
  insertEnvSensorLogsBatch,
  insertLookbackSpecimensBatch,
  insertLtlvStudiesBatch,
  insertPtEventsBatch,
  insertQcRunsBatch,
  insertReagentLotsBatch,
  insertStaffCompetenciesBatch,
  LabAssayRecord,
  LabVigilTableName,
  normalizeSecondPrecisionIso,
  PtEventRecord,
  QcControlLimitVersionRecord,
  QcControlLotRecord,
  QcRunRecord,
  ReagentLotRecord,
  ReagentLtlvStudyRecord,
  SqlPrimitive,
  StaffCompetencyRecord,
  toMySqlDateTime,
  truncateAllTables,
} from '../storage/repo';
import { createCapaIssue, findDefaultProjectKey, JiraAuthMode } from './jiraClient';
import { DEFAULT_LAB_SETTINGS } from './onboardingService';

export type DemoCohortId = 'COHORT_A' | 'COHORT_B';
export const COHORT_B_LAB_ID = 'lab-demo-diagnostics';

export const SEED_STATUS_KEY = 'seed:status';
export const SEED_LOCK_KEY = 'seed:lock';
export const SEED_DATASET_VERSION = '2026.12.v1';

const LOCK_TTL_MS = 120_000;
const SYNTHETIC_OPERATOR_ID = 'labvigil-seed-bot';
const SYNTHETIC_REVIEWER_ID = 'labvigil-tech-supervisor';
const AS_OF_DATE = '2026-12-01';

// Deterministic UUIDv4 identifiers for cross-table linkage without TiDB foreign keys
export const SEED_IDS = {
  assays: {
    HBA1C: '10000000-0000-4000-8000-000000000001',
    HGB: '10000000-0000-4000-8000-000000000002',
    GLU: '10000000-0000-4000-8000-000000000003',
    K: '10000000-0000-4000-8000-000000000004',
    NA: '10000000-0000-4000-8000-000000000005',
    AST: '10000000-0000-4000-8000-000000000006',
    INR: '10000000-0000-4000-8000-000000000007',
    POCT_ICU_04: '10000000-0000-4000-8000-000000000008',
  },
  reagentLots: {
    HBA1C_01: '50000000-0000-4000-8000-000000000001',
    HBA1C_02: '50000000-0000-4000-8000-000000000002',
    HBA1C_03: '50000000-0000-4000-8000-000000000003',
    HBA1C_04: '50000000-0000-4000-8000-000000000004',
    HGB_01: '50000000-0000-4000-8000-000000000005',
    GLU_01: '50000000-0000-4000-8000-000000000006',
    K_01: '50000000-0000-4000-8000-000000000007',
    NA_01: '50000000-0000-4000-8000-000000000008',
    AST_01: '50000000-0000-4000-8000-000000000009',
    INR_01: '50000000-0000-4000-8000-000000000010',
    POCT_01: '50000000-0000-4000-8000-000000000011',
  },
  storageUnits: {
    FRIDGE_CHEM_01: 'FRIDGE-CHEM-01',
    FRIDGE_CHEM_02: 'FRIDGE-CHEM-02',
    FRIDGE_HEME_01: 'FRIDGE-HEME-01',
    FRIDGE_COAG_01: 'FRIDGE-COAG-01',
    FREEZER_COAG_01: 'FREEZER-COAG-01',
    AMBIENT_ICU_4B: 'AMBIENT-ICU-4B',
  },
  capa: {
    PRIMARY_HBA1C_CAPA: 'a0000000-0000-4000-8000-000000000001',
  },
} as const;

function deterministicUuid(prefixHex: string, index: number): string {
  const padded = String(index).padStart(12, '0');
  return `${prefixHex}-0000-4000-8000-${padded}`;
}

export interface PreCreatedJiraIssue {
  readonly issueKey: string;
  readonly issueId: string;
}

export interface SeedDemoOptions {
  readonly force?: boolean;
  readonly cohort?: DemoCohortId;
  readonly projectKey?: string;
  readonly actorAccountId?: string;
  readonly createJiraIssue?: boolean;
  readonly preCreatedJiraIssue?: PreCreatedJiraIssue;
}

export interface SeedStatusRecord {
  readonly seeded: boolean;
  readonly cohort?: DemoCohortId;
  readonly datasetVersion: string;
  readonly seededAt: string;
  readonly durationMs: number;
  readonly jiraIssueKey: string;
  readonly jiraIssueId: string;
  readonly jiraIssueCreated: boolean;
  readonly auditChainStatus: 'CHAIN_INTACT' | 'CHAIN_TAMPERED' | 'EMPTY';
  readonly counts: Partial<Record<LabVigilTableName, number>>;
}

export interface SeedDemoResult extends SeedStatusRecord {
  readonly status: 'SEEDED' | 'ALREADY_SEEDED' | 'IN_PROGRESS';
}

export interface ResetDemoResult {
  readonly status: 'RESET_COMPLETE';
  readonly resetAt: string;
  readonly durationMs: number;
  readonly deletedCounts: Partial<Record<LabVigilTableName, number>>;
}

interface SeedLockValue {
  acquiredAt: string;
  actorAccountId: string;
}

export interface BuiltSyntheticDataset {
  assays: LabAssayRecord[];
  controlLots: QcControlLotRecord[];
  limitVersions: QcControlLimitVersionRecord[];
  reagentLots: ReagentLotRecord[];
  ltlvStudies: ReagentLtlvStudyRecord[];
  qcRuns: QcRunRecord[];
  ptEvents: PtEventRecord[];
  envLogs: EnvSensorLogRecord[];
  staffCompetencies: StaffCompetencyRecord[];
  capaRecords: CapaRecord[];
  lookbackSpecimens: CapaLookbackSpecimenRecord[];
  auditEntries: AuditLedgerEntry[];
}

interface AssaySpec {
  id: string;
  code: string;
  name: string;
  department: string;
  analyzerId: string;
  isPoct: boolean;
  deliveryPoint: string | null;
  biasPct: number;
  cvPct: number;
  cviPct: number;
  ep26Exempt: boolean;
  l1Mean: number;
  l1Sd: number;
  l2Mean: number;
  l2Sd: number;
  materialName: string;
  manufacturer: string;
  controlLotL1Num: string;
  controlLotL2Num: string;
  reagentLotId: string;
}

const ASSAY_SPECS: readonly AssaySpec[] = [
  {
    id: SEED_IDS.assays.HBA1C,
    code: 'HBA1C',
    name: 'Hemoglobin A1c',
    department: 'Chemical Pathology',
    analyzerId: 'CHEM-A1 (Cobas-Sim c503)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 1.35,
    cvPct: 1.67,
    cviPct: 1.6,
    ep26Exempt: false,
    l1Mean: 6.0,
    l1Sd: 0.1,
    l2Mean: 9.5,
    l2Sd: 0.16,
    materialName: 'Lyphochek Diabetes Control',
    manufacturer: 'Bio-Rad Sim',
    controlLotL1Num: 'CTL-HBA1C-L1-26',
    controlLotL2Num: 'CTL-HBA1C-L2-26',
    reagentLotId: SEED_IDS.reagentLots.HBA1C_04,
  },
  {
    id: SEED_IDS.assays.HGB,
    code: 'HGB',
    name: 'Hemoglobin',
    department: 'Haematology',
    analyzerId: 'HEME-H1 (Sysmex-Sim XN-1000)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 0.4,
    cvPct: 1.04,
    cviPct: 2.8,
    ep26Exempt: false,
    l1Mean: 13.5,
    l1Sd: 0.14,
    l2Mean: 7.2,
    l2Sd: 0.08,
    materialName: 'XN-Check Tri-Level Control',
    manufacturer: 'Sysmex Sim',
    controlLotL1Num: 'CTL-HGB-L1-26',
    controlLotL2Num: 'CTL-HGB-L2-26',
    reagentLotId: SEED_IDS.reagentLots.HGB_01,
  },
  {
    id: SEED_IDS.assays.GLU,
    code: 'GLU',
    name: 'Glucose',
    department: 'Chemical Pathology',
    analyzerId: 'CHEM-A1 (Cobas-Sim c503)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 0.65,
    cvPct: 1.22,
    cviPct: 4.7,
    ep26Exempt: false,
    l1Mean: 90.0,
    l1Sd: 1.1,
    l2Mean: 240.0,
    l2Sd: 2.9,
    materialName: 'Precinorm / Precipath Chemistry',
    manufacturer: 'Roche Sim',
    controlLotL1Num: 'CTL-GLU-L1-26',
    controlLotL2Num: 'CTL-GLU-L2-26',
    reagentLotId: SEED_IDS.reagentLots.GLU_01,
  },
  {
    id: SEED_IDS.assays.K,
    code: 'K',
    name: 'Potassium',
    department: 'Chemical Pathology',
    analyzerId: 'CHEM-A2 (ISE Module)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 0.65,
    cvPct: 0.85,
    cviPct: 4.1,
    ep26Exempt: false,
    l1Mean: 3.8,
    l1Sd: 0.032,
    l2Mean: 6.2,
    l2Sd: 0.053,
    materialName: 'Electrolyte Liquid QC',
    manufacturer: 'Bio-Rad Sim',
    controlLotL1Num: 'CTL-K-L1-26',
    controlLotL2Num: 'CTL-K-L2-26',
    reagentLotId: SEED_IDS.reagentLots.K_01,
  },
  {
    id: SEED_IDS.assays.NA,
    code: 'NA',
    name: 'Sodium',
    department: 'Chemical Pathology',
    analyzerId: 'CHEM-A2 (ISE Module)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 0.55,
    cvPct: 0.72,
    cviPct: 0.53,
    ep26Exempt: false,
    l1Mean: 138.0,
    l1Sd: 1.0,
    l2Mean: 154.0,
    l2Sd: 1.1,
    materialName: 'Electrolyte Liquid QC',
    manufacturer: 'Bio-Rad Sim',
    controlLotL1Num: 'CTL-NA-L1-26',
    controlLotL2Num: 'CTL-NA-L2-26',
    reagentLotId: SEED_IDS.reagentLots.NA_01,
  },
  {
    id: SEED_IDS.assays.AST,
    code: 'AST',
    name: 'Aspartate Aminotransferase (AST)',
    department: 'Chemical Pathology',
    analyzerId: 'CHEM-A1 (Cobas-Sim c503)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 1.1,
    cvPct: 1.9,
    cviPct: 9.5,
    ep26Exempt: false,
    l1Mean: 38.0,
    l1Sd: 0.72,
    l2Mean: 165.0,
    l2Sd: 3.14,
    materialName: 'Precinorm / Precipath Chemistry',
    manufacturer: 'Roche Sim',
    controlLotL1Num: 'CTL-AST-L1-26',
    controlLotL2Num: 'CTL-AST-L2-26',
    reagentLotId: SEED_IDS.reagentLots.AST_01,
  },
  {
    id: SEED_IDS.assays.INR,
    code: 'INR',
    name: 'INR / Prothrombin Time',
    department: 'Coagulation',
    analyzerId: 'COAG-C1 (CS-Sim 2500)',
    isPoct: false,
    deliveryPoint: null,
    biasPct: 1.2,
    cvPct: 2.1,
    cviPct: 4.0,
    ep26Exempt: true,
    l1Mean: 1.05,
    l1Sd: 0.022,
    l2Mean: 2.85,
    l2Sd: 0.06,
    materialName: 'Ci-Trol Level 1 / Level 2',
    manufacturer: 'Siemens Sim',
    controlLotL1Num: 'CTL-INR-L1-26',
    controlLotL2Num: 'CTL-INR-L2-26',
    reagentLotId: SEED_IDS.reagentLots.INR_01,
  },
  {
    id: SEED_IDS.assays.POCT_ICU_04,
    code: 'POCT-ICU-04',
    name: 'Point-of-Care Glucose (ICU Ward 4B)',
    department: 'Point-of-Care Testing',
    analyzerId: 'POCT-ICU-04',
    isPoct: true,
    deliveryPoint: 'ICU Ward 4B',
    biasPct: 1.1,
    cvPct: 1.85,
    cviPct: 4.7,
    ep26Exempt: false,
    l1Mean: 92.0,
    l1Sd: 1.8,
    l2Mean: 245.0,
    l2Sd: 4.6,
    materialName: 'StatStrip Glucose Control',
    manufacturer: 'Nova Sim',
    controlLotL1Num: 'CTL-POCT-L1-26',
    controlLotL2Num: 'CTL-POCT-L2-26',
    reagentLotId: SEED_IDS.reagentLots.POCT_01,
  },
];

/**
 * Pure deterministic dataset builder computing every Z-score, Six-Sigma/QGI metric,
 * CLSI EP26 drift, CLIA 2025 PT retention date, RCV lookback disposition,
 * cold-chain excursion, 6-element competency status, and 12-entry SHA-256 audit chain
 * through `src/engine/`.
 */
export function buildSyntheticDemoDataset(params: {
  jiraIssueKey: string;
  jiraIssueId: string;
  actorAccountId: string;
}): BuiltSyntheticDataset {
  const actor = params.actorAccountId || SYNTHETIC_OPERATOR_ID;
  const nowIso = normalizeSecondPrecisionIso('2026-12-01T08:00:00Z');

  // 1. Assays, Control Lots, Versioned Control Limits
  const assays: LabAssayRecord[] = [];
  const controlLots: QcControlLotRecord[] = [];
  const limitVersions: QcControlLimitVersionRecord[] = [];

  const controlLotIds = new Map<string, { l1: string; l2: string }>();
  const limitVersionIds = new Map<string, { l1: string; l2: string }>();
  const limitVersionModels = new Map<string, ControlLimitVersion[]>();

  ASSAY_SPECS.forEach((spec, idx) => {
    const sigmaRes = spec.isPoct
      ? evaluateSigma({
          assayCode: spec.code,
          goalPack: 'CLIA_2025',
          tolerance: QUALITY_GOAL_PACKS.GLU!.packs.CLIA_2025,
          biasPct: spec.biasPct,
          cvPct: spec.cvPct,
        })
      : evaluateCatalogAssaySigma(spec.code, 'CLIA_2025', spec.biasPct, spec.cvPct);

    const activeRules: WestgardRuleKey[] = [...sigmaRes.recommendedRules2Level];
    const ruleMode = sigmaRes.sigma >= 6.0 ? 'WESTGARD_SIGMA' : 'CLASSIC_MULTIRULE';

    assays.push({
      id: spec.id,
      code: spec.code,
      name: spec.name,
      department: spec.department,
      analyzerId: spec.analyzerId,
      isPoct: spec.isPoct,
      deliveryPoint: spec.deliveryPoint,
      goalPack: 'CLIA_2025',
      teaPct: sigmaRes.teaPct,
      biasPct: spec.biasPct,
      cvPct: spec.cvPct,
      cviPct: spec.cviPct,
      sigmaScore: sigmaRes.sigma,
      qgiScore: sigmaRes.qgi,
      ruleMode,
      activeRules,
      policyVersion: 'v1',
      controlLevels: 2,
      ep26Exempt: spec.ep26Exempt,
      lockStatus: 'IN_CONTROL',
      version: 1,
      updatedAt: nowIso,
    });

    const cl1Id = deterministicUuid('20000000', idx * 2 + 1);
    const cl2Id = deterministicUuid('20000000', idx * 2 + 2);
    controlLotIds.set(spec.id, { l1: cl1Id, l2: cl2Id });

    controlLots.push(
      {
        id: cl1Id,
        assayId: spec.id,
        materialName: `${spec.materialName} Level 1`,
        manufacturer: spec.manufacturer,
        levelNo: 1,
        lotNumber: spec.controlLotL1Num,
        receivedDate: '2026-09-01',
        expiryDate: '2027-08-31',
        activeFrom: '2026-10-01T00:00:00.000Z',
        activeTo: null,
        isActive: true,
      },
      {
        id: cl2Id,
        assayId: spec.id,
        materialName: `${spec.materialName} Level 2`,
        manufacturer: spec.manufacturer,
        levelNo: 2,
        lotNumber: spec.controlLotL2Num,
        receivedDate: '2026-09-01',
        expiryDate: '2027-08-31',
        activeFrom: '2026-10-01T00:00:00.000Z',
        activeTo: null,
        isActive: true,
      },
    );

    const lv1Id = deterministicUuid('30000000', idx * 2 + 1);
    const lv2Id = deterministicUuid('30000000', idx * 2 + 2);
    limitVersionIds.set(spec.id, { l1: lv1Id, l2: lv2Id });

    const lv1: QcControlLimitVersionRecord = {
      id: lv1Id,
      controlLotId: cl1Id,
      assayId: spec.id,
      levelNo: 1,
      targetMean: spec.l1Mean,
      targetSd: spec.l1Sd,
      statsSource: 'LAB_20PT',
      baselineN: 20,
      effectiveFrom: '2026-10-01T00:00:00.000Z',
      effectiveTo: null,
      approvedBy: SYNTHETIC_REVIEWER_ID,
      approvedAt: '2026-10-01T07:00:00.000Z',
    };
    const lv2: QcControlLimitVersionRecord = {
      id: lv2Id,
      controlLotId: cl2Id,
      assayId: spec.id,
      levelNo: 2,
      targetMean: spec.l2Mean,
      targetSd: spec.l2Sd,
      statsSource: 'LAB_20PT',
      baselineN: 20,
      effectiveFrom: '2026-10-01T00:00:00.000Z',
      effectiveTo: null,
      approvedBy: SYNTHETIC_REVIEWER_ID,
      approvedAt: '2026-10-01T07:00:00.000Z',
    };
    limitVersions.push(lv1, lv2);
    limitVersionModels.set(spec.id, [lv1, lv2]);
  });

  // 2. CLSI EP26 4-Lot HbA1c Sequence (+1.90%, +2.00%, +1.85% -> +5.86% cumulative)
  const ep26Study12 = evaluateReagentLotVerification({
    assayCode: 'HBA1C',
    teaPct: 8.0,
    currentLotNumber: 'LOT-HBA1C-01',
    candidateLotNumber: 'LOT-HBA1C-02',
    priorPairwiseBiasesPct: [],
    pairedSamples: [
      { accessionToken: 'EP26-L2-01', oldValue: 5.0, newValue: 5.095 },
      { accessionToken: 'EP26-L2-02', oldValue: 6.5, newValue: 6.6235 },
      { accessionToken: 'EP26-L2-03', oldValue: 9.0, newValue: 9.171 },
    ],
  });

  const ep26Study23 = evaluateReagentLotVerification({
    assayCode: 'HBA1C',
    teaPct: 8.0,
    currentLotNumber: 'LOT-HBA1C-02',
    candidateLotNumber: 'LOT-HBA1C-03',
    priorPairwiseBiasesPct: [ep26Study12.meanPairwiseBiasPct],
    pairedSamples: [
      { accessionToken: 'EP26-L3-01', oldValue: 5.0, newValue: 5.1 },
      { accessionToken: 'EP26-L3-02', oldValue: 6.5, newValue: 6.63 },
      { accessionToken: 'EP26-L3-03', oldValue: 9.0, newValue: 9.18 },
    ],
  });

  const ep26Study34 = evaluateReagentLotVerification({
    assayCode: 'HBA1C',
    teaPct: 8.0,
    currentLotNumber: 'LOT-HBA1C-03',
    candidateLotNumber: 'LOT-HBA1C-04',
    priorPairwiseBiasesPct: [ep26Study12.meanPairwiseBiasPct, ep26Study23.meanPairwiseBiasPct],
    pairedSamples: [
      { accessionToken: 'EP26-L4-01', oldValue: 5.0, newValue: 5.0925 },
      { accessionToken: 'EP26-L4-02', oldValue: 6.5, newValue: 6.62025 },
      { accessionToken: 'EP26-L4-03', oldValue: 9.0, newValue: 9.1665 },
    ],
  });

  const ltlvStudies: ReagentLtlvStudyRecord[] = [
    {
      id: deterministicUuid('60000000', 1),
      assayId: SEED_IDS.assays.HBA1C,
      currentLotId: SEED_IDS.reagentLots.HBA1C_01,
      candidateLotId: SEED_IDS.reagentLots.HBA1C_02,
      criticalDiffPct: ep26Study12.limits.criticalDiffPct,
      rejectionLimitPct: ep26Study12.limits.rejectionLimitPct,
      sampleCount: ep26Study12.sampleCount,
      pairedSamples: ep26Study12.evaluatedPairs,
      meanBiasPct: ep26Study12.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study12.cumulativeDriftPct,
      pairwisePass: ep26Study12.pairwisePass,
      cumulativePass: ep26Study12.cumulativePass,
      evaluatedAt: '2026-10-12T10:00:00.000Z',
    },
    {
      id: deterministicUuid('60000000', 2),
      assayId: SEED_IDS.assays.HBA1C,
      currentLotId: SEED_IDS.reagentLots.HBA1C_02,
      candidateLotId: SEED_IDS.reagentLots.HBA1C_03,
      criticalDiffPct: ep26Study23.limits.criticalDiffPct,
      rejectionLimitPct: ep26Study23.limits.rejectionLimitPct,
      sampleCount: ep26Study23.sampleCount,
      pairedSamples: ep26Study23.evaluatedPairs,
      meanBiasPct: ep26Study23.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study23.cumulativeDriftPct,
      pairwisePass: ep26Study23.pairwisePass,
      cumulativePass: ep26Study23.cumulativePass,
      evaluatedAt: '2026-11-02T10:00:00.000Z',
    },
    {
      id: deterministicUuid('60000000', 3),
      assayId: SEED_IDS.assays.HBA1C,
      currentLotId: SEED_IDS.reagentLots.HBA1C_03,
      candidateLotId: SEED_IDS.reagentLots.HBA1C_04,
      criticalDiffPct: ep26Study34.limits.criticalDiffPct,
      rejectionLimitPct: ep26Study34.limits.rejectionLimitPct,
      sampleCount: ep26Study34.sampleCount,
      pairedSamples: ep26Study34.evaluatedPairs,
      meanBiasPct: ep26Study34.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study34.cumulativeDriftPct,
      pairwisePass: ep26Study34.pairwisePass,
      cumulativePass: ep26Study34.cumulativePass,
      evaluatedAt: '2026-11-26T09:30:00.000Z',
    },
  ];

  // 3. Cold-Chain Temperature Logs (including FRIDGE-CHEM-02 excursion)
  const fridgeChem01Eval = evaluateEnvironmentalExcursion({
    storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
    unitName: 'Chemistry Primary Reagent Fridge 01',
    unitType: 'FRIDGE_2_8',
    minLimitC: 2.0,
    maxLimitC: 8.0,
    recordedMinC: 3.4,
    recordedMaxC: 5.8,
    recordedCurrC: 4.6,
    durationMinutes: 0,
  });

  const fridgeChem02Eval = evaluateEnvironmentalExcursion({
    storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_02,
    unitName: 'Chemistry Reserve Reagent Fridge 02',
    unitType: 'FRIDGE_2_8',
    minLimitC: 2.0,
    maxLimitC: 8.0,
    recordedMinC: 4.2,
    recordedMaxC: 10.4,
    recordedCurrC: 9.8,
    durationMinutes: 68,
  });

  const freezerCoag01Eval = evaluateEnvironmentalExcursion({
    storageUnitId: SEED_IDS.storageUnits.FREEZER_COAG_01,
    unitName: 'Coagulation Calibrator Freezer 01',
    unitType: 'FREEZER_M20',
    minLimitC: -25.0,
    maxLimitC: -15.0,
    recordedMinC: -21.2,
    recordedMaxC: -18.9,
    recordedCurrC: -19.8,
    durationMinutes: 0,
  });

  const envLogs: EnvSensorLogRecord[] = [
    {
      id: deterministicUuid('80000000', 1),
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      unitName: 'Chemistry Primary Reagent Fridge 01',
      unitType: 'FRIDGE_2_8',
      minLimitC: 2.0,
      maxLimitC: 8.0,
      recordedMinC: 3.4,
      recordedMaxC: 5.8,
      recordedCurrC: 4.6,
      excursionFlag: fridgeChem01Eval.excursionDetected,
      durationMinutes: 0,
      loggedAt: '2026-12-01T06:00:00.000Z',
      linkedCapaKey: null,
    },
    {
      id: deterministicUuid('80000000', 2),
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_02,
      unitName: 'Chemistry Reserve Reagent Fridge 02',
      unitType: 'FRIDGE_2_8',
      minLimitC: 2.0,
      maxLimitC: 8.0,
      recordedMinC: 4.2,
      recordedMaxC: 10.4,
      recordedCurrC: 9.8,
      excursionFlag: fridgeChem02Eval.excursionDetected,
      durationMinutes: 68,
      loggedAt: '2026-12-01T06:15:00.000Z',
      linkedCapaKey: null,
    },
    {
      id: deterministicUuid('80000000', 3),
      storageUnitId: SEED_IDS.storageUnits.FREEZER_COAG_01,
      unitName: 'Coagulation Calibrator Freezer 01',
      unitType: 'FREEZER_M20',
      minLimitC: -25.0,
      maxLimitC: -15.0,
      recordedMinC: -21.2,
      recordedMaxC: -18.9,
      recordedCurrC: -19.8,
      excursionFlag: freezerCoag01Eval.excursionDetected,
      durationMinutes: 0,
      loggedAt: '2026-12-01T06:05:00.000Z',
      linkedCapaKey: null,
    },
  ];

  // 4. Reagent Lots (HbA1c 4-lot sequence + 7 department lots; FRIDGE-CHEM-02 lots auto-quarantined)
  const reagentLots: ReagentLotRecord[] = [
    {
      id: SEED_IDS.reagentLots.HBA1C_01,
      assayId: SEED_IDS.assays.HBA1C,
      lotNumber: 'LOT-HBA1C-01',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-09-15T08:00:00.000Z',
      retiredAt: '2026-10-12T12:00:00.000Z',
      expiryDate: '2027-06-30',
      status: 'RETIRED',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.HBA1C_02,
      assayId: SEED_IDS.assays.HBA1C,
      lotNumber: 'LOT-HBA1C-02',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 2,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-10-12T12:00:00.000Z',
      retiredAt: '2026-11-02T12:00:00.000Z',
      expiryDate: '2027-08-31',
      status: 'RETIRED',
      pairwiseBiasPct: ep26Study12.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study12.cumulativeDriftPct,
    },
    {
      id: SEED_IDS.reagentLots.HBA1C_03,
      assayId: SEED_IDS.assays.HBA1C,
      lotNumber: 'LOT-HBA1C-03',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 3,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-11-02T12:00:00.000Z',
      retiredAt: '2026-11-26T12:00:00.000Z',
      expiryDate: '2027-10-31',
      status: 'RETIRED',
      pairwiseBiasPct: ep26Study23.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study23.cumulativeDriftPct,
    },
    {
      id: SEED_IDS.reagentLots.HBA1C_04,
      assayId: SEED_IDS.assays.HBA1C,
      lotNumber: 'LOT-HBA1C-04',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 4,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-11-26T12:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-12-31',
      status: ep26Study34.recommendedLotStatus,
      pairwiseBiasPct: ep26Study34.meanPairwiseBiasPct,
      cumulativeDriftPct: ep26Study34.cumulativeDriftPct,
    },
    {
      id: SEED_IDS.reagentLots.HGB_01,
      assayId: SEED_IDS.assays.HGB,
      lotNumber: 'LOT-HGB-26A',
      supplier: 'Sysmex Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_HEME_01,
      introducedAt: '2026-10-05T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-09-30',
      status: 'ACTIVE',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.GLU_01,
      assayId: SEED_IDS.assays.GLU,
      lotNumber: 'LOT-GLU-26B',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_02,
      introducedAt: '2026-10-10T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-09-30',
      status: fridgeChem02Eval.recommendedLotStatus,
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.K_01,
      assayId: SEED_IDS.assays.K,
      lotNumber: 'LOT-ISE-K26',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-10-01T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-07-31',
      status: 'ACTIVE',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.NA_01,
      assayId: SEED_IDS.assays.NA,
      lotNumber: 'LOT-ISE-NA26',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_01,
      introducedAt: '2026-10-01T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-07-31',
      status: 'ACTIVE',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.AST_01,
      assayId: SEED_IDS.assays.AST,
      lotNumber: 'LOT-AST-26C',
      supplier: 'Roche Diagnostics Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_CHEM_02,
      introducedAt: '2026-10-15T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-08-31',
      status: fridgeChem02Eval.recommendedLotStatus,
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.INR_01,
      assayId: SEED_IDS.assays.INR,
      lotNumber: 'LOT-INR-ISI104',
      supplier: 'Siemens Healthineers Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.FRIDGE_COAG_01,
      introducedAt: '2026-10-20T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-10-31',
      status: 'ACTIVE',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
    {
      id: SEED_IDS.reagentLots.POCT_01,
      assayId: SEED_IDS.assays.POCT_ICU_04,
      lotNumber: 'LOT-POCT-STRIP-09',
      supplier: 'Nova Biomedical Sim',
      sequenceOrder: 1,
      storageUnitId: SEED_IDS.storageUnits.AMBIENT_ICU_4B,
      introducedAt: '2026-11-01T08:00:00.000Z',
      retiredAt: null,
      expiryDate: '2027-05-31',
      status: 'ACTIVE',
      pairwiseBiasPct: 0.0,
      cumulativeDriftPct: 0.0,
    },
  ];

  // 5. QC Runs: HbA1c Runs 1-9 (up to Run 9 1_2s warning) + 3 clean runs for each secondary assay
  const qcRuns: QcRunRecord[] = [];
  let qcRunCounter = 1;

  const hba1cRunFixtures: readonly {
    runSeq: number;
    runTimestamp: string;
    reagentLotId: string;
    l1Value: number;
    l2Value: number;
  }[] = [
    // Runs 1-5: Stable baseline on LOT-HBA1C-01
    { runSeq: 1, runTimestamp: '2026-11-22T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_01, l1Value: 6.02, l2Value: 9.47 },
    { runSeq: 2, runTimestamp: '2026-11-23T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_01, l1Value: 5.96, l2Value: 9.53 },
    { runSeq: 3, runTimestamp: '2026-11-24T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_01, l1Value: 6.05, l2Value: 9.45 },
    { runSeq: 4, runTimestamp: '2026-11-25T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_01, l1Value: 5.99, l2Value: 9.54 },
    { runSeq: 5, runTimestamp: '2026-11-26T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_01, l1Value: 6.03, l2Value: 9.48 },
    // Runs 6-9: LOT-HBA1C-04 introduced at Run 6 (L2 = -0.10 SD so Run 9 triggers 1_2s warning ONLY)
    { runSeq: 6, runTimestamp: '2026-11-27T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_04, l1Value: 6.08, l2Value: 9.484 },
    { runSeq: 7, runTimestamp: '2026-11-28T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_04, l1Value: 6.1, l2Value: 9.612 },
    { runSeq: 8, runTimestamp: '2026-11-29T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_04, l1Value: 6.13, l2Value: 9.644 },
    { runSeq: 9, runTimestamp: '2026-11-30T07:30:00.000Z', reagentLotId: SEED_IDS.reagentLots.HBA1C_04, l1Value: 6.22, l2Value: 9.69 },
  ];

  const hba1cAssay = assays.find((a) => a.code === 'HBA1C')!;
  const hba1cPolicy: WestgardPolicyConfig = {
    mode: hba1cAssay.ruleMode,
    policyVersion: hba1cAssay.policyVersion,
    controlLevels: 2,
    activeRules: hba1cAssay.activeRules,
    warningRules: ['1_2s'],
  };
  const hba1cHistory: HistoricalQcRun[] = [];
  const hba1cCtrlLots = controlLotIds.get(hba1cAssay.id)!;
  const hba1cLimitVers = limitVersionIds.get(hba1cAssay.id)!;
  let hba1cRun9Id = '';

  for (const fixture of hba1cRunFixtures) {
    const evalRes = evaluateQcRun({
      assayId: hba1cAssay.id,
      assayCode: 'HBA1C',
      runSeq: fixture.runSeq,
      runTimestamp: fixture.runTimestamp,
      reagentLotId: fixture.reagentLotId,
      currentLockStatus: 'IN_CONTROL',
      observations: [
        { levelNo: 1, value: fixture.l1Value, controlLotId: hba1cCtrlLots.l1, limitVersionId: hba1cLimitVers.l1 },
        { levelNo: 2, value: fixture.l2Value, controlLotId: hba1cCtrlLots.l2, limitVersionId: hba1cLimitVers.l2 },
      ],
      limitVersions: limitVersionModels.get(hba1cAssay.id)!,
      history: hba1cHistory,
      policy: hba1cPolicy,
    });

    const obs1 = evalRes.evaluatedObservations.find((o) => o.levelNo === 1)!;
    const obs2 = evalRes.evaluatedObservations.find((o) => o.levelNo === 2)!;
    const runId = deterministicUuid('40000000', qcRunCounter);
    qcRunCounter += 1;

    if (fixture.runSeq === 9) {
      hba1cRun9Id = runId;
      if (evalRes.verdict !== 'WARNING' || evalRes.rejections.length > 0) {
        throw new Error(
          `Seed invariant violated: HbA1c Run 9 must end in 1_2s WARNING only, got ${evalRes.verdict}.`,
        );
      }
    }

    qcRuns.push({
      id: runId,
      assayId: hba1cAssay.id,
      reagentLotId: fixture.reagentLotId,
      controlLotL1Id: hba1cCtrlLots.l1,
      controlLotL2Id: hba1cCtrlLots.l2,
      limitVersionL1Id: hba1cLimitVers.l1,
      limitVersionL2Id: hba1cLimitVers.l2,
      policyVersion: hba1cAssay.policyVersion,
      runSeq: fixture.runSeq,
      runTimestamp: fixture.runTimestamp,
      operatorAccountId: actor,
      l1Value: obs1.value,
      l1Z: obs1.zScore,
      l2Value: obs2.value,
      l2Z: obs2.zScore,
      l3Value: null,
      l3Z: null,
      verdict: evalRes.verdict,
      warnings: evalRes.warnings,
      rejections: evalRes.rejections,
      errorClass: evalRes.errorClass,
      correctiveActionCode: null,
      correctiveNote: null,
      linkedCapaKey: null,
    });

    hba1cHistory.push({
      runSeq: fixture.runSeq,
      runTimestamp: fixture.runTimestamp,
      reagentLotId: fixture.reagentLotId,
      policyVersion: hba1cAssay.policyVersion,
      verdict: evalRes.verdict,
      observations: [
        { levelNo: 1, zScore: obs1.zScore, value: obs1.value, limitVersionId: obs1.limitVersionId },
        { levelNo: 2, zScore: obs2.zScore, value: obs2.value, limitVersionId: obs2.limitVersionId },
      ],
    });
  }

  // Baseline acceptable runs (3 per secondary assay across Haematology, Chemistry ISE, Coagulation, POCT)
  const baselineZPatterns: readonly [number, number][] = [
    [0.25, -0.3],
    [-0.35, 0.2],
    [0.15, -0.15],
  ];
  const secondaryRunDates = [
    '2026-11-28T08:00:00.000Z',
    '2026-11-29T08:00:00.000Z',
    '2026-11-30T08:00:00.000Z',
  ] as const;

  for (const spec of ASSAY_SPECS) {
    if (spec.code === 'HBA1C') continue;
    const assay = assays.find((a) => a.id === spec.id)!;
    const ctrlLots = controlLotIds.get(spec.id)!;
    const limVers = limitVersionIds.get(spec.id)!;
    const policy: WestgardPolicyConfig = {
      mode: assay.ruleMode,
      policyVersion: assay.policyVersion,
      controlLevels: 2,
      activeRules: assay.activeRules,
      warningRules: ['1_2s'],
    };
    const history: HistoricalQcRun[] = [];

    baselineZPatterns.forEach(([z1, z2], runIdx) => {
      const l1Value = Number((spec.l1Mean + z1 * spec.l1Sd).toFixed(4));
      const l2Value = Number((spec.l2Mean + z2 * spec.l2Sd).toFixed(4));
      const runSeq = runIdx + 1;
      const runTs = secondaryRunDates[runIdx]!;

      const evalRes = evaluateQcRun({
        assayId: spec.id,
        assayCode: spec.code,
        runSeq,
        runTimestamp: runTs,
        reagentLotId: spec.reagentLotId,
        currentLockStatus: 'IN_CONTROL',
        observations: [
          { levelNo: 1, value: l1Value, controlLotId: ctrlLots.l1, limitVersionId: limVers.l1 },
          { levelNo: 2, value: l2Value, controlLotId: ctrlLots.l2, limitVersionId: limVers.l2 },
        ],
        limitVersions: limitVersionModels.get(spec.id)!,
        history,
        policy,
      });

      const obs1 = evalRes.evaluatedObservations.find((o) => o.levelNo === 1)!;
      const obs2 = evalRes.evaluatedObservations.find((o) => o.levelNo === 2)!;
      const runId = deterministicUuid('40000000', qcRunCounter);
      qcRunCounter += 1;

      qcRuns.push({
        id: runId,
        assayId: spec.id,
        reagentLotId: spec.reagentLotId,
        controlLotL1Id: ctrlLots.l1,
        controlLotL2Id: ctrlLots.l2,
        limitVersionL1Id: limVers.l1,
        limitVersionL2Id: limVers.l2,
        policyVersion: assay.policyVersion,
        runSeq,
        runTimestamp: runTs,
        operatorAccountId: actor,
        l1Value: obs1.value,
        l1Z: obs1.zScore,
        l2Value: obs2.value,
        l2Z: obs2.zScore,
        l3Value: null,
        l3Z: null,
        verdict: evalRes.verdict,
        warnings: evalRes.warnings,
        rejections: evalRes.rejections,
        errorClass: evalRes.errorClass,
        correctiveActionCode: null,
        correctiveNote: null,
        linkedCapaKey: null,
      });

      history.push({
        runSeq,
        runTimestamp: runTs,
        reagentLotId: spec.reagentLotId,
        policyVersion: assay.policyVersion,
        verdict: evalRes.verdict,
        observations: [
          { levelNo: 1, zScore: obs1.zScore, value: obs1.value, limitVersionId: obs1.limitVersionId },
          { levelNo: 2, zScore: obs2.zScore, value: obs2.value, limitVersionId: obs2.limitVersionId },
        ],
      });
    });
  }

  // 6. CLIA 2025 PT Events (including newly regulated HbA1c, HGB 2-of-3 unsuccessful streak, and 100% Blood Bank)
  const hgbPt1 = evaluatePtEvent({ analyteCode: 'HGB', eventCode: 'CAP-HEME-2026-A', eventDate: '2026-03-15', scorePct: 60 });
  const hgbPt2 = evaluatePtEvent({ analyteCode: 'HGB', eventCode: 'CAP-HEME-2026-B', eventDate: '2026-07-15', scorePct: 100 });
  const hgbPt3 = evaluatePtEvent({ analyteCode: 'HGB', eventCode: 'CAP-HEME-2026-C', eventDate: '2026-11-10', scorePct: 60 });
  const hgbStreak = evaluateRollingPtStreak('HGB', [hgbPt1, hgbPt2, hgbPt3]);

  const hba1cPt1 = evaluatePtEvent({ analyteCode: 'HBA1C', eventCode: 'CAP-GH2-2026-A', eventDate: '2026-04-20', scorePct: 100 });
  const hba1cPt2 = evaluatePtEvent({ analyteCode: 'HBA1C', eventCode: 'CAP-GH2-2026-B', eventDate: '2026-10-18', scorePct: 80 });
  const gluPt1 = evaluatePtEvent({ analyteCode: 'GLU', eventCode: 'CAP-C-2026-B', eventDate: '2026-09-12', scorePct: 100 });
  const kPt1 = evaluatePtEvent({ analyteCode: 'K', eventCode: 'CAP-C-2026-B', eventDate: '2026-09-12', scorePct: 100 });
  const bbPt1 = evaluatePtEvent({ analyteCode: 'UNEXPECTED_ANTIBODY', eventCode: 'API-BB-2026-B', eventDate: '2026-10-05', scorePct: 100 });

  const ptEvents: PtEventRecord[] = [
    {
      id: deterministicUuid('70000000', 1),
      assayId: SEED_IDS.assays.HBA1C,
      providerName: 'CAP Surveys',
      eventCode: hba1cPt1.eventCode,
      eventDate: hba1cPt1.eventDate,
      scorePct: hba1cPt1.scorePct,
      passThresholdPct: hba1cPt1.passThresholdPct,
      gradingStatus: hba1cPt1.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: hba1cPt1.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 2),
      assayId: SEED_IDS.assays.HBA1C,
      providerName: 'CAP Surveys',
      eventCode: hba1cPt2.eventCode,
      eventDate: hba1cPt2.eventDate,
      scorePct: hba1cPt2.scorePct,
      passThresholdPct: hba1cPt2.passThresholdPct,
      gradingStatus: hba1cPt2.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: hba1cPt2.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 3),
      assayId: SEED_IDS.assays.HGB,
      providerName: 'CAP Hematology',
      eventCode: hgbPt1.eventCode,
      eventDate: hgbPt1.eventDate,
      scorePct: hgbPt1.scorePct,
      passThresholdPct: hgbPt1.passThresholdPct,
      gradingStatus: hgbPt1.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: hgbPt1.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 4),
      assayId: SEED_IDS.assays.HGB,
      providerName: 'CAP Hematology',
      eventCode: hgbPt2.eventCode,
      eventDate: hgbPt2.eventDate,
      scorePct: hgbPt2.scorePct,
      passThresholdPct: hgbPt2.passThresholdPct,
      gradingStatus: hgbPt2.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: hgbPt2.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 5),
      assayId: SEED_IDS.assays.HGB,
      providerName: 'CAP Hematology',
      eventCode: hgbPt3.eventCode,
      eventDate: hgbPt3.eventDate,
      scorePct: hgbPt3.scorePct,
      passThresholdPct: hgbPt3.passThresholdPct,
      gradingStatus: hgbPt3.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: hgbStreak.unsuccessfulPtEscalation,
      linkedCapaKey: null,
      retentionUntil: hgbPt3.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 6),
      assayId: SEED_IDS.assays.GLU,
      providerName: 'CAP Chemistry',
      eventCode: gluPt1.eventCode,
      eventDate: gluPt1.eventDate,
      scorePct: gluPt1.scorePct,
      passThresholdPct: gluPt1.passThresholdPct,
      gradingStatus: gluPt1.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: gluPt1.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 7),
      assayId: SEED_IDS.assays.K,
      providerName: 'CAP Chemistry',
      eventCode: kPt1.eventCode,
      eventDate: kPt1.eventDate,
      scorePct: kPt1.scorePct,
      passThresholdPct: kPt1.passThresholdPct,
      gradingStatus: kPt1.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: kPt1.retentionUntil,
    },
    {
      id: deterministicUuid('70000000', 8),
      assayId: 'UNEXPECTED_ANTIBODY',
      providerName: 'API Immunohematology',
      eventCode: bbPt1.eventCode,
      eventDate: bbPt1.eventDate,
      scorePct: bbPt1.scorePct,
      passThresholdPct: bbPt1.passThresholdPct,
      gradingStatus: bbPt1.gradingStatus,
      attestationSigned: true,
      unsuccessfulStreakFlag: false,
      linkedCapaKey: null,
      retentionUntil: bbPt1.retentionUntil,
    },
  ];

  // 7. 4 Synthetic CLIA 6-Element Competency Profiles (including QSO-25-10-CLIA POCT RN BSN)
  const compInputs = [
    {
      id: deterministicUuid('90000000', 1),
      staffCode: 'STF-MLS-01',
      staffDisplayName: 'M. Alvarez, MLS(ASCP)',
      roleType: 'MLS' as const,
      assayOrPlatform: 'CHEM-A1 (Cobas-Sim c503)',
      isPoct: false,
      firstTestingDate: '2026-06-15',
      initialTrainingDate: '2026-06-01',
      cycleType: 'YEAR1_6MO' as const,
      el1DirectObs: true,
      el2Reporting: true,
      el3RecordsReview: true,
      el4MaintObs: true,
      el5BlindPt: false,
      el6ProblemSolving: false,
      virtualObsUsed: false,
      assessorQualified: true,
      completedDate: null,
    },
    {
      id: deterministicUuid('90000000', 2),
      staffCode: 'STF-MLS-02',
      staffDisplayName: 'R. Okonkwo, MLS(ASCP)',
      roleType: 'MLS' as const,
      assayOrPlatform: 'HEME-H1 (Sysmex-Sim XN-1000)',
      isPoct: false,
      firstTestingDate: '2024-11-15',
      initialTrainingDate: '2024-11-01',
      cycleType: 'ANNUAL' as const,
      el1DirectObs: true,
      el2Reporting: true,
      el3RecordsReview: true,
      el4MaintObs: false, // Missing Element 4 -> OVERDUE_HOLD
      el5BlindPt: true,
      el6ProblemSolving: true,
      virtualObsUsed: false,
      assessorQualified: true,
      completedDate: null,
      dueDateOverride: '2026-11-15',
    },
    {
      id: deterministicUuid('90000000', 3),
      staffCode: 'STF-SUP-01',
      staffDisplayName: 'Dr. S. Patel, Technical Supervisor',
      roleType: 'TECH_SUPERVISOR' as const,
      assayOrPlatform: 'Core Lab Multi-Platform Oversight',
      isPoct: false,
      firstTestingDate: '2021-03-01',
      initialTrainingDate: '2021-02-10',
      cycleType: 'ANNUAL' as const,
      el1DirectObs: true,
      el2Reporting: true,
      el3RecordsReview: true,
      el4MaintObs: true,
      el5BlindPt: true,
      el6ProblemSolving: true,
      virtualObsUsed: false,
      assessorQualified: true,
      completedDate: '2026-09-15',
      dueDateOverride: '2027-09-15',
    },
    {
      id: deterministicUuid('90000000', 4),
      staffCode: 'STF-POCT-04',
      staffDisplayName: 'K. Chen, RN, BSN',
      roleType: 'POCT_RN_BSN' as const,
      assayOrPlatform: 'POCT-ICU-04 (ICU Ward 4B)',
      isPoct: true,
      firstTestingDate: '2025-05-01',
      initialTrainingDate: '2025-04-18',
      cycleType: 'ANNUAL' as const,
      el1DirectObs: true,
      el2Reporting: true,
      el3RecordsReview: true,
      el4MaintObs: true,
      el5BlindPt: true,
      el6ProblemSolving: true,
      virtualObsUsed: true,
      assessorQualified: true,
      completedDate: '2026-10-10',
      dueDateOverride: '2027-10-10',
    },
  ];

  const staffCompetencies: StaffCompetencyRecord[] = compInputs.map((item) => {
    const evalRes = evaluateStaffCompetency(item, AS_OF_DATE);
    return {
      id: item.id,
      staffCode: item.staffCode,
      staffDisplayName: item.staffDisplayName,
      roleType: item.roleType,
      assayOrPlatform: item.assayOrPlatform,
      isPoct: item.isPoct,
      firstTestingDate: item.firstTestingDate,
      initialTrainingDate: item.initialTrainingDate,
      cycleType: item.cycleType,
      el1DirectObs: item.el1DirectObs,
      el2Reporting: item.el2Reporting,
      el3RecordsReview: item.el3RecordsReview,
      el4MaintObs: item.el4MaintObs,
      el5BlindPt: item.el5BlindPt,
      el6ProblemSolving: item.el6ProblemSolving,
      virtualObsUsed: item.virtualObsUsed,
      assessorQualified: item.assessorQualified,
      dueDate: evalRes.computedDueDate,
      completedDate: item.completedDate,
      authStatus: evalRes.authStatus,
    };
  });

  // 8. Linked Jira CAPA Record + 18 Zero-PHI Opaque Accessions (ACC-2026-0401..0418, ACC-2026-0412 RCV breach)
  const capaRetention = calculateStatutoryRetentionDate('GENERAL_QC_PT_SOP', AS_OF_DATE);

  const capaRecords: CapaRecord[] = [
    {
      id: SEED_IDS.capa.PRIMARY_HBA1C_CAPA,
      jiraIssueKey: params.jiraIssueKey,
      jiraIssueId: params.jiraIssueId,
      sourceType: 'LOT_DRIFT',
      assayId: SEED_IDS.assays.HBA1C,
      triggeringRunId: hba1cRun9Id,
      isoClause: 'ISO 15189:2022 Clauses 6.6 & 8.7',
      cliaCitation: '42 CFR 493.1282 & 42 CFR 493.1291(k)',
      bracketStartTs: '2026-11-29T07:30:00.000Z',
      bracketEndTs: '2026-11-30T07:30:00.000Z',
      aggregateSpecimenCount: 18,
      suspectedFactors: [
        'CLSI EP26-Ed2 cumulative drift on LOT-HBA1C-04 reached +5.86% vs Baseline Lot #1 (exceeds ±4.00% CD despite +1.85% pairwise pass).',
        'HbA1c Run 9 recorded 1_2s warning (L1 = 6.22%, +2.20 SD) four runs after transitioning onto LOT-HBA1C-04.',
        'Bracketed specimen ACC-2026-0412 retested 6.80% -> 6.30% (-7.35%), exceeding HbA1c 95% RCV (±6.41%).',
      ],
      rootCause: null,
      correctiveAction: null,
      repeatQcRunId: null,
      repeatQcVerified: false,
      lookbackCompleted: false,
      reviewerAccountId: null,
      reviewerSignedAt: null,
      confluencePageUrl: null,
      gateReady: false,
      retentionUntil: capaRetention.retainUntilDate,
      version: 1,
      createdAt: '2026-11-30T08:00:00.000Z',
    },
  ];

  // 18 opaque de-identified accessions (ACC-2026-0401 through ACC-2026-0418)
  const accessionFixtures: readonly { token: string; originalValue: number; retestValue: number }[] = [
    { token: 'ACC-2026-0401', originalValue: 5.4, retestValue: 5.3 },
    { token: 'ACC-2026-0402', originalValue: 5.7, retestValue: 5.58 },
    { token: 'ACC-2026-0403', originalValue: 6.1, retestValue: 5.96 },
    { token: 'ACC-2026-0404', originalValue: 7.2, retestValue: 7.04 },
    { token: 'ACC-2026-0405', originalValue: 6.4, retestValue: 6.28 },
    { token: 'ACC-2026-0406', originalValue: 8.1, retestValue: 7.92 },
    { token: 'ACC-2026-0407', originalValue: 5.9, retestValue: 5.8 },
    { token: 'ACC-2026-0408', originalValue: 7.6, retestValue: 7.42 },
    { token: 'ACC-2026-0409', originalValue: 6.3, retestValue: 6.17 },
    { token: 'ACC-2026-0410', originalValue: 9.2, retestValue: 8.98 },
    { token: 'ACC-2026-0411', originalValue: 5.6, retestValue: 5.49 },
    // Flagship RCV Breach: 6.80% -> 6.30% = -7.35%, exceeding HbA1c ±6.41% 95% RCV -> CORRECTED_REPORT_REQUIRED
    { token: 'ACC-2026-0412', originalValue: 6.8, retestValue: 6.3 },
    { token: 'ACC-2026-0413', originalValue: 7.4, retestValue: 7.23 },
    { token: 'ACC-2026-0414', originalValue: 6.0, retestValue: 5.88 },
    { token: 'ACC-2026-0415', originalValue: 8.5, retestValue: 8.31 },
    { token: 'ACC-2026-0416', originalValue: 5.8, retestValue: 5.69 },
    { token: 'ACC-2026-0417', originalValue: 7.9, retestValue: 7.72 },
    { token: 'ACC-2026-0418', originalValue: 6.6, retestValue: 6.45 },
  ];

  const lookbackSpecimens: CapaLookbackSpecimenRecord[] = accessionFixtures.map((fixture, idx) => {
    const evalRes = evaluateLookbackAccession({
      accessionToken: fixture.token,
      originalValue: fixture.originalValue,
      retestValue: fixture.retestValue,
      cvAPct: 1.67,
      cvIPct: 1.6,
      method: 'SYMMETRIC',
    });
    return {
      id: deterministicUuid('b0000000', idx + 1),
      capaId: SEED_IDS.capa.PRIMARY_HBA1C_CAPA,
      accessionToken: evalRes.accessionToken,
      originalValue: evalRes.originalValue,
      retestValue: evalRes.retestValue,
      pctShift: evalRes.pctShift,
      rcvThresholdPct: evalRes.rcvThresholdPct,
      exceedsRcv: evalRes.exceedsRcv,
      disposition: evalRes.disposition,
      clinicianNotifiedAt: evalRes.clinicianNotifiedAt,
    };
  });

  // 9. 12 Genesis-Chained SHA-256 Audit Ledger Rows
  const auditBlueprint: readonly {
    eventTs: string;
    eventType: string;
    entityRef: string;
    payload: Record<string, unknown>;
  }[] = [
    {
      eventTs: '2026-10-01T07:00:00.000Z',
      eventType: 'SCHEMA_MIGRATIONS_VERIFIED',
      entityRef: 'schema:v012',
      payload: { schemaVersion: 'v012', tableCount: 12, zeroPhiEnforced: true },
    },
    {
      eventTs: '2026-10-01T07:05:00.000Z',
      eventType: 'ASSAY_CATALOG_SEEDED',
      entityRef: 'lab_assays',
      payload: { assayCount: assays.length, goalPack: 'CLIA_2025', poctDevice: 'POCT-ICU-04' },
    },
    {
      eventTs: '2026-10-01T07:10:00.000Z',
      eventType: 'CONTROL_LIMITS_APPROVED',
      entityRef: 'HBA1C:LAB_20PT',
      payload: { l1Mean: 6.0, l1Sd: 0.1, l2Mean: 9.5, l2Sd: 0.16, approvedBy: SYNTHETIC_REVIEWER_ID },
    },
    {
      eventTs: '2026-10-12T10:05:00.000Z',
      eventType: 'EP26_VERIFICATION_LOGGED',
      entityRef: 'LOT-HBA1C-02',
      payload: { pairwiseBiasPct: ep26Study12.meanPairwiseBiasPct, cumulativeDriftPct: ep26Study12.cumulativeDriftPct, verdict: ep26Study12.verdict },
    },
    {
      eventTs: '2026-11-02T10:05:00.000Z',
      eventType: 'EP26_VERIFICATION_LOGGED',
      entityRef: 'LOT-HBA1C-03',
      payload: { pairwiseBiasPct: ep26Study23.meanPairwiseBiasPct, cumulativeDriftPct: ep26Study23.cumulativeDriftPct, verdict: ep26Study23.verdict },
    },
    {
      eventTs: '2026-11-10T14:00:00.000Z',
      eventType: 'CLIA_PT_STREAK_ESCALATED',
      entityRef: 'HGB:CAP-HEME-2026-C',
      payload: { unsatisfactoryInLast3: hgbStreak.unsatisfactoryInLast3, citation: '42 CFR Part 493 Subpart H' },
    },
    {
      eventTs: '2026-11-16T08:00:00.000Z',
      eventType: 'COMPETENCY_HOLD_APPLIED',
      entityRef: 'STF-MLS-02',
      payload: { missingElement: 'EL4_MAINTENANCE_FUNCTION_CHECKS', authStatus: 'OVERDUE_HOLD' },
    },
    {
      eventTs: '2026-11-26T09:35:00.000Z',
      eventType: 'EP26_CUMULATIVE_DRIFT_ALERT',
      entityRef: 'LOT-HBA1C-04',
      payload: {
        pairwiseBiasPct: ep26Study34.meanPairwiseBiasPct,
        cumulativeDriftPct: ep26Study34.cumulativeDriftPct,
        criticalDiffPct: ep26Study34.limits.criticalDiffPct,
        verdict: ep26Study34.verdict,
      },
    },
    {
      eventTs: '2026-11-30T07:31:00.000Z',
      eventType: 'QC_WARNING_RECORDED',
      entityRef: 'HBA1C:RUN-9',
      payload: { l1Value: 6.22, l1Z: 2.2, l2Value: 9.69, l2Z: 1.1875, warningRule: '1_2s' },
    },
    {
      eventTs: '2026-11-30T08:01:00.000Z',
      eventType: 'CAPA_OPENED',
      entityRef: params.jiraIssueKey,
      payload: { sourceType: 'LOT_DRIFT', assayCode: 'HBA1C', aggregateSpecimenCount: 18 },
    },
    {
      eventTs: '2026-11-30T09:15:00.000Z',
      eventType: 'RCV_LOOKBACK_BREACH_FLAGGED',
      entityRef: 'ACC-2026-0412',
      payload: { originalValue: 6.8, retestValue: 6.3, pctShift: -7.35, rcvThresholdPct: 6.41, disposition: 'CORRECTED_REPORT_REQUIRED' },
    },
    {
      eventTs: '2026-12-01T06:16:00.000Z',
      eventType: 'COLD_CHAIN_EXCURSION_QUARANTINE',
      entityRef: 'FRIDGE-CHEM-02',
      payload: { recordedMaxC: 10.4, maxLimitC: 8.0, quarantinedLots: ['LOT-GLU-26B', 'LOT-AST-26C'] },
    },
  ];

  const auditEntries: AuditLedgerEntry[] = [];
  let prevHash = GENESIS_HASH;
  auditBlueprint.forEach((item, idx) => {
    const entry = createAuditLedgerEntry(
      {
        seqNo: idx + 1,
        eventId: deterministicUuid('c0000000', idx + 1),
        eventTs: normalizeSecondPrecisionIso(item.eventTs),
        actorAccountId: actor,
        eventType: item.eventType,
        entityRef: item.entityRef,
        payload: item.payload,
      },
      prevHash,
    );
    auditEntries.push(entry);
    prevHash = entry.entryHash;
  });

  const verification = verifyAuditChain(auditEntries);
  if (!verification.intact || verification.verifiedCount !== 12) {
    throw new Error(`Seed audit chain verification failed: ${verification.reason}`);
  }

  return {
    assays,
    controlLots,
    limitVersions,
    reagentLots,
    ltlvStudies,
    qcRuns,
    ptEvents,
    envLogs,
    staffCompetencies,
    capaRecords,
    lookbackSpecimens,
    auditEntries,
  };
}

export async function getSeedStatus(): Promise<SeedStatusRecord | null> {
  const status = await kvs.get<SeedStatusRecord>(SEED_STATUS_KEY);
  return status ?? null;
}

async function acquireSeedLock(actorAccountId: string): Promise<boolean> {
  const existing = await kvs.get<SeedLockValue>(SEED_LOCK_KEY);
  if (existing && existing.acquiredAt) {
    const ageMs = Date.now() - Date.parse(existing.acquiredAt);
    if (!Number.isNaN(ageMs) && ageMs < LOCK_TTL_MS) {
      return false;
    }
  }
  await kvs.set(SEED_LOCK_KEY, {
    acquiredAt: new Date().toISOString(),
    actorAccountId,
  } satisfies SeedLockValue);
  return true;
}

async function releaseSeedLock(): Promise<void> {
  await kvs.delete(SEED_LOCK_KEY);
}

/**
 * Attempts to create the flagship linked Jira CAPA issue for the demo cohort.
 * Call interactively with `authMode: 'asUser'` from UI resolvers so private or
 * team-managed Jira projects owned by the signed-in user are accessible.
 */
export async function createSeedDemoCapaIssue(options: {
  projectKey?: string;
  authMode?: JiraAuthMode;
} = {}): Promise<PreCreatedJiraIssue | null> {
  const authMode = options.authMode ?? 'asApp';
  const targetProjectKey =
    options.projectKey?.trim() || (await findDefaultProjectKey({ authMode }));
  if (!targetProjectKey) {
    return null;
  }
  try {
    const created = await createCapaIssue(
      {
        projectKey: targetProjectKey,
        assayCode: 'HBA1C',
        sourceType: 'LOT_DRIFT',
        summary:
          '[LabVigil CAPA] HbA1c LOT-HBA1C-04 Cumulative EP26 Drift (+5.86%) & Run 9 Warning Review',
        isoClause: 'ISO 15189:2022 Clauses 6.6 & 8.7',
        cliaCitation: '42 CFR 493.1282 & 42 CFR 493.1291(k)',
        bracketSummary:
          '18 de-identified bracketed accessions (ACC-2026-0401..ACC-2026-0418); ACC-2026-0412 exceeds HbA1c 95% RCV (-7.35% vs ±6.41%).',
        contributingClues: [
          'LOT-HBA1C-04 passed pairwise CLSI EP26 (+1.85% <= ±2.40% RL) but compounded to +5.86% cumulative drift vs Baseline Lot #1 (> ±4.00% CD).',
          'HbA1c Run 9 logged 1_2s warning (L1 = 6.22%, +2.20 SD; L2 = 9.69%, +1.19 SD) following transition onto LOT-HBA1C-04.',
        ],
        labels: ['ep26-cumulative-drift', 'clia-2025'],
      },
      { authMode },
    );
    return {
      issueKey: created.issueKey,
      issueId: created.issueId,
    };
  } catch (error) {
    console.warn(
      `[LabVigil][Seeder] Jira CAPA issue creation unavailable via ${authMode}:`,
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * Idempotent synthetic demo seeder intended for execution inside `async-worker-fn`
 * (`@forge/events` v2+ `event.body`). Completes in ~12 batch SQL statements (< 10 seconds).
 */
export async function seedDemoData(options: SeedDemoOptions = {}): Promise<SeedDemoResult> {
  const startedAt = Date.now();
  const actorAccountId = options.actorAccountId || SYNTHETIC_OPERATOR_ID;

  await ensureSchemaReady();

  if (!options.force) {
    const existingStatus = await getSeedStatus();
    if (existingStatus?.seeded) {
      const assayCount = await countTableRows('lab_assays');
      if (assayCount >= ASSAY_SPECS.length) {
        return {
          ...existingStatus,
          status: 'ALREADY_SEEDED',
          durationMs: Date.now() - startedAt,
        };
      }
    }
  }

  const lockAcquired = await acquireSeedLock(actorAccountId);
  if (!lockAcquired) {
    const fallbackStatus = await getSeedStatus();
    return {
      status: 'IN_PROGRESS',
      seeded: fallbackStatus?.seeded ?? false,
      datasetVersion: SEED_DATASET_VERSION,
      seededAt: fallbackStatus?.seededAt ?? new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      jiraIssueKey: fallbackStatus?.jiraIssueKey ?? 'PENDING',
      jiraIssueId: fallbackStatus?.jiraIssueId ?? 'PENDING',
      jiraIssueCreated: fallbackStatus?.jiraIssueCreated ?? false,
      auditChainStatus: fallbackStatus?.auditChainStatus ?? 'EMPTY',
      counts: fallbackStatus?.counts ?? {
        lab_assays: 0,
        qc_control_lots: 0,
        qc_control_limit_versions: 0,
        qc_runs: 0,
        reagent_lots: 0,
        reagent_ltlv_studies: 0,
        pt_events: 0,
        env_sensors_logs: 0,
        staff_competencies: 0,
        capa_records: 0,
        capa_lookback_specimens: 0,
        audit_ledger: 0,
      },
    };
  }

  try {
    // 1. Clean any prior demo/partial state before batch inserting
    await truncateAllTables();

    if (options.cohort === 'COHORT_B') {
      const ds = buildCohortBDataset({ actorAccountId });
      const counts = await persistCohortBDataset(ds);
      const chainCheck = verifyAuditChain(ds.auditEntries);
      const statusRecord: SeedStatusRecord = {
        seeded: true,
        cohort: 'COHORT_B',
        datasetVersion: `${SEED_DATASET_VERSION}-cohort-b`,
        seededAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        jiraIssueKey: 'TKT-0001',
        jiraIssueId: 'tkt-b-alt-001',
        jiraIssueCreated: false,
        auditChainStatus: chainCheck.status,
        counts,
      };
      await kvs.set(SEED_STATUS_KEY, statusRecord);
      return { ...statusRecord, status: 'SEEDED' };
    }

    const result = await seedCohortAData(options, startedAt, actorAccountId);
    return result;
  } finally {
    await releaseSeedLock();
  }
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function addDaysIso(baseIso: string, deltaDays: number): string {
  const d = new Date(baseIso);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return normalizeSecondPrecisionIso(d.toISOString());
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
}

export interface CohortBDataset {
  labId: string;
  labRow: readonly SqlPrimitive[];
  platformAdmins: Array<readonly SqlPrimitive[]>;
  memberships: Array<readonly SqlPrimitive[]>;
  departments: Array<readonly SqlPrimitive[]>;
  instruments: Array<readonly SqlPrimitive[]>;
  instrumentSlots: Array<readonly SqlPrimitive[]>;
  analytes: Array<readonly SqlPrimitive[]>;
  testPanels: Array<readonly SqlPrimitive[]>;
  panelAnalytes: Array<readonly SqlPrimitive[]>;
  labAssays: Array<readonly SqlPrimitive[]>;
  controlLots: Array<readonly SqlPrimitive[]>;
  limitVersions: Array<readonly SqlPrimitive[]>;
  reagentLots: Array<readonly SqlPrimitive[]>;
  inventoryProducts: Array<readonly SqlPrimitive[]>;
  productAssays: Array<readonly SqlPrimitive[]>;
  inventoryLots: Array<readonly SqlPrimitive[]>;
  stockLedger: Array<readonly SqlPrimitive[]>;
  stockAlerts: Array<readonly SqlPrimitive[]>;
  calibrations: Array<readonly SqlPrimitive[]>;
  qcEvents: Array<readonly SqlPrimitive[]>;
  qcRuns: Array<readonly SqlPrimitive[]>;
  qcValues: Array<readonly SqlPrimitive[]>;
  weeklyReviews: Array<readonly SqlPrimitive[]>;
  tickets: Array<readonly SqlPrimitive[]>;
  auditEntries: AuditLedgerEntry[];
  storyInvestigations: {
    reagentShiftAlt: InvestigationResult;
    controlDeteriorationAlp: InvestigationResult;
    badCalibrationChol: InvestigationResult;
  };
}

/**
 * Pure deterministic Cohort B builder:
 * Demo Diagnostics Lab (Selectra ProM + AutoBio AutoLumo A2000),
 * all 8 staff roles, 60 days of QC runs with 3 planted diagnostic stories,
 * 1 reagent lot at 8% remaining, 1 lot expiring in 12 days,
 * 1 signed weekly review, 1 pending weekly review, 1 open escalation ticket,
 * 1 unacknowledged low-stock alert, and a verified SHA-256 audit chain.
 */
export function buildCohortBDataset(params: {
  actorAccountId: string;
  referenceIso?: string;
}): CohortBDataset {
  const actor = params.actorAccountId || 'staff-director-01';
  const refIso = normalizeSecondPrecisionIso(params.referenceIso ?? '2026-12-01T08:00:00Z');
  const refSql = toMySqlDateTime(refIso);
  const labId = COHORT_B_LAB_ID;
  const rand = createMulberry32(20261201);

  const labRow: readonly SqlPrimitive[] = [
    labId,
    'Demo Diagnostics Lab',
    'demo-diagnostics-lab',
    'DDL-001',
    'ACC-ISO-2026-B',
    'ISO 15189:2022',
    'NG',
    'Africa/Lagos',
    'Clinical Diagnostic',
    JSON.stringify(['Chemical Pathology', 'Immunoassay']),
    JSON.stringify(DEFAULT_LAB_SETTINGS),
    JSON.stringify({ completedSteps: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], lastStep: 10 }),
    'live',
    'standard',
    0,
    refSql,
    1,
    refSql,
    actor,
    refSql,
  ];

  const platformAdmins: Array<readonly SqlPrimitive[]> = [
    ['pa-cohort-b-actor', actor, 'Platform Admin', 1, refSql, actor],
  ];

  const roleSpecs = [
    { id: 'mem-b-dir', userId: 'staff-director-01', name: 'Lab Director', role: 'director', dept: 'Leadership' },
    { id: 'mem-b-dep', userId: 'staff-deputy-01', name: 'Deputy Director', role: 'deputy_director', dept: 'Leadership' },
    { id: 'mem-b-qm', userId: 'staff-qm-01', name: 'Quality Manager', role: 'quality_manager', dept: 'Quality' },
    { id: 'mem-b-sr', userId: 'staff-srsci-01', name: 'Senior Scientist Bench A', role: 'senior_scientist', dept: 'Chemical Pathology' },
    { id: 'mem-b-sci', userId: 'staff-sci-01', name: 'Medical Lab Scientist', role: 'scientist', dept: 'Chemical Pathology' },
    { id: 'mem-b-new', userId: 'staff-intern-01', name: 'New Scientist Intern', role: 'new_scientist', dept: 'Chemical Pathology' },
    { id: 'mem-b-tech', userId: 'staff-tech-01', name: 'Lab Technician', role: 'technician', dept: 'Chemical Pathology' },
    { id: 'mem-b-inv', userId: 'staff-inv-01', name: 'Inventory Officer', role: 'inventory_officer', dept: 'Stores' },
  ];
  const memberships: Array<readonly SqlPrimitive[]> = roleSpecs.map((r) => [
    r.id, labId, r.userId, r.name, r.role.replace(/_/g, ' '), r.dept, r.role, 'active',
    JSON.stringify(['Chemical Pathology', 'Immunoassay']),
    JSON.stringify(['inst-selectra-prom', 'inst-autobio-a2000']),
    JSON.stringify({}),
    actor, 1, refSql, actor, refSql,
  ]);
  if (!roleSpecs.some((r) => r.userId === actor)) {
    memberships.push([
      'mem-b-actor', labId, actor, 'Workspace Director', 'director', 'Leadership', 'director', 'active',
      JSON.stringify(['Chemical Pathology', 'Immunoassay']),
      JSON.stringify(['inst-selectra-prom', 'inst-autobio-a2000']),
      JSON.stringify({}),
      actor, 1, refSql, actor, refSql,
    ]);
  }

  const departments: Array<readonly SqlPrimitive[]> = [
    ['dept-b-chem', labId, 'CHEM_PATH', 'Chemical Pathology', 1, refSql, actor],
    ['dept-b-immuno', labId, 'IMMUNO', 'Immunoassay', 1, refSql, actor],
  ];

  const instruments: Array<readonly SqlPrimitive[]> = [
    ['inst-selectra-prom', labId, 'Selectra ProM', 'SEL-01', 'ELITechGroup', 'Selectra ProM', 'SN-SEL-2601', 'chemistry', 'Chemical Pathology', 'Main Bench A', JSON.stringify([1, 2, 3, 4, 5, 6]), 'active', 1, refSql, actor, refSql],
    ['inst-autobio-a2000', labId, 'AutoBio AutoLumo A2000', 'BIO-01', 'Autobio Diagnostics', 'AutoLumo A2000 Plus', 'SN-BIO-2601', 'immunoassay', 'Immunoassay', 'Immunoassay Bench B', JSON.stringify([1, 2, 3, 4, 5, 6]), 'active', 1, refSql, actor, refSql],
  ];

  const instrumentSlots: Array<readonly SqlPrimitive[]> = [
    ['slot-sel-am', labId, 'inst-selectra-prom', 'Morning 08:00', '08:00', 60, 'daily', 1, refSql, actor],
    ['slot-sel-pm', labId, 'inst-selectra-prom', 'Afternoon 14:00', '14:00', 60, 'daily', 1, refSql, actor],
    ['slot-bio-am', labId, 'inst-autobio-a2000', 'Morning 08:30', '08:30', 60, 'daily', 1, refSql, actor],
  ];

  const analyteDefs = [
    { id: 'an-alt', code: 'ALT', name: 'Alanine Aminotransferase', unit: 'U/L', dept: 'Chemical Pathology', calc: 0, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 42, sd1: 2.0, mean2: 140, sd2: 5.0, tea: 15 },
    { id: 'an-ast', code: 'AST', name: 'Aspartate Aminotransferase', unit: 'U/L', dept: 'Chemical Pathology', calc: 0, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 38, sd1: 1.8, mean2: 155, sd2: 5.2, tea: 15 },
    { id: 'an-alp', code: 'ALP', name: 'Alkaline Phosphatase', unit: 'U/L', dept: 'Chemical Pathology', calc: 0, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 85, sd1: 4.0, mean2: 260, sd2: 10.0, tea: 20 },
    { id: 'an-tbil', code: 'TBIL', name: 'Total Bilirubin', unit: 'umol/L', dept: 'Chemical Pathology', calc: 0, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 14, sd1: 0.7, mean2: 68, sd2: 2.8, tea: 20 },
    { id: 'an-alb', code: 'ALB', name: 'Albumin', unit: 'g/L', dept: 'Chemical Pathology', calc: 0, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 40, sd1: 1.1, mean2: 26, sd2: 0.8, tea: 8 },
    { id: 'an-glob', code: 'GLOB', name: 'Globulin (Calculated)', unit: 'g/L', dept: 'Chemical Pathology', calc: 1, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 0, sd1: 0, mean2: 0, sd2: 0, tea: 0 },
    { id: 'an-ag', code: 'AG_RATIO', name: 'A/G Ratio (Calculated)', unit: 'ratio', dept: 'Chemical Pathology', calc: 1, panel: 'LFT', inst: 'inst-selectra-prom', mean1: 0, sd1: 0, mean2: 0, sd2: 0, tea: 0 },
    { id: 'an-chol', code: 'CHOL', name: 'Total Cholesterol', unit: 'mmol/L', dept: 'Chemical Pathology', calc: 0, panel: 'FLP', inst: 'inst-selectra-prom', mean1: 4.1, sd1: 0.12, mean2: 6.8, sd2: 0.2, tea: 10 },
    { id: 'an-tg', code: 'TG', name: 'Triglycerides', unit: 'mmol/L', dept: 'Chemical Pathology', calc: 0, panel: 'FLP', inst: 'inst-selectra-prom', mean1: 1.1, sd1: 0.05, mean2: 2.9, sd2: 0.12, tea: 15 },
    { id: 'an-hdl', code: 'HDL', name: 'HDL Cholesterol', unit: 'mmol/L', dept: 'Chemical Pathology', calc: 0, panel: 'FLP', inst: 'inst-selectra-prom', mean1: 1.0, sd1: 0.05, mean2: 2.1, sd2: 0.09, tea: 20 },
    { id: 'an-ldl', code: 'LDL', name: 'Calculated LDL (Friedewald)', unit: 'mmol/L', dept: 'Chemical Pathology', calc: 1, panel: 'FLP', inst: 'inst-selectra-prom', mean1: 0, sd1: 0, mean2: 0, sd2: 0, tea: 0 },
    { id: 'an-tsh', code: 'TSH', name: 'Thyroid-Stimulating Hormone', unit: 'mIU/L', dept: 'Immunoassay', calc: 0, panel: 'THYROID', inst: 'inst-autobio-a2000', mean1: 1.2, sd1: 0.06, mean2: 14.0, sd2: 0.55, tea: 15 },
    { id: 'an-ft4', code: 'FT4', name: 'Free Thyroxine', unit: 'pmol/L', dept: 'Immunoassay', calc: 0, panel: 'THYROID', inst: 'inst-autobio-a2000', mean1: 14.0, sd1: 0.65, mean2: 34.0, sd2: 1.4, tea: 15 },
    { id: 'an-ft3', code: 'FT3', name: 'Free Triiodothyronine', unit: 'pmol/L', dept: 'Immunoassay', calc: 0, panel: 'THYROID', inst: 'inst-autobio-a2000', mean1: 4.4, sd1: 0.2, mean2: 11.5, sd2: 0.5, tea: 15 },
  ];

  const analytes: Array<readonly SqlPrimitive[]> = analyteDefs.map((a) => [
    a.id, labId, a.code, a.name, a.unit, a.dept, a.calc, refSql, actor,
  ]);
  const testPanels: Array<readonly SqlPrimitive[]> = [
    ['panel-b-lft', labId, 'inst-selectra-prom', 'LFT', 'Liver Function Test', 'Chemical Pathology', refSql, actor],
    ['panel-b-flp', labId, 'inst-selectra-prom', 'FLP', 'Fasting Lipid Profile', 'Chemical Pathology', refSql, actor],
    ['panel-b-thyroid', labId, 'inst-autobio-a2000', 'THYROID', 'Thyroid Function Panel', 'Immunoassay', refSql, actor],
  ];
  const panelMap: Record<string, string> = { LFT: 'panel-b-lft', FLP: 'panel-b-flp', THYROID: 'panel-b-thyroid' };
  const panelAnalytes: Array<readonly SqlPrimitive[]> = analyteDefs.map((a, idx) => [
    `pa-b-${idx + 1}`, labId, panelMap[a.panel]!, a.id, idx + 1,
  ]);

  const routineAssays = analyteDefs.filter((a) => a.calc === 0);
  const labAssays: Array<readonly SqlPrimitive[]> = [];
  const controlLots: Array<readonly SqlPrimitive[]> = [];
  const limitVersions: Array<readonly SqlPrimitive[]> = [];
  const reagentLots: Array<readonly SqlPrimitive[]> = [];
  const inventoryProducts: Array<readonly SqlPrimitive[]> = [];
  const productAssays: Array<readonly SqlPrimitive[]> = [];
  const inventoryLots: Array<readonly SqlPrimitive[]> = [];
  const stockLedger: Array<readonly SqlPrimitive[]> = [];
  const stockAlerts: Array<readonly SqlPrimitive[]> = [];
  const calibrations: Array<readonly SqlPrimitive[]> = [];
  const qcEvents: Array<readonly SqlPrimitive[]> = [];
  const qcRuns: Array<readonly SqlPrimitive[]> = [];
  const qcValues: Array<readonly SqlPrimitive[]> = [];

  const ctlL2OpenedIso = addDaysIso(refIso, -35);
  const ctlL2OpenExpDate = dateOnly(addDaysIso(refIso, -5));
  const lot12DayExpDate = dateOnly(addDaysIso(refIso, 12));
  const farExpDate = dateOnly(addDaysIso(refIso, 240));
  const day52Iso = addDaysIso(refIso, -8);
  const day55Iso = addDaysIso(refIso, -5);

  const sharedCtlL1Id = 'ctl-selectra-l1';
  const sharedCtlL2Id = 'ctl-selectra-l2';
  const sharedCtlImmunoL1 = 'ctl-autobio-l1';
  const sharedCtlImmunoL2 = 'ctl-autobio-l2';

  // Control & calibrator products
  inventoryProducts.push(
    ['prod-b-ctl-chem', labId, 'control', 'Selectra Multi-Level Control', 'ELITechGroup', 'CTL-SEL-MULTI', JSON.stringify(['inst-selectra-prom']), '2-8°C', 'FRIDGE-1', 100, 'tests', 30, 20, 25, 10, 7, 'ELITech', 2, 85, 'USD', 'active', refSql, actor, refSql],
    ['prod-b-cal-chem', labId, 'calibrator', 'Selectra Multi-Calibrator', 'ELITechGroup', 'CAL-SEL-01', JSON.stringify(['inst-selectra-prom']), '2-8°C', 'FRIDGE-1', 50, 'tests', 30, 10, 25, 10, 7, 'ELITech', 1, 120, 'USD', 'active', refSql, actor, refSql],
  );
  inventoryLots.push(
    ['invlot-b-ctl-l2', labId, 'prod-b-ctl-chem', 'control', 'SEL-CTL-L2-OLD', 'ELITech', toMySqlDateTime(addDaysIso(refIso, -90)), 'staff-tech-01', 1, 100, farExpDate, toMySqlDateTime(ctlL2OpenedIso), toMySqlDateTime(ctlL2OpenedIso), 30, ctlL2OpenExpDate, 'Bench Fridge 1', 'FRIDGE-1', 'inst-selectra-prom', 'in_use', 'staff-sci-01', toMySqlDateTime(addDaysIso(refIso, -85)), '[]', 1, refSql, actor, refSql],
    ['invlot-b-cal-01', labId, 'prod-b-cal-chem', 'calibrator', 'CAL-SEL-26-02', 'ELITech', toMySqlDateTime(addDaysIso(refIso, -20)), 'staff-tech-01', 1, 50, farExpDate, toMySqlDateTime(addDaysIso(refIso, -10)), toMySqlDateTime(addDaysIso(refIso, -10)), 30, dateOnly(addDaysIso(refIso, 20)), 'Bench Fridge 1', 'FRIDGE-1', 'inst-selectra-prom', 'in_use', 'staff-sci-01', toMySqlDateTime(addDaysIso(refIso, -18)), '[]', 1, refSql, actor, refSql],
  );
  stockLedger.push(
    ['sl-b-ctl-l2-in', labId, 'invlot-b-ctl-l2', toMySqlDateTime(addDaysIso(refIso, -90)), 'receive', 100, 'lot_receive', 'invlot-b-ctl-l2', 'staff-tech-01', 'Initial receive', null, refSql],
    ['sl-b-cal-in', labId, 'invlot-b-cal-01', toMySqlDateTime(addDaysIso(refIso, -20)), 'receive', 50, 'lot_receive', 'invlot-b-cal-01', 'staff-tech-01', 'Initial receive', null, refSql],
  );

  let runCounter = 0;
  let evtCounter = 0;
  let valCounter = 0;

  routineAssays.forEach((a, idx) => {
    const assayId = `assay-b-${a.code.toLowerCase()}`;
    const prodId = `prod-b-${a.code.toLowerCase()}`;
    const lotOldId = `invlot-b-${a.code.toLowerCase()}-1`;
    const lotNewId = `invlot-b-${a.code.toLowerCase()}-2`;
    const isAltOrAst = a.code === 'ALT' || a.code === 'AST';
    const isStory2 = a.code === 'ALP' || a.code === 'TBIL' || a.code === 'ALB';
    const isChol = a.code === 'CHOL';
    const lockStatus = isAltOrAst || isStory2 || isChol ? 'OUT_OF_CONTROL' : 'IN_CONTROL';

    labAssays.push([
      assayId, a.code, a.name, a.dept,
      a.inst === 'inst-selectra-prom' ? 'Selectra ProM' : 'AutoBio AutoLumo A2000',
      0, null, 'CLIA_2025', a.tea, 0.5, 2.5, 5.0, 4.2, 0.9,
      'CLASSIC_MULTIRULE', JSON.stringify(['1_2s', '1_3s', 'R_4s', '2_2s', '4_1s', '10_x']),
      'v1', 2, 0, lockStatus, 1, refSql,
      labId, a.inst, a.id, 'Photometric/CLIA', 'Automated Chemistry', a.unit, 2, null, null, 30, 28, null, prodId, 'prod-b-cal-chem',
      lockStatus === 'IN_CONTROL' ? 'RELEASED' : 'HOLD_QC_FAILURE', 1,
    ]);

    const ctlL1Id = a.inst === 'inst-selectra-prom' ? sharedCtlL1Id : sharedCtlImmunoL1;
    const ctlL2Id = a.inst === 'inst-selectra-prom' ? sharedCtlL2Id : sharedCtlImmunoL2;
    controlLots.push(
      [`cl-b-${idx}-1`, assayId, 'Multi-Level Control L1', 'ELITechGroup', 1, ctlL1Id, '2026-09-01', farExpDate, toMySqlDateTime(addDaysIso(refIso, -90)), null, 1, labId, toMySqlDateTime(addDaysIso(refIso, -10)), toMySqlDateTime(addDaysIso(refIso, -10)), 30, dateOnly(addDaysIso(refIso, 20)), 'in_use'],
      [`cl-b-${idx}-2`, assayId, 'Multi-Level Control L2', 'ELITechGroup', 2, ctlL2Id, '2026-09-01', farExpDate, toMySqlDateTime(addDaysIso(refIso, -90)), null, 1, labId, toMySqlDateTime(ctlL2OpenedIso), toMySqlDateTime(ctlL2OpenedIso), 30, ctlL2OpenExpDate, 'in_use'],
    );
    const lim1Id = `lim-b-${idx}-1`;
    const lim2Id = `lim-b-${idx}-2`;
    limitVersions.push(
      [lim1Id, `cl-b-${idx}-1`, assayId, 1, a.mean1, a.sd1, 'LAB_20PT', 20, toMySqlDateTime(addDaysIso(refIso, -90)), null, 'staff-srsci-01', toMySqlDateTime(addDaysIso(refIso, -88)), labId, 'lab_established', '20pt', 20, 'staff-srsci-01', 'Initial baseline'],
      [lim2Id, `cl-b-${idx}-2`, assayId, 2, a.mean2, a.sd2, 'LAB_20PT', 20, toMySqlDateTime(addDaysIso(refIso, -90)), null, 'staff-srsci-01', toMySqlDateTime(addDaysIso(refIso, -88)), labId, 'lab_established', '20pt', 20, 'staff-srsci-01', 'Initial baseline'],
    );

    reagentLots.push(
      [`rlot-b-${a.code.toLowerCase()}-1`, assayId, `LOT-${a.code}-OLD`, 'ELITechGroup', 1, 'FRIDGE-1', toMySqlDateTime(addDaysIso(refIso, -70)), isAltOrAst ? toMySqlDateTime(day52Iso) : null, farExpDate, isAltOrAst ? 'RETIRED' : 'ACTIVE', 0, 0, labId, toMySqlDateTime(addDaysIso(refIso, -70)), toMySqlDateTime(addDaysIso(refIso, -70)), 28, dateOnly(addDaysIso(refIso, 15))],
    );
    if (isAltOrAst) {
      reagentLots.push(
        [`rlot-b-${a.code.toLowerCase()}-2`, assayId, 'LOT-LFT-SHIFT-26', 'ELITechGroup', 2, 'FRIDGE-1', toMySqlDateTime(day52Iso), null, farExpDate, 'ACTIVE', 2.4, 2.4, labId, toMySqlDateTime(day52Iso), toMySqlDateTime(day52Iso), 28, dateOnly(addDaysIso(refIso, 20))],
      );
    }

    inventoryProducts.push([
      prodId, labId, 'reagent', `${a.code} Reagent Kit`, a.inst === 'inst-selectra-prom' ? 'ELITechGroup' : 'Autobio', `RG-${a.code}-500`,
      JSON.stringify([a.inst]), '2-8°C', 'FRIDGE-1', 500, 'tests', 28, 125, 25, 10, 7, 'Regional Diagnostics Supply', 2, 45, 'USD', 'active', refSql, actor, refSql,
    ]);
    productAssays.push([`passay-b-${idx}`, labId, prodId, assayId, 1, 2]);

    const expDateForOld = a.code === 'TBIL' ? lot12DayExpDate : farExpDate;
    inventoryLots.push([
      lotOldId, labId, prodId, 'reagent', `RG-${a.code}-2601`, 'Regional Diagnostics Supply',
      toMySqlDateTime(addDaysIso(refIso, -70)), 'staff-tech-01', 1, 500, expDateForOld,
      toMySqlDateTime(addDaysIso(refIso, -60)), toMySqlDateTime(addDaysIso(refIso, -60)), 28, dateOnly(addDaysIso(refIso, 20)),
      'Reagent Carousel A', 'FRIDGE-1', a.inst, 'in_use', 'staff-sci-01', toMySqlDateTime(addDaysIso(refIso, -68)), '[]', 1, refSql, actor, refSql,
    ]);
    stockLedger.push([
      `sl-b-${a.code.toLowerCase()}-in`, labId, lotOldId, toMySqlDateTime(addDaysIso(refIso, -70)), 'receive', 500, 'lot_receive', lotOldId, 'staff-tech-01', 'Initial receive', null, refSql,
    ]);
    if (a.code === 'ALP') {
      // Exactly 8% remaining (500 received - 460 used = 40 remaining)
      stockLedger.push([
        'sl-b-alp-use', labId, lotOldId, toMySqlDateTime(addDaysIso(refIso, -1)), 'patient_tally', -460, 'tally', 'alp-60d-tally', 'staff-sci-01', '60-day cumulative usage', null, refSql,
      ]);
      stockAlerts.push([
        'sa-b-alp-low', labId, lotOldId, 'low_stock_critical', 'critical', 'pct_10', 'ALP reagent lot RG-ALP-2601 is at 8% remaining (40/500 tests).', null, null, 1, refSql,
      ]);
    } else if (a.code === 'TBIL') {
      stockAlerts.push([
        'sa-b-tbil-exp', labId, lotOldId, 'lot_expiring_14d', 'high', 'exp_14d', `TBIL reagent lot RG-TBIL-2601 expires in 12 days (${lot12DayExpDate}).`, null, null, 0, refSql,
      ]);
    } else {
      stockLedger.push([
        `sl-b-${a.code.toLowerCase()}-use`, labId, lotOldId, toMySqlDateTime(addDaysIso(refIso, -2)), 'qc_use', -120, 'qc_batch', `b-${a.code}-60d`, 'staff-sci-01', '60-day QC usage', null, refSql,
      ]);
    }
    if (isAltOrAst) {
      inventoryLots.push([
        lotNewId, labId, prodId, 'reagent', 'LOT-LFT-SHIFT-26', 'Regional Diagnostics Supply',
        toMySqlDateTime(day52Iso), 'staff-tech-01', 1, 500, farExpDate,
        toMySqlDateTime(day52Iso), toMySqlDateTime(day52Iso), 28, dateOnly(addDaysIso(refIso, 20)),
        'Reagent Carousel A', 'FRIDGE-1', a.inst, 'in_use', 'staff-sci-01', toMySqlDateTime(day52Iso), '[]', 1, refSql, actor, refSql,
      ]);
      stockLedger.push([
        `sl-b-${a.code.toLowerCase()}-new-in`, labId, lotNewId, toMySqlDateTime(day52Iso), 'receive', 500, 'lot_receive', lotNewId, 'staff-tech-01', 'New lot opened Day 52', null, refSql,
      ]);
    }

    // Calibrations (Story 3: CHOL failed calibration on Day 55)
    calibrations.push([
      `cal-b-${a.code.toLowerCase()}`, labId, assayId, a.inst, 'invlot-b-cal-01', isAltOrAst ? lotNewId : lotOldId,
      toMySqlDateTime(isChol ? day55Iso : addDaysIso(refIso, -15)), 'staff-srsci-01',
      isChol ? 'new_lot' : 'scheduled', 'two_point', isChol ? 1.18 : 1.0, isChol ? 0.965 : 0.998,
      '[]', 'r² >= 0.995', isChol ? 'failed' : 'passed', isChol ? 'failed' : 'valid',
      toMySqlDateTime(addDaysIso(refIso, 15)), 'staff-srsci-01', toMySqlDateTime(isChol ? day55Iso : addDaysIso(refIso, -15)),
      isChol ? 'Slope shifted outside acceptance criteria on Day 55.' : 'Calibration within specification.',
      '[]', refSql, actor, refSql,
    ]);

    // 60 days of QC history
    const historyPts: RunPoint[] = [];
    for (let day = 1; day <= 60; day += 1) {
      runCounter += 1;
      evtCounter += 1;
      const runIso = addDaysIso(refIso, day - 60);
      const runSql = toMySqlDateTime(runIso);
      const runId = `run-b-${String(runCounter).padStart(4, '0')}`;
      const evtId = `qce-b-${String(evtCounter).padStart(4, '0')}`;

      let z1 = gaussianRandom(rand) * 0.65;
      let z2 = gaussianRandom(rand) * 0.65;
      if (isAltOrAst && day >= 52) {
        // Story 1: Reagent lot shift +1.5 SD on both levels
        z1 = 1.55 + Math.abs(gaussianRandom(rand)) * 0.35;
        z2 = 1.6 + Math.abs(gaussianRandom(rand)) * 0.35;
      } else if (isStory2 && day >= 50) {
        // Story 2: Control L2 deterioration (vial open 35d > 30d), L1 normal
        z1 = gaussianRandom(rand) * 0.45;
        z2 = -1.0 - ((day - 50) / 10) * 1.9;
      } else if (isChol && day >= 56) {
        // Story 3: Failed calibration systematic shift on both levels
        z1 = 2.45 + Math.abs(gaussianRandom(rand)) * 0.25;
        z2 = 2.5 + Math.abs(gaussianRandom(rand)) * 0.25;
      } else {
        z1 = Math.max(-1.8, Math.min(1.8, z1));
        z2 = Math.max(-1.8, Math.min(1.8, z2));
      }

      const l1Val = Number((a.mean1 + z1 * a.sd1).toFixed(4));
      const l2Val = Number((a.mean2 + z2 * a.sd2).toFixed(4));
      const newRunPts: RunPoint[] = [
        { level: 1, value: l1Val, z: Number(z1.toFixed(4)), at: runIso, controlLotId: ctlL1Id },
        { level: 2, value: l2Val, z: Number(z2.toFixed(4)), at: runIso, controlLotId: ctlL2Id },
      ];
      const evalRes = evaluateRun(newRunPts, historyPts.slice(-24), [
        { rule: '1-2s', severity: 'warning' },
        { rule: '1-3s', severity: 'reject' },
        { rule: 'R-4s', severity: 'reject' },
        { rule: '2-2s', severity: 'reject' },
        { rule: '4-1s', severity: 'reject' },
        { rule: '10x', severity: 'reject' },
      ]);
      const verdict = evalRes.status === 'rejected' ? 'REJECT' : evalRes.status === 'warning' ? 'WARNING' : 'ACCEPT';
      const warnings = evalRes.fired.filter((f) => f.severity === 'warning').map((f) => ({ rule: f.rule.replace(/-/g, '_'), message: f.plainMessage }));
      const rejections = evalRes.fired.filter((f) => f.severity === 'reject').map((f) => ({ rule: f.rule.replace(/-/g, '_'), message: f.plainMessage }));
      historyPts.push(...newRunPts);

      const usedReagentLotId = isAltOrAst && day >= 52 ? `rlot-b-${a.code.toLowerCase()}-2` : `rlot-b-${a.code.toLowerCase()}-1`;
      qcEvents.push([
        evtId, labId, assayId, a.inst, a.inst === 'inst-selectra-prom' ? 'slot-sel-am' : 'slot-bio-am',
        dateOnly(runIso), 'scheduled', runSql, verdict === 'REJECT' ? 'failed' : 'passed', 1,
        verdict === 'REJECT' ? null : runSql, verdict === 'REJECT' ? null : 'staff-sci-01', runSql, actor, runSql,
      ]);
      qcRuns.push([
        runId, assayId, usedReagentLotId, `cl-b-${idx}-1`, `cl-b-${idx}-2`, lim1Id, lim2Id, 'v1', day, runSql, 'staff-sci-01',
        l1Val, Number(z1.toFixed(3)), l2Val, Number(z2.toFixed(3)), null, null, verdict,
        JSON.stringify(warnings), JSON.stringify(rejections),
        verdict === 'REJECT' ? 'SYSTEMATIC' : null, null, null, null,
        labId, evtId, `sess-b-${day}`, 1, null, `cal-b-${a.code.toLowerCase()}`, `seed-b-${runId}`, 'scheduled', 0, null,
      ]);
      valCounter += 2;
      qcValues.push(
        [`qcv-b-${String(valCounter - 1).padStart(5, '0')}`, labId, runId, assayId, 1, `cl-b-${idx}-1`, lim1Id, l1Val, Number(z1.toFixed(4)), 0, null, null, null, null, runSql],
        [`qcv-b-${String(valCounter).padStart(5, '0')}`, labId, runId, assayId, 2, `cl-b-${idx}-2`, lim2Id, l2Val, Number(z2.toFixed(4)), 0, null, null, null, null, runSql],
      );
    }
  });

  // Evaluate the 3 planted diagnostic stories through pure investigator.ts
  const reagentShiftAlt = investigateFailure({
    assayCode: 'ALT',
    instrumentId: 'inst-selectra-prom',
    reagentLotId: 'invlot-b-alt-2',
    controlLotId: sharedCtlL1Id,
    activeCalibrationId: 'cal-b-alt',
    firedRules: ['4-1s', '2-2s'],
    levelZs: [{ level: 1, z: 1.65 }, { level: 2, z: 1.72 }],
    reagentLotChangedWithin5Runs: true,
    otherAssaysSameReagentLotAffected: 1,
    latestCalibrationStatus: 'valid',
    calibrationDaysSinceLast: 15,
    calibrationIntervalDays: 30,
  });

  const controlDeteriorationAlp = investigateFailure({
    assayCode: 'ALP',
    instrumentId: 'inst-selectra-prom',
    reagentLotId: 'invlot-b-alp-1',
    controlLotId: sharedCtlL2Id,
    activeCalibrationId: 'cal-b-alp',
    firedRules: ['2-2s'],
    levelZs: [{ level: 1, z: 0.12 }, { level: 2, z: -2.85 }],
    otherAnalytesSameControlLotAffected: 2,
    controlVialOpenDays: 35,
    controlOpenStabilityDays: 30,
    latestCalibrationStatus: 'valid',
    calibrationDaysSinceLast: 15,
    calibrationIntervalDays: 30,
  });

  const badCalibrationChol = investigateFailure({
    assayCode: 'CHOL',
    instrumentId: 'inst-selectra-prom',
    reagentLotId: 'invlot-b-chol-1',
    controlLotId: sharedCtlL1Id,
    activeCalibrationId: 'cal-b-chol',
    firedRules: ['2-2s'],
    levelZs: [{ level: 1, z: 2.55 }, { level: 2, z: 2.48 }],
    calibrationDoneSinceLastAccepted: true,
    latestCalibrationStatus: 'failed',
    calibratorLotChangedAtLatestCal: true,
    calibrationDaysSinceLast: 5,
    calibrationIntervalDays: 30,
  });

  // Weekly reviews: 1 signed past week + 1 pending review
  const signedSnap = { weekStart: dateOnly(addDaysIso(refIso, -14)), weekEnd: dateOnly(addDaysIso(refIso, -8)), totalRuns: 77, rejectedRuns: 0 };
  const signedHash = createHash('sha256').update(canonicalJsonStringify(signedSnap)).digest('hex');
  const pendingSnap = { weekStart: dateOnly(addDaysIso(refIso, -7)), weekEnd: dateOnly(addDaysIso(refIso, -1)), totalRuns: 77, rejectedRuns: 12 };
  const weeklyReviews: Array<readonly SqlPrimitive[]> = [
    [
      'wrev-b-signed', labId, dateOnly(addDaysIso(refIso, -14)), dateOnly(addDaysIso(refIso, -8)), 'signed',
      toMySqlDateTime(addDaysIso(refIso, -5)), JSON.stringify(['inst-selectra-prom', 'inst-autobio-a2000']),
      canonicalJsonStringify(signedSnap), signedHash, 'staff-director-01', 'director', toMySqlDateTime(addDaysIso(refIso, -6)),
      null, null, 'I have reviewed all QC, calibrations, incidents and open alerts for this week.', 1,
      'Routine performance acceptable across Selectra ProM and AutoBio A2000.', '[]', null, 1, refSql, actor, refSql,
    ],
    [
      'wrev-b-pending', labId, dateOnly(addDaysIso(refIso, -7)), dateOnly(addDaysIso(refIso, -1)), 'pending_review',
      toMySqlDateTime(addDaysIso(refIso, 2)), JSON.stringify(['inst-selectra-prom', 'inst-autobio-a2000']),
      canonicalJsonStringify(pendingSnap), null, null, null, null, null, null, null, 0,
      'Pending Director review of reagent shift, L2 control vial expiry, and CHOL calibration.', '[]', null, 1, refSql, actor, refSql,
    ],
  ];

  // Open escalation ticket linked to Story 1 (ALT Reagent shift)
  const tickets: Array<readonly SqlPrimitive[]> = [
    [
      'tkt-b-alt-001', labId, 'TKT-0001', 'qc_failure', 'critical', 'open',
      'ALT Level 1/2 systematic +1.5 SD shift after LOT-LFT-SHIFT-26',
      'assay-b-alt', 'inst-selectra-prom', null, 'invlot-b-alt-2', null, null,
      'staff-sci-01', 'staff-srsci-01', 1, toMySqlDateTime(addDaysIso(refIso, 1)), null, null, null,
      '[]', 'Reagent', JSON.stringify(reagentShiftAlt.suspects), null, null, null, null, null, null,
      null, 0, 0, null, 0, 1, refSql, actor, refSql,
    ],
  ];

  // Genesis-chained Zero-PHI audit entries
  const auditSeeds = [
    { type: 'LAB_CREATED', ref: `lab:${labId}`, payload: { cohort: 'COHORT_B', labName: 'Demo Diagnostics Lab' } },
    { type: 'CATALOG_SEEDED', ref: `inst:inst-selectra-prom`, payload: { panels: ['LFT', 'FLP'], analytes: 11 } },
    { type: 'CATALOG_SEEDED', ref: `inst:inst-autobio-a2000`, payload: { panels: ['THYROID'], analytes: 3 } },
    { type: 'STOCK_ALERT_OPENED', ref: 'sa-b-alp-low', payload: { assay: 'ALP', remainingPct: 8 } },
    { type: 'WEEKLY_REVIEW_SIGNED', ref: 'wrev-b-signed', payload: { snapshotHash: signedHash } },
    { type: 'TICKET_OPENED', ref: 'tkt-b-alt-001', payload: { topSuspect: reagentShiftAlt.suspects[0]?.category ?? 'Reagent' } },
  ];
  const auditEntries: AuditLedgerEntry[] = [];
  let prevHash = GENESIS_HASH;
  auditSeeds.forEach((s, idx) => {
    const entry = createAuditLedgerEntry(
      {
        seqNo: idx + 1,
        eventId: deterministicUuid('d0000000', idx + 1),
        eventTs: normalizeSecondPrecisionIso(addDaysIso(refIso, idx - 6)),
        actorAccountId: actor,
        eventType: s.type,
        entityRef: s.ref,
        payload: s.payload,
      },
      prevHash,
    );
    auditEntries.push(entry);
    prevHash = entry.entryHash;
  });
  const check = verifyAuditChain(auditEntries);
  if (!check.intact) {
    throw new Error(`Cohort B audit chain failed verification: ${check.reason}`);
  }

  return {
    labId,
    labRow,
    platformAdmins,
    memberships,
    departments,
    instruments,
    instrumentSlots,
    analytes,
    testPanels,
    panelAnalytes,
    labAssays,
    controlLots,
    limitVersions,
    reagentLots,
    inventoryProducts,
    productAssays,
    inventoryLots,
    stockLedger,
    stockAlerts,
    calibrations,
    qcEvents,
    qcRuns,
    qcValues,
    weeklyReviews,
    tickets,
    auditEntries,
    storyInvestigations: {
      reagentShiftAlt,
      controlDeteriorationAlp,
      badCalibrationChol,
    },
  };
}

async function persistCohortBDataset(ds: CohortBDataset): Promise<Partial<Record<LabVigilTableName, number>>> {
  const chunkOpts = { chunkSize: 80 };
  await batchInsert('labs', ['id', 'name', 'slug', 'facility_code', 'accreditation_no', 'accreditation_standard', 'country', 'timezone', 'lab_type', 'departments_json', 'settings_json', 'onboarding_state_json', 'status', 'plan', 'support_access_enabled', 'registered_at', 'version', 'created_at', 'created_by', 'updated_at'], [ds.labRow], chunkOpts);
  await batchInsert('platform_admins', ['id', 'account_id', 'display_name', 'is_active', 'created_at', 'created_by'], ds.platformAdmins, chunkOpts);
  await batchInsert('lab_memberships', ['id', 'lab_id', 'user_id', 'display_name', 'designation', 'department', 'role', 'status', 'assigned_benches_json', 'assigned_instrument_ids_json', 'capability_overrides_json', 'invited_by', 'version', 'created_at', 'created_by', 'updated_at'], ds.memberships, chunkOpts);
  await batchInsert('lab_departments', ['id', 'lab_id', 'code', 'name', 'is_active', 'created_at', 'created_by'], ds.departments, chunkOpts);
  await batchInsert('instruments', ['id', 'lab_id', 'name', 'equipment_code', 'manufacturer', 'model', 'serial_no', 'type', 'department', 'location', 'operating_days_json', 'status', 'version', 'created_at', 'created_by', 'updated_at'], ds.instruments, chunkOpts);
  await batchInsert('instrument_slots', ['id', 'lab_id', 'instrument_id', 'label', 'due_time', 'grace_minutes', 'frequency', 'is_active', 'created_at', 'created_by'], ds.instrumentSlots, chunkOpts);
  await batchInsert('analytes', ['id', 'lab_id', 'code', 'name', 'default_unit', 'department', 'is_calculated', 'created_at', 'created_by'], ds.analytes, chunkOpts);
  await batchInsert('test_panels', ['id', 'lab_id', 'instrument_id', 'code', 'name', 'department', 'created_at', 'created_by'], ds.testPanels, chunkOpts);
  await batchInsert('panel_analytes', ['id', 'lab_id', 'panel_id', 'analyte_id', 'sort_order'], ds.panelAnalytes, chunkOpts);
  await batchInsert('lab_assays', ['id', 'code', 'name', 'department', 'analyzer_id', 'is_poct', 'delivery_point', 'goal_pack', 'tea_pct', 'bias_pct', 'cv_pct', 'cvi_pct', 'sigma_score', 'qgi_score', 'rule_mode', 'active_rules_json', 'policy_version', 'control_levels', 'ep26_exempt', 'lock_status', 'version', 'updated_at', 'lab_id', 'instrument_id', 'analyte_id', 'method', 'analytical_principle', 'unit', 'decimals', 'range_low', 'range_high', 'calibration_interval_days', 'onboard_stability_days', 'max_retries_override', 'default_reagent_product_id', 'default_calibrator_product_id', 'reporting_status', 'active'], ds.labAssays, chunkOpts);
  await batchInsert('qc_control_lots', ['id', 'assay_id', 'material_name', 'manufacturer', 'level_no', 'lot_number', 'received_date', 'expiry_date', 'active_from', 'active_to', 'is_active', 'lab_id', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry', 'status'], ds.controlLots, chunkOpts);
  await batchInsert('qc_control_limit_versions', ['id', 'control_lot_id', 'assay_id', 'level_no', 'target_mean', 'target_sd', 'stats_source', 'baseline_n', 'effective_from', 'effective_to', 'approved_by', 'approved_at', 'lab_id', 'target_status', 'source_range_basis', 'n_points', 'proposed_by', 'reason'], ds.limitVersions, chunkOpts);
  await batchInsert('reagent_lots', ['id', 'assay_id', 'lot_number', 'supplier', 'sequence_order', 'storage_unit_id', 'introduced_at', 'retired_at', 'expiry_date', 'status', 'pairwise_bias_pct', 'cumulative_drift_pct', 'lab_id', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry'], ds.reagentLots, chunkOpts);
  await batchInsert('inventory_products', ['id', 'lab_id', 'category', 'name', 'manufacturer', 'catalog_no', 'compatible_instrument_ids_json', 'storage_conditions', 'storage_unit_id', 'units_per_pack', 'unit_label', 'open_stability_days', 'low_stock_threshold_units', 'alert_pct_1', 'alert_pct_2', 'alert_days', 'default_supplier', 'default_reorder_packs', 'default_unit_cost', 'currency', 'status', 'created_at', 'created_by', 'updated_at'], ds.inventoryProducts, chunkOpts);
  await batchInsert('product_assays', ['id', 'lab_id', 'product_id', 'assay_id', 'units_per_qc_level', 'units_per_calibration'], ds.productAssays, chunkOpts);
  await batchInsert('inventory_lots', ['id', 'lab_id', 'product_id', 'lot_type', 'lot_number', 'supplier', 'received_at', 'received_by', 'packs_received', 'total_units', 'expiry_date', 'opened_at', 'onboard_at', 'open_stability_days', 'open_expiry', 'storage_location', 'storage_unit_id', 'assigned_instrument_id', 'status', 'released_by', 'released_at', 'attachments_json', 'version', 'created_at', 'created_by', 'updated_at'], ds.inventoryLots, chunkOpts);
  await batchInsert('stock_ledger', ['id', 'lab_id', 'lot_id', 'at', 'kind', 'delta_units', 'ref_type', 'ref_id', 'actor_account_id', 'reason', 'note', 'created_at'], ds.stockLedger, chunkOpts);
  await batchInsert('stock_alerts', ['id', 'lab_id', 'lot_id', 'alert_type', 'severity', 'threshold_key', 'message', 'acknowledged_by', 'acknowledged_at', 'escalation_count', 'created_at'], ds.stockAlerts, chunkOpts);
  await batchInsert('calibrations', ['id', 'lab_id', 'assay_id', 'instrument_id', 'calibrator_lot_id', 'reagent_lot_id', 'performed_at', 'performed_by', 'reason', 'calibration_type', 'factor_or_slope', 'r_squared', 'values_json', 'acceptance_criteria', 'outcome', 'status', 'expires_at', 'reviewed_by', 'reviewed_at', 'remarks', 'attachments_json', 'created_at', 'created_by', 'updated_at'], ds.calibrations, chunkOpts);
  await batchInsert('qc_events', ['id', 'lab_id', 'assay_id', 'instrument_id', 'slot_id', 'event_date', 'trigger_kind', 'due_at', 'status', 'attempts_count', 'cleared_at', 'cleared_by', 'created_at', 'created_by', 'updated_at'], ds.qcEvents, chunkOpts);
  await batchInsert('qc_runs', ['id', 'assay_id', 'reagent_lot_id', 'control_lot_l1_id', 'control_lot_l2_id', 'limit_version_l1_id', 'limit_version_l2_id', 'policy_version', 'run_seq', 'run_timestamp', 'operator_account_id', 'l1_value', 'l1_z', 'l2_value', 'l2_z', 'l3_value', 'l3_z', 'verdict', 'warnings_json', 'rejections_json', 'error_class', 'corrective_action_code', 'corrective_note', 'linked_capa_key', 'lab_id', 'qc_event_id', 'session_id', 'attempt_no', 'parent_run_id', 'calibration_id', 'client_request_id', 'trigger_kind', 'post_escalation_run', 'comment'], ds.qcRuns, chunkOpts);
  await batchInsert('qc_values', ['id', 'lab_id', 'run_id', 'assay_id', 'level_no', 'control_lot_id', 'target_id', 'measured_value', 'z_score', 'exclude_from_stats', 'exclude_reason', 'void_reason', 'voided_by', 'voided_at', 'created_at'], ds.qcValues, chunkOpts);
  await batchInsert('weekly_reviews', ['id', 'lab_id', 'week_start', 'week_end', 'status', 'due_at', 'instrument_ids_json', 'snapshot_json', 'snapshot_hash', 'signed_by', 'signed_role', 'signed_at', 'second_signed_by', 'second_signed_at', 'meaning', 'pin_verified', 'comment', 'exceptions_json', 'returned_to', 'version', 'created_at', 'created_by', 'updated_at'], ds.weeklyReviews, chunkOpts);
  await batchInsert('tickets', ['id', 'lab_id', 'number', 'type', 'severity', 'status', 'title', 'assay_id', 'instrument_id', 'qc_event_id', 'lot_id', 'linked_capa_key', 'jira_issue_key', 'raised_by', 'assigned_to', 'escalation_level', 'ack_due_at', 'acknowledged_at', 'resolved_at', 'closed_at', 'checklist_json', 'suspected_root_cause', 'suspects_json', 'root_cause', 'root_cause_note', 'corrective_action', 'preventive_action', 'preventive_owner', 'target_completion_date', 'repeat_qc_run_id', 'repeat_qc_verified', 'effectiveness_verified', 'patient_impact_json', 'self_closure_warning', 'version', 'created_at', 'created_by', 'updated_at'], ds.tickets, chunkOpts);
  await insertAuditEntriesBatch(ds.auditEntries);

  return {
    labs: 1,
    platform_admins: ds.platformAdmins.length,
    lab_memberships: ds.memberships.length,
    instruments: ds.instruments.length,
    analytes: ds.analytes.length,
    lab_assays: ds.labAssays.length,
    inventory_lots: ds.inventoryLots.length,
    stock_ledger: ds.stockLedger.length,
    stock_alerts: ds.stockAlerts.length,
    calibrations: ds.calibrations.length,
    qc_events: ds.qcEvents.length,
    qc_runs: ds.qcRuns.length,
    qc_values: ds.qcValues.length,
    weekly_reviews: ds.weeklyReviews.length,
    tickets: ds.tickets.length,
    audit_ledger: ds.auditEntries.length,
  };
}

async function seedCohortAData(
  options: SeedDemoOptions,
  startedAt: number,
  actorAccountId: string,
): Promise<SeedDemoResult> {
  // 2. Reuse pre-created interactive Jira CAPA if supplied, otherwise try asApp discovery
  let jiraIssueKey = 'LAB-1';
  let jiraIssueId = '10001';
  let jiraIssueCreated = false;

  if (options.preCreatedJiraIssue?.issueKey && options.preCreatedJiraIssue?.issueId) {
    jiraIssueKey = options.preCreatedJiraIssue.issueKey;
    jiraIssueId = options.preCreatedJiraIssue.issueId;
    jiraIssueCreated = true;
  } else if (options.createJiraIssue !== false) {
    const created = await createSeedDemoCapaIssue({
      projectKey: options.projectKey,
      authMode: 'asApp',
    });
    if (created) {
      jiraIssueKey = created.issueKey;
      jiraIssueId = created.issueId;
      jiraIssueCreated = true;
    } else {
      console.warn(
        '[LabVigil][Seeder] Continuing with synthetic key LAB-1 because Jira CAPA creation was unavailable.',
      );
    }
  }

  // 3. Build deterministic synthetic dataset via pure src/engine modules
  const dataset = buildSyntheticDemoDataset({
    jiraIssueKey,
    jiraIssueId,
    actorAccountId,
  });

  // 4. Execute 12 single-statement multi-row batch INSERTs (fast, TiDB-compliant)
  await insertAssaysBatch(dataset.assays);
  await insertControlLotsBatch(dataset.controlLots);
  await insertControlLimitVersionsBatch(dataset.limitVersions);
  await insertReagentLotsBatch(dataset.reagentLots);
  await insertLtlvStudiesBatch(dataset.ltlvStudies);
  await insertQcRunsBatch(dataset.qcRuns);
  await insertPtEventsBatch(dataset.ptEvents);
  await insertEnvSensorLogsBatch(dataset.envLogs);
  await insertStaffCompetenciesBatch(dataset.staffCompetencies);
  await insertCapaRecordsBatch(dataset.capaRecords);
  await insertLookbackSpecimensBatch(dataset.lookbackSpecimens);
  await insertAuditEntriesBatch(dataset.auditEntries);

  const chainCheck = verifyAuditChain(dataset.auditEntries);
  const counts: Partial<Record<LabVigilTableName, number>> = {
    lab_assays: dataset.assays.length,
    qc_control_lots: dataset.controlLots.length,
    qc_control_limit_versions: dataset.limitVersions.length,
    qc_runs: dataset.qcRuns.length,
    reagent_lots: dataset.reagentLots.length,
    reagent_ltlv_studies: dataset.ltlvStudies.length,
    pt_events: dataset.ptEvents.length,
    env_sensors_logs: dataset.envLogs.length,
    staff_competencies: dataset.staffCompetencies.length,
    capa_records: dataset.capaRecords.length,
    capa_lookback_specimens: dataset.lookbackSpecimens.length,
    audit_ledger: dataset.auditEntries.length,
  };

  const statusRecord: SeedStatusRecord = {
    seeded: true,
    cohort: 'COHORT_A',
    datasetVersion: SEED_DATASET_VERSION,
    seededAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    jiraIssueKey,
    jiraIssueId,
    jiraIssueCreated,
    auditChainStatus: chainCheck.status,
    counts,
  };

  await kvs.set(SEED_STATUS_KEY, statusRecord);

  return {
    ...statusRecord,
    status: 'SEEDED',
  };
}

/**
 * Cleanly wipes all Forge SQL tables and clears KVS seed markers so the demo
 * environment can be re-seeded cleanly in under 10 seconds.
 */
export async function resetDemoData(): Promise<ResetDemoResult> {
  const startedAt = Date.now();
  await ensureSchemaReady();

  const deletedCounts = await truncateAllTables();
  await kvs.delete(SEED_STATUS_KEY);
  await releaseSeedLock();

  return {
    status: 'RESET_COMPLETE',
    resetAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    deletedCounts,
  };
}
