import { describe, expect, it } from 'vitest';
import {
  buildInspectionPackZipBytes,
  formatReportAsCsv,
  formatReportAsJson,
  REPORT_CATALOG,
  type ReportDatasetPayload,
} from '../static/labvigil-ui/src/utils/reportExporter';
import { buildZipBytes, crc32 } from '../static/labvigil-ui/src/utils/zipBuilder';

describe('M7 Zero-Dep PKZIP Builder & 12 Client-Side Reports', () => {
  it('defines all 12 required report types', () => {
    expect(REPORT_CATALOG).toHaveLength(12);
  });

  it('builds a valid uncompressed PKZIP archive with PK headers and non-zero CRC-32', () => {
    const data = new TextEncoder().encode('LabVigil QC test payload');
    expect(crc32(data)).toBeGreaterThan(0);

    const zip = buildZipBytes([
      { name: 'MANIFEST.txt', content: 'LabVigil Pack' },
      { name: 'reports/daily_qc.csv', content: 'col1,col2\n1,2\n' },
    ]);
    // Local file header signature PK\x03\x04
    expect(zip[0]).toBe(0x50);
    expect(zip[1]).toBe(0x4b);
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);

    // End of central directory signature PK\x05\x06 at tail
    const eocdOffset = zip.length - 22;
    expect(zip[eocdOffset]).toBe(0x50);
    expect(zip[eocdOffset + 1]).toBe(0x4b);
    expect(zip[eocdOffset + 2]).toBe(0x05);
    expect(zip[eocdOffset + 3]).toBe(0x06);

    const text = new TextDecoder().decode(zip);
    expect(text).toContain('MANIFEST.txt');
    expect(text).toContain('reports/daily_qc.csv');
  });

  it('formats CSV, JSON, and Inspection Pack ZIP with lab stamp and audit proof', () => {
    const header = {
      labName: 'Demo Diagnostics Lab',
      accreditationNo: 'ISO-15189-001',
      timezone: 'Africa/Lagos',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-21',
      generatedAt: '2026-12-21T10:00:00Z',
      signoffStatus: 'SIGNED',
    };
    const report: ReportDatasetPayload = {
      reportType: 'daily_qc',
      title: '1. Daily QC Report',
      header,
      rows: [{ assay: 'ALT', value: 40, verdict: 'ACCEPT' }],
    };
    const csv = formatReportAsCsv(report);
    expect(csv).toContain('Demo Diagnostics Lab');
    expect(csv).toContain('ALT,40,ACCEPT');
    expect(JSON.parse(formatReportAsJson(report)).reportType).toBe('daily_qc');

    const packZip = buildInspectionPackZipBytes({
      header,
      reports: [report],
      auditProofJson: JSON.stringify({ status: 'CHAIN_INTACT', verifiedCount: 12 }),
    });
    const decoded = new TextDecoder().decode(packZip);
    expect(decoded).toContain('audit-verification-proof.json');
    expect(decoded).toContain('CHAIN_INTACT');
    expect(decoded).toContain('reports/daily_qc.csv');
  });
});
