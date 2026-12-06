// Only sign-in may connect as app_auth (ARCHITECTURE §3), the one role with grants on the identity
// tables (migration 0006). The database enforces the rest: every other role is refused on those
// tables (identity.db.test.ts). This census keeps the role itself in its place: no source outside
// packages/auth and the database package's own role plumbing may name it.
//
// Scanned: every code and SQL file under apps/, packages/ and tools/. Not scanned: tests, build
// output and the migrations (reviewed, and immutable once merged).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** Files that may name the role, besides everything under packages/auth/. */
const ALLOWED = [
  'packages/db/sql/roles.sql', // creates it
  'packages/db/src/roles.ts', // DB_ROLES
  'packages/db/src/schema/auth.ts', // the identity tables it is granted
  'packages/db/src/admin.ts', // CONNECT on a cloned database, as migration 0006
  'packages/db/src/seed/seed.ts', // the seed's fictional accounts
  'packages/db/src/cli/seed.ts',
  'packages/db/src/testing/index.ts', // TestDatabase.authDb
  'packages/db/src/testing/fixtures.ts',
];
const ALLOWED_PREFIX = 'packages/auth/';

const FORBIDDEN = /app_auth/i;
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

/** Repo-relative files under apps/, packages/ and tools/ that name the role, outside packages/auth. */
function namingFiles(root: string): string[] {
  return ['apps', 'packages', 'tools']
    .flatMap((top) => files(join(root, top)))
    .map((f) => relative(root, f).split(sep).join('/'))
    .filter((f) => !SKIPPED_PATHS.some((p) => f.startsWith(p)) && !f.startsWith(ALLOWED_PREFIX))
    .filter((f) => FORBIDDEN.test(readFileSync(join(root, f), 'utf8')))
    .sort();
}

const fixtures: string[] = [];
afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function fixture(tree: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'auth-role-scan-'));
  fixtures.push(root);
  for (const [path, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('only sign-in connects as app_auth', () => {
  it('names it in the allowed files and nowhere else', () => {
    expect(namingFiles(repoRoot)).toEqual([...ALLOWED].sort());
  });

  it('finds a planted use anywhere a source file can live, and skips auth, tests and migrations', () => {
    const root = fixture({
      'apps/api/src/routes/orders.ts': `roleUrl(base, 'app_auth', db)`,
      'packages/x/sql/fn.sql': `GRANT SELECT ON users TO APP_AUTH;`,
      'tools/y/src/a.mjs': `const role = "app_auth";`,
      'packages/auth/src/adapter.ts': `roleUrl(base, 'app_auth', db)`,
      'apps/api/test/probe.test.ts': `'app_auth'`,
      'packages/db/migrations/0009_x.sql': `GRANT SELECT ON users TO app_auth;`,
      'apps/api/src/clean.ts': 'export const ok = 1;',
    });
    expect(namingFiles(root)).toEqual([
      'apps/api/src/routes/orders.ts',
      'packages/x/sql/fn.sql',
      'tools/y/src/a.mjs',
    ]);
  });
});
