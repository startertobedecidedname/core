// pg-boss's own construction SQL, as migration 0002 holds it. pg-boss can create and migrate its
// schema itself at start, but here the schema is created by a reviewed SQL migration run by
// app_owner, like every other object (ARCHITECTURE §1, CI.md §3), and the worker starts pg-boss with
// `migrate: false` and `createSchema: false`. pg-boss checks the schema version at start.
//
// Source: pg-boss's `getConstructionPlans(schema)` (https://pgboss.io, "Migrations and schema
// management"). Its SQL runs in a transaction of its own (BEGIN ... COMMIT); the migrator already
// runs each migration in one transaction, so those two lines are dropped and nothing else changes.
import { getConstructionPlans } from 'pg-boss';

/** The schema pg-boss's tables live in. */
export const PGBOSS_SCHEMA = 'pgboss';

/** pg-boss's construction SQL for PGBOSS_SCHEMA, without its own BEGIN and COMMIT. */
export function pgBossConstructionSql(): string {
  const plan = getConstructionPlans(PGBOSS_SCHEMA, { createSchema: true });
  const lines = plan.split('\n');
  const begin = lines.findIndex((l) => l.trim() === 'BEGIN;');
  const commit = lines.findLastIndex((l) => l.trim() === 'COMMIT;');
  if (begin < 0 || commit <= begin) {
    throw new Error('pg-boss construction SQL: expected one BEGIN ... COMMIT block');
  }
  return [...lines.slice(begin + 1, commit)].join('\n').trim();
}

/** The pg-boss schema version that the construction SQL installs. */
export function pgBossSchemaVersion(sqlText: string = pgBossConstructionSql()): number {
  const match = /INSERT INTO \w+\.version\(version\) VALUES \('(\d+)'\);/.exec(sqlText);
  if (match?.[1] === undefined) throw new Error('pg-boss construction SQL: no version insert');
  return Number.parseInt(match[1], 10);
}
