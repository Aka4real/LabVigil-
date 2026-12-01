import {
  QgiDiagnosis,
  QualityGoalPackId,
  SigmaEvaluationInput,
  SigmaEvaluationResult,
  SigmaGrade,
  TeaToleranceSpec,
  WestgardRuleKey,
} from './types';

function round2(value: number): number {
  const scaled = Math.round((value + Math.sign(value) * Number.EPSILON) * 100) / 100;
  return Object.is(scaled, -0) ? 0 : scaled;
}

/**
 * Converts either a percentage TEa tolerance or a fixed-concentration tolerance
 * (e.g., Potassium ±0.3 mmol/L at 5.0 mmol/L = 6.00%; Sodium ±4 mmol/L at 140 mmol/L = 2.86%)
 * into percentage TEa rounded to 2 decimal places.
 */
export function convertToleranceToTeaPct(tolerance: TeaToleranceSpec): number {
  if (tolerance.kind === 'PERCENT') {
    if (!Number.isFinite(tolerance.valuePct) || tolerance.valuePct <= 0) {
      throw new RangeError(`TEa percentage must be a positive finite number, received ${tolerance.valuePct}.`);
    }
    return round2(tolerance.valuePct);
  }

  if (
    !Number.isFinite(tolerance.absoluteTolerance) ||
    tolerance.absoluteTolerance <= 0 ||
    !Number.isFinite(tolerance.decisionConcentration) ||
    tolerance.decisionConcentration <= 0
  ) {
    throw new RangeError(
      'Fixed-unit tolerance requires positive finite absoluteTolerance and decisionConcentration.',
    );
  }

  return round2((tolerance.absoluteTolerance / tolerance.decisionConcentration) * 100);
}

/**
 * Computes Analytical Six-Sigma metric: `(TEa% - |Bias%|) / CV%`.
 */
export function calculateSigma(teaPct: number, biasPct: number, cvPct: number): number {
  if (!Number.isFinite(teaPct) || !Number.isFinite(biasPct) || !Number.isFinite(cvPct)) {
    throw new RangeError('teaPct, biasPct, and cvPct must be finite numbers.');
  }
  if (teaPct <= 0) {
    throw new RangeError(`teaPct must be strictly positive, received ${teaPct}.`);
  }
  if (cvPct <= 0) {
    throw new RangeError(`cvPct must be strictly positive, received ${cvPct}.`);
  }
  return round2((teaPct - Math.abs(biasPct)) / cvPct);
}

/**
 * Computes Quality Goal Index (QGI): `|Bias%| / (1.5 * CV%)`.
 */
export function calculateQgi(biasPct: number, cvPct: number): number {
  if (!Number.isFinite(biasPct) || !Number.isFinite(cvPct) || cvPct <= 0) {
    throw new RangeError('biasPct must be finite and cvPct must be strictly positive.');
  }
  return round2(Math.abs(biasPct) / (1.5 * cvPct));
}

/**
 * Classifies QGI root-cause troubleshooting direction:
 * - `< 0.8`: Imprecision (fluidics, pipetting, mixing, maintenance)
 * - `0.8 .. 1.2` (inclusive): Imprecision & Inaccuracy (maintenance + calibration)
 * - `> 1.2`: Inaccuracy / Bias (calibration curve, reagent-lot bias)
 */
export function diagnoseQgi(qgi: number): { diagnosis: QgiDiagnosis; guidance: string } {
  if (!Number.isFinite(qgi) || qgi < 0) {
    throw new RangeError(`QGI must be a non-negative finite number, received ${qgi}.`);
  }
  if (qgi < 0.8) {
    return {
      diagnosis: 'IMPRECISION',
      guidance: 'Primary issue is imprecision: inspect fluidics, pipetting, sample mixing, and analyzer maintenance.',
    };
  }
  if (qgi <= 1.2) {
    return {
      diagnosis: 'IMPRECISION_AND_INACCURACY',
      guidance: 'Combined imprecision and inaccuracy: review preventive maintenance alongside calibration and reagent bias.',
    };
  }
  return {
    diagnosis: 'INACCURACY_BIAS',
    guidance: 'Primary issue is inaccuracy/bias: prioritize calibration curve verification and reagent-lot bias review.',
  };
}

export interface SigmaTierRecommendation {
  grade: SigmaGrade;
  rules2Level: readonly WestgardRuleKey[];
  rules3Level: readonly WestgardRuleKey[];
  controlSchemeGuidance: string;
  maxRunSizeGuidance: number | null;
}

