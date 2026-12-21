import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ENGINE_DIR = join(process.cwd(), 'src', 'engine');

const FORBIDDEN_IMPORT_PATTERNS = [
  /from\s+['"]@forge\//,
  /require\s*\(\s*['"]@forge\//,
  /from\s+['"]react(?:-dom)?['"]/,
  /from\s+['"]\.\.\/storage\//,
  /from\s+['"]\.\.\/services\//,
  /from\s+['"]\.\.\/\.\.\/static\//,
];

describe('Pure Clinical Engine Boundary (src/engine/)', () => {
  const files = readdirSync(ENGINE_DIR).filter((f) => f.endsWith('.ts'));

  it('has TypeScript modules inside src/engine/', () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
  });

  it('contains zero @forge/*, React, storage, or service imports in any engine module', () => {
    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(join(ENGINE_DIR, file), 'utf8');
      for (const pattern of FORBIDDEN_IMPORT_PATTERNS) {
        if (pattern.test(content)) {
          violations.push(`${file} matched forbidden import pattern ${pattern}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
