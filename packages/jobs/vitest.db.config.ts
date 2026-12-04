import { defineConfig } from 'vitest/config';

// Queue tests against a real database built from the migrations (the @platform/db harness): the
// pgboss schema of migration 0002, the real roles and grants, and pg-boss itself.
export default defineConfig({
  test: {
    include: ['test/**/*.db.test.ts'],
    globalSetup: ['@platform/db/testing/global-setup'],
    fileParallelism: true,
    maxWorkers: 4,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
