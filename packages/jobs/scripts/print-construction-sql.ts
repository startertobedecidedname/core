// Prints pg-boss's construction SQL as migration 0005 holds it (between its BEGIN and END markers).
// Usage: pnpm --filter @platform/jobs print-construction-sql
// A pg-boss upgrade that changes the schema version needs a new migration from pg-boss's
// getMigrationPlans(), never an edit of 0005 (merged migrations are immutable).
import { pgBossConstructionSql, pgBossSchemaVersion } from '../src/construction.js';

const sqlText = pgBossConstructionSql();
process.stdout.write(
  `-- pg-boss schema version ${String(pgBossSchemaVersion(sqlText))}\n${sqlText}\n`,
);
