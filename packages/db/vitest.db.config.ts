import { defineConfig } from 'vitest/config';

// DB integration tests. The global setup migrates a template database once per run; each test file
// clones it (useTestDatabase). Needs Postgres: `pnpm db:up`, or DATABASE_ADMIN_URL.
export default defineConfig({
  test: {
    include: ['test/**/*.db.test.ts'],
    globalSetup: ['./src/testing/global-setup.ts'],
    fileParallelism: true,
    // The default worker count follows the CPU count, which is 1 worker on a 2-vCPU CI runner: the
    // files would then run one after another and the parallel-isolation test would prove nothing
    // (it fails instead). DB tests mostly wait on Postgres, so more workers than CPUs is fine.
    maxWorkers: 4,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
