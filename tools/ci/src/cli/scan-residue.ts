// Mutation-residue gate (QUALITY §2 gate 13). Usage: pnpm residue:scan <base-ref>
// Scans the lines added between <base-ref> and HEAD. An all-zero base (a first push) scans the
// whole tree.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gitIn, resolveBase } from '../base.js';
import { scanDiff, type ResidueAllowEntry } from '../residue.js';

const toolDir = path.resolve(import.meta.dirname, '../..');
const repoRoot = path.resolve(toolDir, '../..');

const baseArg = process.argv[2] ?? process.env.RESIDUE_BASE;
if (!baseArg) {
  console.error('usage: pnpm residue:scan <base-ref>   (or set RESIDUE_BASE)');
  process.exit(2);
}
// The all-zero id of a first push becomes the empty tree (src/base.ts).
const base = resolveBase(baseArg, gitIn(repoRoot));

const allowlist = JSON.parse(
  readFileSync(path.join(toolDir, 'residue-allowlist.json'), 'utf8'),
) as ResidueAllowEntry[];
for (const entry of allowlist) {
  if (!entry.file || !entry.rule || !entry.match || !entry.reason) {
    throw new Error('every residue allow-list entry needs "file", "rule", "match" and "reason"');
  }
}

const diff = execFileSync(
  'git',
  [
    '-c',
    'core.quotePath=false',
    'diff',
    '--unified=1',
    '--no-color',
    '--no-ext-diff',
    base,
    'HEAD',
  ],
  { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
);
const findings = scanDiff(diff, allowlist);

if (findings.length > 0) {
  console.error(`Mutation-residue scan failed (${String(findings.length)} finding(s)):`);
  for (const f of findings) console.error(`  ${f.file}:${String(f.line)}  [${f.rule}]  ${f.text}`);
  console.error(
    'Remove the residue, or allow-list it with a reason in tools/ci/residue-allowlist.json.',
  );
  process.exit(1);
}
console.log(`Mutation-residue scan passed (${base}..HEAD).`);
