import { defineConfig } from 'vitest/config';

// The vault over a real database built from the migrations (the @platform/db harness): RLS, the
// grants and the audit log. Needs Postgres: `pnpm db:up`, or DATABASE_ADMIN_URL.
export default defineConfig({
  test: {
    include: ['test/**/*.db.test.ts'],
    globalSetup: ['@platform/db/testing/global-setup'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