/**
 * Maps Six-Sigma score to published Westgard Sigma Rules and control schemes
 * for both 2-level and 3-level control regimes.
 */
export function getSigmaTierRecommendation(sigma: number): SigmaTierRecommendation {
  if (sigma >= 6.0) {
    return {
      grade: 'WORLD_CLASS',
      rules2Level: ['1_3s'],
      rules3Level: ['1_3s'],
      controlSchemeGuidance: 'N=2, R=1 (or N=3, R=1); up to 1,000 patient samples between QC brackets.',
      maxRunSizeGuidance: 1000,
    };
  }
  if (sigma >= 5.0) {
    return {
      grade: 'EXCELLENT',
      rules2Level: ['1_3s', '2_2s', 'R_4s'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s'],
      controlSchemeGuidance: 'N=2, R=1 (or N=3, R=1); Parvin risk-scaled bracket (~450 samples).',
      maxRunSizeGuidance: 450,
    };
  }
  if (sigma >= 4.0) {
    return {
      grade: 'GOOD',
      rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s'],
      controlSchemeGuidance: 'N=4, R=1 or N=2, R=2; ~200 samples between QC brackets.',
      maxRunSizeGuidance: 200,
    };
  }
  if (sigma >= 3.0) {
    return {
      grade: 'MARGINAL',
      rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s', '8_x'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s', '6_x'],
      controlSchemeGuidance: 'N=4, R=2 or N=2, R=4; tight bracket (~45 samples) with QGI troubleshooting.',
      maxRunSizeGuidance: 45,
    };
  }
  return {
    grade: 'UNACCEPTABLE',
    rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s', '8_x', '10_x'],
    rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s', '6_x', '9_x'],
    controlSchemeGuidance: 'N>=4 with full multirules, maximum inspection frequency, and mandatory method RCA.',
    maxRunSizeGuidance: 20,
  };
}

/**
 * Evaluates Six-Sigma performance, Westgard Sigma Rule recommendations, and automatic
 * QGI diagnosis (computed whenever Sigma < 4.0) for a given Quality Goal Pack.
 */
export function evaluateSigma(input: SigmaEvaluationInput): SigmaEvaluationResult {
  const teaPct = convertToleranceToTeaPct(input.tolerance);
  const sigma = calculateSigma(teaPct, input.biasPct, input.cvPct);
  const tier = getSigmaTierRecommendation(sigma);

  let qgi: number | null = null;
  let qgiDiagnosis: QgiDiagnosis | null = null;
  let qgiGuidance: string | null = null;

  if (sigma < 4.0) {
    qgi = calculateQgi(input.biasPct, input.cvPct);
    const diag = diagnoseQgi(qgi);
    qgiDiagnosis = diag.diagnosis;
    qgiGuidance = diag.guidance;
  }

  return {
    goalPack: input.goalPack,
    teaPct,
    biasPct: round2(Math.abs(input.biasPct)),
    cvPct: round2(input.cvPct),
    sigma,
    grade: tier.grade,
    qgi,
    qgiDiagnosis,
    qgiGuidance,
    recommendedRules2Level: tier.rules2Level,
    recommendedRules3Level: tier.rules3Level,
    controlSchemeGuidance: tier.controlSchemeGuidance,
    maxRunSizeGuidance: tier.maxRunSizeGuidance,
    citation: input.tolerance.citation,
  };
}

export interface AssayGoalPackCatalogEntry {
  assayCode: string;
  assayName: string;
  packs: Record<QualityGoalPackId, TeaToleranceSpec>;
}

/**
 * Authoritative, source-traceable Quality Goal Packs across the 7 seeded LabVigil assays:
 * - `CLIA_2025` (CMS-3355-F, effective Jan 1, 2025)
 * - `CAP_NGSP` (CAP / NGSP clinical performance targets)
 * - `CUSTOM_EFLM` (EFLM Biological Variation / Local ISO 15189 Policy)
 */
