// Only withBusiness() may set the tenant setting (ARCHITECTURE §3). Its after-check catches a switch
// that is left in place, but not one that is switched and restored inside fn, so no source outside
// the tenancy module may name the setting or call set_config at all.
//
// Scanned: every code and SQL file under apps/, packages/ and tools/, at any depth (Next.js app/
// folders included). Not scanned: tests (they probe the guards on purpose), build output, and the
// migrations, whose policies name the setting and which are reviewed and immutable once merged.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** The only files that may name the setting: its definition and withBusiness(). */
const ALLOWED = new Set([
  'packages/db/src/schema/tenancy.ts',
  'packages/db/src/tenancy/context.ts',
  // The outbox scan's own setting (ARCHITECTURE §3): set_config, never the tenant setting.
  'packages/db/src/tenancy/outbox-scan.ts',
]);

const FORBIDDEN = /set_config|app\.business_id|TENANT_SETTING/i;
const SCANNED = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|sql)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'test', 'tests']);
const SKIPPED_PATHS = ['packages/db/migrations/'];

function files(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    if (e.name.startsWith('.') || SKIPPED_DIRS.has(e.name)) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path);
    return SCANNED.test(e.name) && !/\.test\.[a-z]+$/.test(e.name) ? [path] : [];
  });
}

/** Repo-relative files (forward slashes) under apps/, packages/ and tools/ that name the setting. */
function namingFiles(root: string): string[] {
  return ['apps', 'packages', 'tools']
    .flatMap((top) => files(join(root, top)))
    .map((f) => relative(root, f).split(sep).join('/'))
    .filter((f) => !SKIPPED_PATHS.some((p) => f.startsWith(p)))
    .filter((f) => FORBIDDEN.test(readFileSync(join(root, f), 'utf8')))
    .sort();
}

const fixtures: string[] = [];
afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function fixture(tree: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'setting-scan-'));
  fixtures.push(root);
  for (const [path, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('the tenant setting is only set by withBusiness()', () => {
  it('names it in the two allowed files and nowhere else', () => {
    expect(namingFiles(repoRoot)).toEqual([...ALLOWED].sort());
  });

  it('finds a planted use anywhere a source file can live, and skips tests and migrations', () => {
    const root = fixture({
      'apps/web/app/page.tsx': `await sql\`select set_config('x', 'y', true)\``,
      'apps/api/lib/deep/nested/helper.ts': `const k = 'app.business_id';`,
      'packages/x/sql/fn.sql': `SELECT SET_CONFIG('app.business_id', '', true);`,
      'tools/y/src/a.mjs': `import { TENANT_SETTING } from '@platform/db';`,
      'apps/api/test/probe.test.ts': `set_config('app.business_id', 'x', true)`,
      'apps/api/src/probe.test.ts': `set_config('app.business_id', 'x', true)`,
      'packages/db/migrations/0009_x.sql': `current_setting('app.business_id', true)`,
      'apps/api/src/clean.ts': 'export const ok = 1;',
    });
    expect(namingFiles(root)).toEqual([
      'apps/api/lib/deep/nested/helper.ts',
      'apps/web/app/page.tsx',
      'packages/x/sql/fn.sql',
      'tools/y/src/a.mjs',
    ]);
  });
});
