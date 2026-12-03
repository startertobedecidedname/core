// Only withBusiness() may set the tenant setting (ARCHITECTURE §3). Its after-check catches a switch
// that is left in place, but not one that is switched and restored inside fn, so source code outside
// the two tenancy files must never name the setting or call set_config at all.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** The only source files that may name the setting: its definition and withBusiness(). */
const ALLOWED = new Set([
  'packages/db/src/schema/tenancy.ts',
  'packages/db/src/tenancy/context.ts',
]);

const FORBIDDEN = /set_config|app\.business_id|TENANT_SETTING/;

function sourceFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|js|mjs|cjs)$/.test(e.name) ? [path] : [];
  });
}

/** Source files (not tests) under apps/, packages/ and tools/ that name the tenant setting. */
function settingUsers(root: string): string[] {
  const files = ['apps', 'packages', 'tools'].flatMap((top) =>
    readdirSyncSafe(join(root, top)).flatMap((pkg) => sourceFiles(join(root, top, pkg, 'src'))),
  );
  return files
    .map((f) => relative(root, f))
    .filter((f) => !ALLOWED.has(f) && FORBIDDEN.test(readFileSync(join(root, f), 'utf8')))
    .sort();
}

function readdirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

describe('the tenant setting is only set by withBusiness()', () => {
  it('no source file outside the tenancy module names it or calls set_config', () => {
    expect(settingUsers(repoRoot)).toEqual([]);
  });

  it('sees both allowed files (the scan reaches them)', () => {
    const files = ['apps', 'packages', 'tools'].flatMap((top) =>
      readdirSyncSafe(join(repoRoot, top)).flatMap((pkg) =>
        sourceFiles(join(repoRoot, top, pkg, 'src')),
      ),
    );
    const named = files
      .map((f) => relative(repoRoot, f))
      .filter((f) => FORBIDDEN.test(readFileSync(join(repoRoot, f), 'utf8')));
    expect(named.sort()).toEqual([...ALLOWED].sort());
  });
});
