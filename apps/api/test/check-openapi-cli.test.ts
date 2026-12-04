// The contract CLI as CI runs it (openapi:check <base>). The base's contract is read from a
// throwaway fixture repository (git is pointed at it through GIT_DIR), so the result depends only on
// the fixture and on this package's routes.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateOpenApi } from '../src/openapi.js';
import { serialise, SNAPSHOT_REPO_PATH } from '../src/cli/snapshot.js';

const apiDir = path.resolve(import.meta.dirname, '..');
const fixtures: string[] = [];

/** A one-commit repository whose contract file is `contract` (or none), and that commit's id. */
function fixtureRepo(contract: string | undefined): { repo: string; sha: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'contract-cli-'));
  fixtures.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      },
    }).trim();
  git('init', '--quiet', '--object-format=sha1');
  writeFileSync(path.join(dir, 'README'), 'fixture\n');
  if (contract !== undefined) {
    mkdirSync(path.join(dir, path.dirname(SNAPSHOT_REPO_PATH)), { recursive: true });
    writeFileSync(path.join(dir, SNAPSHOT_REPO_PATH), contract);
  }
  git('add', '--all');
  git('commit', '--quiet', '--no-gpg-sign', '--message', 'fixture');
  return { repo: dir, sha: git('rev-parse', 'HEAD') };
}

afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function check(base: string, repo: string) {
  const r = spawnSync('pnpm', ['exec', 'tsx', 'src/cli/check-openapi.ts', base], {
    cwd: apiDir,
    encoding: 'utf8',
    env: { ...process.env, GIT_DIR: path.join(repo, '.git') },
  });
  expect(r.error, 'the CLI could not be started').toBeUndefined();
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

let current: Awaited<ReturnType<typeof generateOpenApi>>;
beforeAll(async () => {
  current = await generateOpenApi();
});

describe('openapi:check CLI', () => {
  it('passes against a base with the same contract', () => {
    const { repo, sha } = fixtureRepo(serialise(current));
    const r = check(sha, repo);
    expect(r.output).toContain('API contract check passed');
    expect(r.status).toBe(0);
  }, 60_000);

  it('passes against a base with no contract yet, and against the all-zero base', () => {
    const { repo, sha } = fixtureRepo(undefined);
    expect(check(sha, repo).status).toBe(0);
    expect(check('0'.repeat(40), repo).status).toBe(0);
  }, 60_000);

  it('fails when the base had an operation that is gone, at the same major version', () => {
    const base = structuredClone(current);
    base.paths['/removed-since'] = { get: { responses: { 200: { description: 'ok' } } } };
    const { repo, sha } = fixtureRepo(serialise(base));
    const r = check(sha, repo);
    expect(r.output).toContain('GET /removed-since: operation removed');
    expect(r.output).toContain('breaking changes need a new major version');
    expect(r.status).toBe(1);
  }, 60_000);

  it('fails loudly on a base whose contract file is not valid JSON, never as "no base"', () => {
    const { repo, sha } = fixtureRepo('{ "openapi": "3.0.3", ');
    const r = check(sha, repo);
    expect(r.output).not.toContain('API contract check passed');
    expect(r.status).not.toBe(0);
  }, 60_000);

  it('fails loudly on a base that git cannot resolve', () => {
    const { repo } = fixtureRepo(undefined);
    const r = check('no-such-ref', repo);
    expect(r.output).toMatch(/no-such-ref/);
    expect(r.status).not.toBe(0);
  }, 60_000);
});