export const QUALITY_GOAL_PACKS: Readonly<Record<string, AssayGoalPackCatalogEntry>> = {
  HBA1C: {
    assayCode: 'HBA1C',
    assayName: 'Hemoglobin A1c',
    packs: {
      CLIA_2025: {
        kind: 'PERCENT',
        valuePct: 8.0,
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.931): ±8%',
      },
      CAP_NGSP: {
        kind: 'PERCENT',
        valuePct: 6.0,
        citation: 'CAP / NGSP Certification Criteria: ±6%',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 7.0,
        citation: 'Local ISO 15189 / EFLM Policy: ±7%',
      },
    },
  },
  HGB: {
    assayCode: 'HGB',
    assayName: 'Hemoglobin',
    packs: {
      CLIA_2025: {
        kind: 'PERCENT',
        valuePct: 4.0,
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.941): ±4% (tightened from 7%)',
      },
      CAP_NGSP: {
        kind: 'PERCENT',
        valuePct: 4.0,
        citation: 'CAP Hematology PT Criteria: ±4%',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 4.1,
        citation: 'EFLM Desirable Biological Variation TEa: 4.1%',
      },
    },
  },
  GLU: {
    assayCode: 'GLU',
    assayName: 'Glucose',
    packs: {
      CLIA_2025: {
        kind: 'PERCENT',
        valuePct: 8.0,
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.931): ±8% (tightened from 10%)',
      },
      CAP_NGSP: {
        kind: 'PERCENT',
        valuePct: 8.0,
        citation: 'CAP Chemistry PT Criteria: ±8%',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 6.5,
        citation: 'EFLM Desirable Biological Variation TEa: 6.5%',
      },
    },
  },
  K: {
    assayCode: 'K',
    assayName: 'Potassium',
    packs: {
      CLIA_2025: {
        kind: 'FIXED',
        absoluteTolerance: 0.3,
        decisionConcentration: 5.0,
        unit: 'mmol/L',
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.931): ±0.3 mmol/L at 5.0 mmol/L (6.00%)',
      },
      CAP_NGSP: {
        kind: 'FIXED',
        absoluteTolerance: 0.3,
        decisionConcentration: 5.0,
        unit: 'mmol/L',
        citation: 'CAP Chemistry PT Criteria: ±0.3 mmol/L at 5.0 mmol/L',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 5.6,
        citation: 'EFLM Desirable Biological Variation TEa: 5.6%',
      },
    },
  },
  NA: {
    assayCode: 'NA',
    assayName: 'Sodium',
    packs: {
      CLIA_2025: {
        kind: 'FIXED',
        absoluteTolerance: 4.0,
        decisionConcentration: 140.0,
        unit: 'mmol/L',
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.931): ±4 mmol/L at 140 mmol/L (2.86%)',
      },
      CAP_NGSP: {
        kind: 'FIXED',
        absoluteTolerance: 4.0,
        decisionConcentration: 140.0,
        unit: 'mmol/L',
        citation: 'CAP Chemistry PT Criteria: ±4 mmol/L at 140 mmol/L',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 2.5,
        citation: 'Local ISO 15189 / EFLM Electrolyte Goal: ±2.5%',
      },
    },
  },
  AST: {
    assayCode: 'AST',
    assayName: 'Aspartate Aminotransferase (AST)',
    packs: {
      CLIA_2025: {
        kind: 'PERCENT',
        valuePct: 15.0,
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.931): ±15% (tightened from 20%)',
      },
      CAP_NGSP: {
        kind: 'PERCENT',
        valuePct: 15.0,
        citation: 'CAP Chemistry PT Criteria: ±15%',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 13.6,
        citation: 'EFLM Desirable Biological Variation TEa: 13.6%',
      },
    },
  },
  INR: {
    assayCode: 'INR',
    assayName: 'INR / Prothrombin Time',
    packs: {
      CLIA_2025: {
        kind: 'PERCENT',
        valuePct: 15.0,
        citation: 'CLIA 2025 CMS-3355-F (42 CFR 493.941): ±15%',
      },
      CAP_NGSP: {
        kind: 'PERCENT',
        valuePct: 15.0,
        citation: 'CAP Coagulation PT Criteria: ±15%',
      },
      CUSTOM_EFLM: {
        kind: 'PERCENT',
        valuePct: 12.0,
        citation: 'Local ISO 15189 Coagulation Goal: ±12%',
      },
    },
  },
};

/**
 * Convenience helper to evaluate a catalog assay across a chosen Quality Goal Pack.
 */
export function evaluateCatalogAssaySigma(
  assayCode: string,
  goalPack: QualityGoalPackId,
  biasPct: number,
  cvPct: number,
): SigmaEvaluationResult {
  const normalized = assayCode.trim().toUpperCase();
  const entry = QUALITY_GOAL_PACKS[normalized];
  if (!entry) {
    throw new Error(`Assay '${assayCode}' is not registered in QUALITY_GOAL_PACKS.`);
  }
  const tolerance = entry.packs[goalPack];
  return evaluateSigma({
    assayCode: entry.assayCode,
    goalPack,
    tolerance,
    biasPct,
    cvPct,
  });
}
