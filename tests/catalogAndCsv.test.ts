import { beforeEach, describe, expect, it, vi } from 'vitest';

const sqlCalls: Array<{ query: string; params: unknown[] }> = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: vi.fn((query: string) => {
      const bound: unknown[] = [];
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          bound.push(...args);
        }),
        execute: vi.fn(async () => {
          sqlCalls.push({ query, params: [...bound] });
          if (/SELECT \* FROM `inventory_products`/i.test(query)) {
            return {
              rows: [
                {
                  id: 'prod-alt-500',
                  lab_id: 'lab-a',
                  catalog_no: 'RG-ALT-250',
                  category: 'reagent',
                  units_per_pack: 250,
                  open_stability_days: 30,
                },
              ],
            };
          }
          return { rows: { affectedRows: 1 } };
        }),
      };
    }),
  },
  migrationRunner: { enqueue: vi.fn(), run: vi.fn(), list: vi.fn() },
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: vi.fn(), set: vi.fn(), delete: vi.fn() } }));

import {
  confirmBulkCsvImport,
  DEFAULT_DEPARTMENTS,
  filterQcDueAssays,
  getBulkCsvTemplate,
  previewBulkCsvImport,
  STARTER_CATALOG_PRESETS,
} from '../src/services/catalogService';

describe('M2 Catalog Presets, Calculated Analyte Filtering & Bulk CSV Preview', () => {
  beforeEach(() => {
    sqlCalls.length = 0;
  });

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

  it('multiplies CSV lot total_units by product units_per_pack, records stock_ledger receive, and falls back when unmatched', async () => {
    const csv = [
      'product_catalog_no,lot_number,supplier,packs_received,expiry_date',
      'RG-ALT-250,LOT-ALT-900,ELITech,3,2027-12-31',
      'UNMATCHED-CAT,LOT-MISC-1,Generic,4,2027-10-15',
    ].join('\n');

    const res = await confirmBulkCsvImport({
      labId: 'lab-a',
      actor: { accountId: 'acc-dir', labId: 'lab-a', role: 'director', status: 'active' },
      entity: 'lots',
      csvText: csv,
    });

    expect(res.importedCount).toBe(2);

    const lotInsert = sqlCalls.find((c) => /INSERT IGNORE INTO `inventory_lots`/i.test(c.query));
    expect(lotInsert).toBeDefined();
    // 26 columns per row: [0]=id, [1]=lab_id, [2]=product_id, [3]=lot_type, [4]=lot_number, [8]=packs_received, [9]=total_units, [13]=open_stability_days
    expect(lotInsert!.params[2]).toBe('prod-alt-500');
    expect(lotInsert!.params[3]).toBe('reagent');
    expect(lotInsert!.params[8]).toBe(3);
    expect(lotInsert!.params[9]).toBe(750);
    expect(lotInsert!.params[13]).toBe(30);

    // Row 2 fallback (offset 26)
    expect(lotInsert!.params[26 + 2]).toBe('UNMATCHED-CAT');
    expect(lotInsert!.params[26 + 8]).toBe(4);
    expect(lotInsert!.params[26 + 9]).toBe(4);
    expect(lotInsert!.params[26 + 13]).toBe(28);

    const ledgerInsert = sqlCalls.find((c) => /INSERT IGNORE INTO `stock_ledger`/i.test(c.query));
    expect(ledgerInsert).toBeDefined();
    // 12 columns per row: [4]=kind, [5]=delta_units, [6]=ref_type
    expect(ledgerInsert!.params[4]).toBe('receive');
    expect(ledgerInsert!.params[5]).toBe(750);
    expect(ledgerInsert!.params[6]).toBe('csv_lot_receive');
    expect(ledgerInsert!.params[12 + 4]).toBe('receive');
    expect(ledgerInsert!.params[12 + 5]).toBe(4);
    expect(ledgerInsert!.params[12 + 6]).toBe('csv_lot_receive');
  });
});
