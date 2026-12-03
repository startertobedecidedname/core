// Vitest global setup for DB integration tests: runs once per test run. It creates a template
// database, applies every SQL migration to it as app_owner, and hands its name to the test files.
// Each test file then clones the template (useTestDatabase). The run's databases are dropped at
// the end.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { createDatabase, dropRunDatabases, ensureRoles, randomId, withAdmin } from '../admin.js';
import { runMigrations } from '../migrate.js';
import { adminUrlFromEnv, roleUrl } from '../roles.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /** scratchDir: a folder for this run only, removed at the end of the run. */
    platformDb: { adminUrl: string; template: string; runId: string; scratchDir: string };
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const adminUrl = adminUrlFromEnv();
  const runId = randomId();
  const prefix = `pt_${runId}_`;
  const template = `${prefix}tpl`;
  const scratchDir = mkdtempSync(path.join(tmpdir(), `platform-db-${runId}-`));

  const teardown = async () => {
    rmSync(scratchDir, { recursive: true, force: true });
    await withAdmin(adminUrl, (client) => dropRunDatabases(client, prefix));
  };

  try {
    await withAdmin(adminUrl, async (client) => {
      await ensureRoles(client);
      await createDatabase(client, template);
    });
    await runMigrations(roleUrl(adminUrl, 'app_owner', template));
  } catch (error) {
    await teardown().catch(() => undefined);
    throw error;
  }

  project.provide('platformDb', { adminUrl, template, runId, scratchDir });
  return teardown;
}
