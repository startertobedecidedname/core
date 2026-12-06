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

/**
 * What each file may name, by kind:
 * - `tenant`: the tenant setting, defined in schema/tenancy.ts and set by withBusiness(); the
 *   registry quotes it in the outbox-scan policy's text, which it compares with the catalog.
 * - `scan`: the outbox scan's setting (ARCHITECTURE §3), defined beside its policy, set by the
 *   scan, refused on entry by withBusiness(), and quoted by the registry.
 * - `set_config`: only withBusiness() and the scan set a setting.
 */
const KINDS = {
  tenant: /app\.business_id|TENANT_SETTING/i,
  scan: /outbox_scan/i,
  set_config: /set_config/i,
} as const;
type Kind = keyof typeof KINDS;

const ALLOWED: Readonly<Record<string, readonly Kind[]>> = {
  'packages/db/src/schema/tenancy.ts': ['tenant'],
  'packages/db/src/schema/jobs.ts': ['scan'],
  'packages/db/src/tenancy/context.ts': ['tenant', 'scan', 'set_config'],
  'packages/db/src/tenancy/outbox-scan.ts': ['scan', 'set_config'],
  'packages/db/src/tenancy/registry.ts': ['tenant', 'scan'],
};

const FORBIDDEN = /set_config|app\.business_id|TENANT_SETTING|outbox_scan/i;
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

/** `<file>: <kind>` for every kind a file names that it may not. */
function violations(root: string): string[] {
  return namingFiles(root).flatMap((f) => {
    const text = readFileSync(join(root, f), 'utf8');
    const allowed = ALLOWED[f] ?? [];
    return (Object.keys(KINDS) as Kind[])
      .filter((k) => KINDS[k].test(text) && !allowed.includes(k))
      .map((k) => `${f}: ${k}`);
  });
}

/** `<file>: <kind>` for every allowance a file no longer uses (so the list cannot go stale). */
function staleAllowances(root: string): string[] {
  return Object.entries(ALLOWED).flatMap(([f, kinds]) => {
    let text = '';
    try {
      text = readFileSync(join(root, f), 'utf8');
    } catch {
      return kinds.map((k) => `${f}: ${k}`);
    }
    return kinds.filter((k) => !KINDS[k].test(text)).map((k) => `${f}: ${k}`);
  });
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
  it('names a setting only in the allowed files, and only the kinds each is allowed', () => {
    expect(violations(repoRoot)).toEqual([]);
    expect(staleAllowances(repoRoot)).toEqual([]);
  });

  it("finds the outbox scan's setting outside its files, and the tenant setting in the scan", () => {
    const root = fixture({
      'packages/jobs/src/handler.ts': `await db.execute(sql\`set local app.outbox_scan = on\`)`,
      'packages/db/src/tenancy/outbox-scan.ts': `select set_config('app.business_id', $1, true)`,
    });
    expect(violations(root)).toEqual([
      'packages/db/src/tenancy/outbox-scan.ts: tenant',
      'packages/jobs/src/handler.ts: scan',
    ]);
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
