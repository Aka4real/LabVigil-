import { scanTextForPhi } from './phiGuard';
import { PHI_GUARD_BLOCKED_CODE } from './types';

export const MAX_CSV_IMPORT_ROWS = 500;

export const REQUIRED_IQC_CSV_HEADERS = ['run_timestamp', 'l1_value', 'l2_value'] as const;
export const OPTIONAL_IQC_CSV_HEADERS = ['l3_value', 'reagent_lot_number', 'operator_note'] as const;

export interface ParsedIqcCsvRow {
  rowNumber: number;
  runTimestamp: string;
  l1Value: number;
  l2Value: number;
  l3Value?: number;
  reagentLotNumber?: string;
  operatorNote?: string;
}

export interface CsvParseError {
  rowNumber: number;
  code: 'INVALID_HEADER' | 'ROW_LIMIT_EXCEEDED' | 'INVALID_COLUMN_COUNT' | 'INVALID_TIMESTAMP' | 'INVALID_NUMBER' | typeof PHI_GUARD_BLOCKED_CODE;
  message: string;
}

export interface IqcCsvParseResult {
  valid: boolean;
  rows: ParsedIqcCsvRow[];
  errors: CsvParseError[];
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * Generates a downloadable validated synthetic IQC CSV template with zero PHI.
 */
export function generateIqcCsvTemplate(): string {
  return [
    'run_timestamp,l1_value,l2_value,l3_value,reagent_lot_number,operator_note',
    '2026-12-01T08:00:00Z,6.02,9.51,,LOT-HBA1C-01,Morning routine IQC check',
    '2026-12-01T12:00:00Z,5.96,9.47,,LOT-HBA1C-01,Midday routine IQC check',
  ].join('\n');
}

/**
 * Strictly validates and parses synthetic IQC CSV uploads:
 * - Enforces required headers (`run_timestamp`, `l1_value`, `l2_value`) and rejects unknown columns
 * - Enforces row cap (`MAX_CSV_IMPORT_ROWS`)
 * - Scans every header and row through the 18-identifier HIPAA Safe Harbor guard (`PHI_GUARD_BLOCKED`)
 * - Validates ISO timestamps and finite numeric observations
 */
export function parseIqcCsv(csvText: string): IqcCsvParseResult {
  const errors: CsvParseError[] = [];
  const rows: ParsedIqcCsvRow[] = [];

  const normalized = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    return {
      valid: false,
      rows: [],
      errors: [{ rowNumber: 1, code: 'INVALID_HEADER', message: 'CSV content is empty.' }],
    };
  }

  const lines = normalized.split('\n').filter((line) => line.trim().length > 0);
  const headerLine = lines[0]!;

  // Scan header row for PHI first
  const headerPhi = scanTextForPhi(headerLine, 'csv.header');
  if (!headerPhi.safe) {
    return {
      valid: false,
      rows: [],
      errors: [{ rowNumber: 1, code: PHI_GUARD_BLOCKED_CODE, message: headerPhi.message }],
    };
  }

  const headers = parseCsvLine(headerLine).map((h) => h.toLowerCase());
  const allowedHeaders = new Set<string>([
    ...REQUIRED_IQC_CSV_HEADERS,
    ...OPTIONAL_IQC_CSV_HEADERS,
  ]);

  for (const required of REQUIRED_IQC_CSV_HEADERS) {
    if (!headers.includes(required)) {
      errors.push({
        rowNumber: 1,
        code: 'INVALID_HEADER',
        message: `Missing required CSV header '${required}'. Required headers: ${REQUIRED_IQC_CSV_HEADERS.join(', ')}.`,
      });
    }
  }
  for (const h of headers) {
    if (!allowedHeaders.has(h)) {
      errors.push({
        rowNumber: 1,
        code: 'INVALID_HEADER',
        message: `Unsupported CSV column '${h}'. Allowed columns: ${Array.from(allowedHeaders).join(', ')}.`,
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, rows: [], errors };
  }

  const dataLines = lines.slice(1);
  if (dataLines.length === 0) {
    return {
      valid: false,
      rows: [],
      errors: [{ rowNumber: 2, code: 'INVALID_HEADER', message: 'CSV contains headers but zero data rows.' }],
    };
  }

  if (dataLines.length > MAX_CSV_IMPORT_ROWS) {
    return {
      valid: false,
      rows: [],
      errors: [
        {
          rowNumber: MAX_CSV_IMPORT_ROWS + 2,
          code: 'ROW_LIMIT_EXCEEDED',
          message: `CSV exceeds maximum of ${MAX_CSV_IMPORT_ROWS} rows per import (received ${dataLines.length}).`,
        },
      ],
    };
  }

  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => colIndex.set(h, idx));

  dataLines.forEach((line, i) => {
    const rowNumber = i + 2;

    const phiCheck = scanTextForPhi(line, `csv.row_${rowNumber}`);
    if (!phiCheck.safe) {
      errors.push({
        rowNumber,
        code: PHI_GUARD_BLOCKED_CODE,
        message: phiCheck.message,
      });
      return;
    }

    const cells = parseCsvLine(line);
    if (cells.length !== headers.length) {
      errors.push({
        rowNumber,
        code: 'INVALID_COLUMN_COUNT',
        message: `Row ${rowNumber} has ${cells.length} column(s); expected ${headers.length}.`,
      });
      return;
    }

    const getCell = (name: string): string => {
      const idx = colIndex.get(name);
      return idx === undefined ? '' : (cells[idx] ?? '');
    };

    const rawTs = getCell('run_timestamp');
    const parsedTs = Date.parse(rawTs);
    if (!rawTs || Number.isNaN(parsedTs)) {
      errors.push({
        rowNumber,
        code: 'INVALID_TIMESTAMP',
        message: `Row ${rowNumber} has invalid ISO run_timestamp '${rawTs}'.`,
      });
      return;
    }

    const rawL1 = getCell('l1_value');
    const rawL2 = getCell('l2_value');
    const l1Value = Number(rawL1);
    const l2Value = Number(rawL2);
    if (rawL1 === '' || !Number.isFinite(l1Value) || rawL2 === '' || !Number.isFinite(l2Value)) {
      errors.push({
        rowNumber,
        code: 'INVALID_NUMBER',
        message: `Row ${rowNumber} requires finite numeric l1_value and l2_value.`,
      });
      return;
    }

    const rawL3 = getCell('l3_value');
    let l3Value: number | undefined;
    if (rawL3 !== '') {
      const parsedL3 = Number(rawL3);
      if (!Number.isFinite(parsedL3)) {
        errors.push({
          rowNumber,
          code: 'INVALID_NUMBER',
          message: `Row ${rowNumber} has non-numeric l3_value '${rawL3}'.`,
        });
        return;
      }
      l3Value = parsedL3;
    }

    const lot = getCell('reagent_lot_number') || undefined;
    const note = getCell('operator_note') || undefined;

    rows.push({
      rowNumber,
      runTimestamp: new Date(parsedTs).toISOString(),
      l1Value,
      l2Value,
      ...(l3Value !== undefined ? { l3Value } : {}),
      ...(lot !== undefined ? { reagentLotNumber: lot } : {}),
      ...(note !== undefined ? { operatorNote: note } : {}),
    });
  });

  return {
    valid: errors.length === 0,
    rows: errors.length === 0 ? rows : [],
    errors,
  };
}
