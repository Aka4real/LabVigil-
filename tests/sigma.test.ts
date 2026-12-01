import { describe, expect, it } from 'vitest';
import {
  calculateQgi,
  calculateSigma,
  convertToleranceToTeaPct,
  diagnoseQgi,
  evaluateCatalogAssaySigma,
  evaluateSigma,
  getSigmaTierRecommendation,
} from '../src/engine/sigma';

describe('Fixed-unit TEa conversion & Quality Goal Packs', () => {
  it('converts Potassium (±0.3 mmol/L at 5.0 mmol/L) to 6.00% TEa', () => {
    const tea = convertToleranceToTeaPct({
      kind: 'FIXED',
      absoluteTolerance: 0.3,
      decisionConcentration: 5.0,
      unit: 'mmol/L',
      citation: 'CLIA 2025 CMS-3355-F',
    });
    expect(tea).toBe(6.0);
  });

  it('converts Sodium (±4 mmol/L at 140 mmol/L) to 2.86% TEa', () => {
    const tea = convertToleranceToTeaPct({
      kind: 'FIXED',
      absoluteTolerance: 4.0,
      decisionConcentration: 140.0,
      unit: 'mmol/L',
      citation: 'CLIA 2025 CMS-3355-F',
    });
    expect(tea).toBe(2.86);
  });

  it('throws on invalid percentage or fixed tolerance inputs', () => {
    expect(() =>
      convertToleranceToTeaPct({ kind: 'PERCENT', valuePct: 0, citation: 'bad' }),
    ).toThrow(RangeError);
    expect(() =>
      convertToleranceToTeaPct({
        kind: 'FIXED',
        absoluteTolerance: 0.3,
        decisionConcentration: 0,
        unit: 'mmol/L',
        citation: 'bad',
      }),
    ).toThrow(RangeError);
  });
});

describe('Verified 7-assay LabVigil cohort (CLIA 2025 & Quality Goal Pack toggles)', () => {
  it('computes HbA1c across CLIA_2025 (3.98σ), CAP_NGSP (2.78σ), and CUSTOM_EFLM (3.38σ)', () => {
    const clia = evaluateCatalogAssaySigma('HBA1C', 'CLIA_2025', 1.35, 1.67);
    expect(clia.teaPct).toBe(8.0);
    expect(clia.sigma).toBe(3.98);
    expect(clia.grade).toBe('MARGINAL');
    expect(clia.qgi).toBe(0.54);
    expect(clia.qgiDiagnosis).toBe('IMPRECISION');
    expect(clia.recommendedRules2Level).toEqual(['1_3s', '2_2s', 'R_4s', '4_1s', '8_x']);

    const cap = evaluateCatalogAssaySigma('HBA1C', 'CAP_NGSP', 1.35, 1.67);
    expect(cap.teaPct).toBe(6.0);
    expect(cap.sigma).toBe(2.78);
    expect(cap.grade).toBe('UNACCEPTABLE');
    expect(cap.qgi).toBe(0.54);
    expect(cap.recommendedRules2Level).toEqual(['1_3s', '2_2s', 'R_4s', '4_1s', '8_x', '10_x']);

    const eflm = evaluateCatalogAssaySigma('HBA1C', 'CUSTOM_EFLM', 1.35, 1.67);
    expect(eflm.teaPct).toBe(7.0);
    expect(eflm.sigma).toBe(3.38);
    expect(eflm.grade).toBe('MARGINAL');
  });

  it('computes Hemoglobin (Haematology, CLIA 2025 tightened 4%) as 3.46σ with QGI 0.26', () => {
    const res = evaluateCatalogAssaySigma('HGB', 'CLIA_2025', 0.4, 1.04);
    expect(res.teaPct).toBe(4.0);
    expect(res.sigma).toBe(3.46);
    expect(res.grade).toBe('MARGINAL');
    expect(res.qgi).toBe(0.26);
    expect(res.qgiDiagnosis).toBe('IMPRECISION');
  });

  it('computes Glucose (CLIA 2025 8%) as 6.02σ World Class with 1_3s only and null QGI', () => {
    const res = evaluateCatalogAssaySigma('GLU', 'CLIA_2025', 0.65, 1.22);
    expect(res.teaPct).toBe(8.0);
    expect(res.sigma).toBe(6.02);
    expect(res.grade).toBe('WORLD_CLASS');
    expect(res.qgi).toBeNull();
    expect(res.qgiDiagnosis).toBeNull();
    expect(res.recommendedRules2Level).toEqual(['1_3s']);
    expect(res.recommendedRules3Level).toEqual(['1_3s']);
  });

  it('computes Potassium (6.29σ), Sodium (3.21σ / QGI 0.51), AST (7.32σ), and INR/PT (6.57σ)', () => {
    const k = evaluateCatalogAssaySigma('K', 'CLIA_2025', 0.65, 0.85);
    expect(k.teaPct).toBe(6.0);
    expect(k.sigma).toBe(6.29);
    expect(k.grade).toBe('WORLD_CLASS');
    expect(k.qgi).toBeNull();

    const na = evaluateCatalogAssaySigma('NA', 'CLIA_2025', 0.55, 0.72);
    expect(na.teaPct).toBe(2.86);
    expect(na.sigma).toBe(3.21);
    expect(na.grade).toBe('MARGINAL');
    expect(na.qgi).toBe(0.51);
    expect(na.qgiDiagnosis).toBe('IMPRECISION');

    const ast = evaluateCatalogAssaySigma('AST', 'CLIA_2025', 1.1, 1.9);
    expect(ast.sigma).toBe(7.32);
    expect(ast.grade).toBe('WORLD_CLASS');

    const inr = evaluateCatalogAssaySigma('INR', 'CLIA_2025', 1.2, 2.1);
    expect(inr.sigma).toBe(6.57);
    expect(inr.grade).toBe('WORLD_CLASS');
  });

  it('uses absolute value for negative analytical bias and throws on unknown assay code', () => {
    expect(calculateSigma(8.0, -1.35, 1.67)).toBe(3.98);
    expect(calculateQgi(-1.35, 1.67)).toBe(0.54);
    expect(() => evaluateCatalogAssaySigma('UNKNOWN_TEST', 'CLIA_2025', 1.0, 1.0)).toThrow(
      /not registered/i,
    );
  });
});

