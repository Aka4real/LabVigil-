import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MANIFEST_PATH = join(process.cwd(), 'manifest.yml');
const INDEX_PATH = join(process.cwd(), 'src', 'index.ts');
const ROVO_ROUTER_PATH = join(process.cwd(), 'src', 'services', 'rovoRouter.ts');

describe('Static Forge Manifest Guardrails (manifest.yml)', () => {
  const manifest = readFileSync(MANIFEST_PATH, 'utf8');
  const indexSrc = readFileSync(INDEX_PATH, 'utf8');
  const rovoSrc = readFileSync(ROVO_ROUTER_PATH, 'utf8');

  it('preserves Runs on Atlassian zero external egress and avoids paid modules', () => {
    expect(manifest).not.toMatch(/external:\s*\n\s*fetch:/i);
    expect(manifest).not.toMatch(/@forge\/llm/i);
    expect(manifest).not.toMatch(/^\s*llm:/m);
    expect(manifest).not.toMatch(/^\s*container:/m);
    expect(manifest).toMatch(/engine:\s*mysql/);
    expect(manifest).toMatch(/name:\s*nodejs24\.x/);
  });

  it('declares only function handlers that exist as exports in src/index.ts', () => {
    const handlerMatches = [...manifest.matchAll(/handler:\s*index\.([a-zA-Z0-9_]+)/g)];
    expect(handlerMatches.length).toBeGreaterThanOrEqual(5);
    for (const m of handlerMatches) {
      const fnName = m[1]!;
      expect(
        indexSrc,
        `Missing exported handler '${fnName}' in src/index.ts`,
      ).toMatch(new RegExp(`export\\s+(?:async\\s+function|const)\\s+${fnName}\\b`));
    }
  });

  it('handles every action key in rovo:mcp and action modules inside rovoRouter.ts', () => {
    const actionBlockMatch = manifest.match(/\n  action:\n([\s\S]*?)\n  function:/);
    expect(actionBlockMatch?.[1]).toBeTruthy();
    const actionKeys = [...(actionBlockMatch?.[1] ?? '').matchAll(/^\s{4}- key:\s*([a-z0-9-]+)\s*$/gm)].map(
      (m) => m[1]!,
    );
    expect(actionKeys.length).toBeGreaterThanOrEqual(8);
    for (const key of actionKeys) {
      expect(rovoSrc, `Missing Rovo case '${key}' in rovoRouter.ts`).toContain(`case '${key}':`);
    }
  });
});
