// The residue-scan CLI as CI runs it (pnpm residue:scan <base>). Hermetic: git is pointed at a
// throwaway fixture repository through GIT_DIR and GIT_WORK_TREE, so the result depends only on the
// fixture, not on the rest of this repository (which the turbo cache key for this package does not
// cover).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const toolDir = path.resolve(import.meta.dirname, '..');
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const fixtures: string[] = [];

/** A one-commit repository holding `files`. */
function fixtureRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'residue-cli-'));
  fixtures.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      },
    });
  git('init', '--quiet', '--object-format=sha1');
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  git('add', '--all');
  git('commit', '--quiet', '--no-gpg-sign', '--message', 'fixture');
  return dir;
}

afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function scan(base: string, repo: string) {
  const r = spawnSync('pnpm', ['exec', 'tsx', 'src/cli/scan-residue.ts', base], {
    cwd: toolDir,
    encoding: 'utf8',
    env: { ...process.env, GIT_DIR: path.join(repo, '.git'), GIT_WORK_TREE: repo },
  });
  expect(r.error, 'the CLI could not be started').toBeUndefined();
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

describe('scan-residue CLI', () => {
  it('compares with the empty tree when the base is the all-zero id of a first push', () => {
    const r = scan('0'.repeat(40), fixtureRepo({ 'clean.ts': 'export const ok = 1;\n' }));
    expect(r.output).not.toMatch(/bad object/);
    expect(r.output).toContain(`Mutation-residue scan passed (${EMPTY_TREE}..HEAD)`);
    expect(r.status).toBe(0);
  }, 60_000);

  it('then scans the whole tree, so residue anywhere in it fails', () => {
    // Split so that this file itself carries no residue.
    const planted = ['  return a &', '& false;'].join('');
    const repo = fixtureRepo({ 'planted.ts': `export function f(a: boolean) {\n${planted}\n}\n` });
    const r = scan('0'.repeat(40), repo);
    expect(r.output).toMatch(/planted\.ts:2 +\[/);
    expect(r.status).toBe(1);
  }, 60_000);

  it('still fails on a base that git cannot resolve', () => {
    const r = scan('no-such-ref', fixtureRepo({ 'clean.ts': 'export const ok = 1;\n' }));
    expect(r.output).toMatch(/unknown revision|bad revision|bad object|ambiguous argument/);
    expect(r.status).not.toBe(0);
  }, 60_000);
});
