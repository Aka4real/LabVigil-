import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn(() => ({
      bindParams: vi.fn(),
      execute: vi.fn(async () => ({ rows: { affectedRows: 1 } })),
    })),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import {
  DEFAULT_DEPARTMENTS,
  filterQcDueAssays,
  getBulkCsvTemplate,
  previewBulkCsvImport,
  STARTER_CATALOG_PRESETS,
} from '../src/services/catalogService';

describe('M2 Catalog Presets, Calculated Analyte Filtering & Bulk CSV Preview', () => {
  it('defines 7 default departments with Chemical Pathology active by default', () => {
    expect(DEFAULT_DEPARTMENTS).toHaveLength(7);
    expect(DEFAULT_DEPARTMENTS[0]?.name).toBe('Chemical Pathology');
    expect(DEFAULT_DEPARTMENTS[0]?.defaultActive).toBe(true);
  });

  it('includes Selectra ProM (LFT/FLP/calculated), AutoBio A2000, and Codegeist extras presets', () => {
    const selectra = STARTER_CATALOG_PRESETS.find((p) => p.key === 'SELECTRA_PROM');
    expect(selectra).toBeDefined();
    const calcCodes = selectra!.analytes.filter((a) => a.isCalculated).map((a) => a.code);
    expect(calcCodes).toEqual(expect.arrayContaining(['IBILI', 'GLOB', 'VLDL', 'CLDL']));

    const autobio = STARTER_CATALOG_PRESETS.find((p) => p.key === 'AUTOBIO_A2000');
    expect(autobio?.analytes.map((a) => a.code)).toEqual(
      expect.arrayContaining(['TSH', 'FT3', 'FT4', 'PSA', 'HBSAG', 'HIV']),
    );
  });

  it('excludes calculated analytes and out_of_service instruments from QC due lists', () => {
    const instruments = [
      { id: 'inst-1', labId: 'lab-a', name: 'Selectra', equipmentCode: 'SEL-1', manufacturer: null, model: null, serialNo: null, type: 'chemistry' as const, department: 'Chemical Pathology', location: null, operatingDays: [1], status: 'active' as const, statusReason: null, version: 1 },
      { id: 'inst-2', labId: 'lab-a', name: 'AutoBio', equipmentCode: 'AB-1', manufacturer: null, model: null, serialNo: null, type: 'immunoassay' as const, department: 'Chemical Pathology', location: null, operatingDays: [1], status: 'out_of_service' as const, statusReason: 'Pump fault', version: 1 },
    ];
    const assays = [
      { code: 'ALT', instrumentId: 'inst-1', isCalculated: false, active: true },
      { code: 'GLOB', instrumentId: 'inst-1', isCalculated: true, active: true },
      { code: 'TSH', instrumentId: 'inst-2', isCalculated: false, active: true },
    ];
    expect(filterQcDueAssays(assays, instruments).map((a) => a.code)).toEqual(['ALT']);
  });

  it('validates bulk CSV templates, highlights row-level errors, and blocks PHI', () => {
    const tpl = getBulkCsvTemplate('assays');
    const okPreview = previewBulkCsvImport('assays', tpl.content);
    expect(okPreview.errors).toEqual([]);
    expect(okPreview.validRows).toHaveLength(1);

    const badCsv = [
      'code,name,instrument_code,unit,tea_pct,is_calculated',
      'ALT,Alanine Aminotransferase,SEL-01,U/L,-5,false',
      ',Missing Code,SEL-01,U/L,15,false',
    ].join('\n');
    const badPreview = previewBulkCsvImport('assays', badCsv);
    expect(badPreview.validRows).toHaveLength(0);
    expect(badPreview.errors.some((e) => e.line === 2 && e.column === 'tea_pct')).toBe(true);
    expect(badPreview.errors.some((e) => e.line === 3 && e.column === 'code')).toBe(true);

    const phiCsv = 'user_id,display_name,role,department\n1,Patient: Jane Doe SSN 123-45-6789,scientist,Chem';
    const phiPreview = previewBulkCsvImport('personnel', phiCsv);
    expect(phiPreview.phiBlocked).toBe(true);
  });
});
