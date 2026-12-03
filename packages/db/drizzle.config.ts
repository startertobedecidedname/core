import { defineConfig } from 'drizzle-kit';

// drizzle-kit generate writes SQL migrations into ./migrations from the schema. Review every
// generated file; policies, triggers and grants are added by hand in the same migration.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  strict: true,
  verbose: true,
});
