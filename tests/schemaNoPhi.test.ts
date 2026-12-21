import { describe, expect, it } from 'vitest';
import { SCHEMA_MIGRATIONS } from '../src/storage/migrations';

const FORBIDDEN_PHI_COLUMNS = [
  'patient_name',
  'patient_id',
  'patient_dob',
  'patient_phone',
  'patient_email',
  'patient_address',
  'patient_mrn',
  'patient_ssn',
  'dob',
  'date_of_birth',
  'ssn',
  'social_security',
  'mrn',
  'medical_record_number',
];

function extractColumnNames(ddl: string): string[] {
  const cols: string[] = [];
  if (/^\s*CREATE\s+TABLE/i.test(ddl)) {
    const start = ddl.indexOf('(');
    const end = ddl.lastIndexOf(')');
    if (start === -1 || end === -1 || end <= start) return cols;
    const body = ddl.slice(start + 1, end);
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line) continue;
      if (/^(?:PRIMARY|UNIQUE|INDEX|KEY|CONSTRAINT|FULLTEXT|CHECK)\b/i.test(line)) {
        continue;
      }
      const match = line.match(/^`?([a-zA-Z_][a-zA-Z0-9_]*)`?\s+/);
      if (match?.[1]) {
        cols.push(match[1].toLowerCase());
      }
    }
  } else if (/^\s*ALTER\s+TABLE/i.test(ddl)) {
    const matches = ddl.matchAll(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z_][a-zA-Z0-9_]*)`?\s+/gi);
    for (const m of matches) {
      if (m[1]) cols.push(m[1].toLowerCase());
    }
  }
  return cols;
}

describe('Zero-PHI Database Schema Guardrail', () => {
  it('contains zero patient-identifying column names in any Forge SQL migration', () => {
    const violations: string[] = [];
    for (const migration of SCHEMA_MIGRATIONS) {
      const columns = extractColumnNames(migration.ddl);
      for (const col of columns) {
        if (FORBIDDEN_PHI_COLUMNS.includes(col) || /^patient_(?!tally|count|impact)/.test(col)) {
          violations.push(`${migration.name} (${migration.table}): forbidden column '${col}'`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps every migration strictly free of FOREIGN KEY and AUTO_INCREMENT DDL', () => {
    for (const migration of SCHEMA_MIGRATIONS) {
      expect(migration.ddl, migration.name).not.toMatch(/FOREIGN\s+KEY/i);
      expect(migration.ddl, migration.name).not.toMatch(/AUTO_INCREMENT/i);
    }
  });
});
