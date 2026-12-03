// The residue-scan CLI as CI runs it (pnpm residue:scan <base>), on this repository.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const toolDir = path.resolve(import.meta.dirname, '..');

function scan(base: string) {
  const r = spawnSync('pnpm', ['exec', 'tsx', 'src/cli/scan-residue.ts', base], {
    cwd: toolDir,
    encoding: 'utf8',
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

describe('scan-residue CLI', () => {
  it('scans the whole tree when the base is the all-zero id of a first push', () => {
    const r = scan('0'.repeat(40));
    expect(r.output).not.toMatch(/bad object/);
    expect(r.output).toMatch(
      /Mutation-residue scan passed \(4b825dc642cb6eb9a060e54bf8d69288fbee4904\.\.HEAD\)/,
    );
    expect(r.status).toBe(0);
  }, 60_000);

  it('still fails on a base that git cannot resolve', () => {
    const r = scan('no-such-ref');
    expect(r.status).not.toBe(0);
  }, 60_000);
});
