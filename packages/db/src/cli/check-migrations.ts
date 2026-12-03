// Migration-journal gate (QUALITY §2 gate 5). Usage: pnpm --filter @platform/db db:check-history <base>
// Checks the journal against the files, and that no migration merged on <base> was changed.
// An all-zero <base> (a first push) is compared with the empty tree: every migration is then new.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { gitIn, resolveBase } from '@platform/ci/base';
import {
  checkJournal,
  checkMigrationHistory,
  listMigrationFiles,
  MIGRATIONS_REPO_PATH,
  readBaseJournal,
  readJournal,
} from '../journal.js';
import { MIGRATIONS_FOLDER } from '../migrate.js';

const baseArg = process.argv[2];
if (!baseArg) {
  console.error('usage: check-migrations <base-ref>');
  process.exit(2);
}
const repoRoot = path.resolve(import.meta.dirname, '../../../..');
// The all-zero id of a first push becomes the empty tree: every migration is then new.
const base = resolveBase(baseArg, gitIn(repoRoot));
const git = (args: string[]) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

const headJournal = readJournal(MIGRATIONS_FOLDER);
const baseJournal = readBaseJournal(() =>
  git(['show', `${base}:${MIGRATIONS_REPO_PATH}/meta/_journal.json`]),
);
const changes = git([
  'diff',
  '--name-status',
  '--no-renames',
  base,
  'HEAD',
  '--',
  MIGRATIONS_REPO_PATH,
])
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [status = '', file = ''] = line.split('\t');
    return { status, path: file };
  });

const problems = [
  ...checkJournal(headJournal, listMigrationFiles(MIGRATIONS_FOLDER)),
  ...checkMigrationHistory({ changes, baseJournal, headJournal }),
];
if (problems.length > 0) {
  console.error(`Migration journal check failed (${String(problems.length)} problem(s)):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Migration journal check passed (${base}..HEAD).`);
