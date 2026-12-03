// Licence gate (QUALITY §2 gate 9). Usage: pnpm licenses:check
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkLicenses, type LicensePolicy, type LicenseReport } from '../licenses.js';

const toolDir = path.resolve(import.meta.dirname, '../..');
const repoRoot = path.resolve(toolDir, '../..');

function readPolicy(): LicensePolicy {
  const raw: unknown = JSON.parse(readFileSync(path.join(toolDir, 'license-policy.json'), 'utf8'));
  const policy = raw as Partial<LicensePolicy>;
  if (!Array.isArray(policy.allowed) || !Array.isArray(policy.exceptions)) {
    throw new Error('license-policy.json must have "allowed" and "exceptions" arrays');
  }
  for (const e of policy.exceptions) {
    if (!e.name || !e.license || !e.reason) {
      throw new Error('every licence exception needs "name", "license" and "reason"');
    }
  }
  return policy as LicensePolicy;
}

const output = execFileSync('pnpm', ['licenses', 'list', '--json'], {
  cwd: repoRoot,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const report = JSON.parse(output) as LicenseReport;
const problems = checkLicenses(report, readPolicy());
const count = Object.values(report).reduce((n, entries) => n + entries.length, 0);

if (problems.length > 0) {
  console.error(`Licence check failed (${String(problems.length)} problem(s)):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('Allowed licences and exceptions: tools/ci/license-policy.json (see docs/CI.md).');
  process.exit(1);
}
console.log(`Licence check passed: ${String(count)} packages.`);
