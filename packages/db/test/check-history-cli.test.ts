// The journal-check CLI as CI runs it (db:check-history <base>), on this repository.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const packageDir = path.resolve(import.meta.dirname, '..');

function checkHistory(base: string) {
  const r = spawnSync('pnpm', ['exec', 'tsx', 'src/cli/check-migrations.ts', base], {
    cwd: packageDir,
    encoding: 'utf8',
  });
  expect(r.error, 'the CLI could not be started').toBeUndefined();
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

describe('check-migrations CLI', () => {
  it('checks every migration as new when the base is the all-zero id of a first push', () => {
    const r = checkHistory('0'.repeat(40));
    expect(r.output).not.toMatch(/bad object/);
    expect(r.output).toMatch(
      /Migration journal check passed \(4b825dc642cb6eb9a060e54bf8d69288fbee4904\.\.HEAD\)/,
    );
    expect(r.status).toBe(0);
  }, 60_000);

  it('still fails on a base that git cannot resolve', () => {
    const r = checkHistory('no-such-ref');
    expect(r.output).toMatch(/unknown revision|bad revision|bad object|invalid object name/);
    expect(r.status).not.toBe(0);
  }, 60_000);
});
