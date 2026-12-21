/**
 * Client-side zero-egress formatter for all 12 LabVigil downloadable reports
 * and the Inspection Pack (ZIP).
 */

import { buildZipBlob, buildZipBytes, type ZipEntryInput } from './zipBuilder';

export const REPORT_CATALOG = [
  { id: 'daily_qc', title: '1. Daily QC Report' },
  { id: 'weekly_summary', title: '2. Weekly QC Summary' },
  { id: 'monthly_performance', title: '3. Monthly QC Performance Report' },
  { id: 'levey_jennings', title: '4. Levey-Jennings Chart Report' },
  { id: 'westgard_violations', title: '5. Westgard Violation Report' },
  { id: 'reagent_lot_history', title: '6. Reagent Lot History (EP26)' },
  { id: 'qc_lot_history', title: '7. QC Material Lot History' },
  { id: 'calibration_history', title: '8. Calibration History' },
  { id: 'equipment_maintenance', title: '9. Equipment Performance & Maintenance' },
  { id: 'investigation_capa', title: '10. Investigation & CAPA Report' },
  { id: 'inventory_burnrate', title: '11. Inventory, Burn-Rate & Expiry' },
  { id: 'personnel_competency', title: '12. Personnel Activity & Competency' },
] as const;

export type ReportTypeId = (typeof REPORT_CATALOG)[number]['id'];

export interface ReportHeaderStamp {
  labName: string;
  accreditationNo: string | null;
  timezone: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  signoffStatus: string;
}

export interface ReportDatasetPayload {
  reportType: ReportTypeId | 'inspection_pack';
  title: string;
  header: ReportHeaderStamp;
  rows: Array<Record<string, unknown>>;
  auditProof?: { status: string; verifiedCount: number; latestHash: string | null };
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function formatReportAsCsv(report: ReportDatasetPayload): string {
  const meta = [
    `# ${report.title}`,
    `# Lab: ${report.header.labName} | Accreditation: ${report.header.accreditationNo ?? 'N/A'}`,
    `# Period (${report.header.timezone}): ${report.header.periodStart} to ${report.header.periodEnd}`,
    `# Generated: ${report.header.generatedAt} | Status: ${report.header.signoffStatus}`,
    '# Designed to support ISO 15189-style record keeping and review. Zero patient identifiers stored.',
  ];
  if (report.rows.length === 0) {
    return [...meta, 'no_records', ''].join('\n');
  }
  const cols = Array.from(new Set(report.rows.flatMap((r) => Object.keys(r))));
  const headerLine = cols.map(escapeCsvCell).join(',');
  const dataLines = report.rows.map((r) => cols.map((c) => escapeCsvCell(r[c])).join(','));
  return [...meta, headerLine, ...dataLines].join('\n');
}

export function formatReportAsJson(report: ReportDatasetPayload): string {
  return JSON.stringify(report, null, 2);
}

export function buildInspectionPackEntries(params: {
  header: ReportHeaderStamp;
  reports: ReportDatasetPayload[];
  auditProofJson: string;
  readmeSummary?: string;
}): ZipEntryInput[] {
  const entries: ZipEntryInput[] = [
    {
      name: 'MANIFEST.txt',
      content: [
        'LabVigil Inspection Pack',
        `Lab: ${params.header.labName}`,
        `Accreditation No.: ${params.header.accreditationNo ?? 'N/A'}`,
        `Period (${params.header.timezone}): ${params.header.periodStart} to ${params.header.periodEnd}`,
        `Generated: ${params.header.generatedAt}`,
        `Sign-Off Status: ${params.header.signoffStatus}`,
        'Compliance Posture: Designed to support ISO 15189-style record keeping and review. Zero patient identifiers stored.',
        params.readmeSummary ?? '',
      ].join('\n'),
    },
    { name: 'audit-verification-proof.json', content: params.auditProofJson },
  ];
  for (const r of params.reports) {
    entries.push({ name: `reports/${r.reportType}.csv`, content: formatReportAsCsv(r) });
  }
  return entries;
}

export function buildInspectionPackZipBytes(params: Parameters<typeof buildInspectionPackEntries>[0]): Uint8Array {
  return buildZipBytes(buildInspectionPackEntries(params));
}

export function buildInspectionPackZipBlob(params: Parameters<typeof buildInspectionPackEntries>[0]): Blob {
  return buildZipBlob(buildInspectionPackEntries(params));
}
