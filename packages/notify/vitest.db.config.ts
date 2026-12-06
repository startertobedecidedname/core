import { defineConfig } from 'vitest/config';

// Notification tests against a real database built from the migrations (the @platform/db harness):
// the real roles, grants and triggers, the outbox, and pg-boss for the end-to-end delivery test.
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
