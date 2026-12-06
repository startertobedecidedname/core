import { defineConfig } from 'vitest/config';

// Worker boot tests against a real database built from the migrations (the @platform/db harness):
// the real roles, grants and pgboss schema.
export default defineConfig({
  test: {
    include: ['test/**/*.db.test.ts'],
    globalSetup: ['@platform/db/testing/global-setup'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