describe('Six-Sigma tier rule mapping & QGI root-cause bands', () => {
  it('maps every Sigma tier for both 2-level and 3-level control regimes', () => {
    expect(getSigmaTierRecommendation(6.0)).toMatchObject({
      grade: 'WORLD_CLASS',
      rules2Level: ['1_3s'],
      rules3Level: ['1_3s'],
    });
    expect(getSigmaTierRecommendation(5.5)).toMatchObject({
      grade: 'EXCELLENT',
      rules2Level: ['1_3s', '2_2s', 'R_4s'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s'],
    });
    expect(getSigmaTierRecommendation(4.2)).toMatchObject({
      grade: 'GOOD',
      rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s'],
    });
    expect(getSigmaTierRecommendation(3.5)).toMatchObject({
      grade: 'MARGINAL',
      rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s', '8_x'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s', '6_x'],
    });
    expect(getSigmaTierRecommendation(2.4)).toMatchObject({
      grade: 'UNACCEPTABLE',
      rules2Level: ['1_3s', '2_2s', 'R_4s', '4_1s', '8_x', '10_x'],
      rules3Level: ['1_3s', '2of3_2s', 'R_4s', '3_1s', '6_x', '9_x'],
    });
  });

  it('classifies all 3 QGI diagnostic bands accurately at exact boundaries (0.8 and 1.2)', () => {
    expect(diagnoseQgi(0.79).diagnosis).toBe('IMPRECISION');
    expect(diagnoseQgi(0.8).diagnosis).toBe('IMPRECISION_AND_INACCURACY');
    expect(diagnoseQgi(1.0).diagnosis).toBe('IMPRECISION_AND_INACCURACY');
    expect(diagnoseQgi(1.2).diagnosis).toBe('IMPRECISION_AND_INACCURACY');
    expect(diagnoseQgi(1.21).diagnosis).toBe('INACCURACY_BIAS');
  });

  it('automatically triggers QGI only when Sigma < 4.0 and correctly identifies bias-driven failure', () => {
    // Sigma === 4.00 -> QGI must be null
    const atFour = evaluateSigma({
      goalPack: 'CLIA_2025',
      tolerance: { kind: 'PERCENT', valuePct: 8.0, citation: 'CLIA 2025' },
      biasPct: 0.0,
      cvPct: 2.0,
    });
    expect(atFour.sigma).toBe(4.0);
    expect(atFour.qgi).toBeNull();
    expect(atFour.qgiDiagnosis).toBeNull();

    // High bias, low CV -> Sigma < 4.0 and QGI > 1.2 (INACCURACY_BIAS)
    const biasDriven = evaluateSigma({
      goalPack: 'CLIA_2025',
      tolerance: { kind: 'PERCENT', valuePct: 8.0, citation: 'CLIA 2025' },
      biasPct: 4.5,
      cvPct: 1.0,
    });
    expect(biasDriven.sigma).toBe(3.5);
    expect(biasDriven.qgi).toBe(3.0);
    expect(biasDriven.qgiDiagnosis).toBe('INACCURACY_BIAS');

    // Balanced bias & CV -> QGI = 1.0 (IMPRECISION_AND_INACCURACY)
    const mixed = evaluateSigma({
      goalPack: 'CLIA_2025',
      tolerance: { kind: 'PERCENT', valuePct: 8.0, citation: 'CLIA 2025' },
      biasPct: 2.25,
      cvPct: 1.5,
    });
    expect(mixed.sigma).toBe(3.83);
    expect(mixed.qgi).toBe(1.0);
    expect(mixed.qgiDiagnosis).toBe('IMPRECISION_AND_INACCURACY');
  });

  it('throws on non-positive CV or negative QGI', () => {
    expect(() => calculateSigma(8.0, 1.0, 0)).toThrow(RangeError);
    expect(() => calculateSigma(-5.0, 1.0, 1.0)).toThrow(RangeError);
    expect(() => calculateQgi(1.0, -0.5)).toThrow(RangeError);
    expect(() => diagnoseQgi(-0.1)).toThrow(RangeError);
  });

  it('supports case-insensitive assay lookup and CUSTOM_EFLM pack switching for Glucose, Potassium, and Sodium', () => {
    const gluEflm = evaluateCatalogAssaySigma('glu', 'CUSTOM_EFLM', 0.65, 1.22);
    expect(gluEflm.teaPct).toBe(6.5);
    expect(gluEflm.sigma).toBe(4.8);
    expect(gluEflm.grade).toBe('GOOD');
    expect(gluEflm.qgi).toBeNull();

    const kEflm = evaluateCatalogAssaySigma('k', 'CUSTOM_EFLM', 0.65, 0.85);
    expect(kEflm.teaPct).toBe(5.6);
    expect(kEflm.sigma).toBe(5.82);
    expect(kEflm.grade).toBe('EXCELLENT');

    const naEflm = evaluateCatalogAssaySigma('NA', 'CUSTOM_EFLM', 0.55, 0.72);
    expect(naEflm.teaPct).toBe(2.5);
    expect(naEflm.sigma).toBe(2.71);
    expect(naEflm.grade).toBe('UNACCEPTABLE');
    expect(naEflm.qgi).toBe(0.51);
  });
});
