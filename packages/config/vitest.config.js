import { defineConfig } from 'vitest/config';

// These tests run real, type-aware ESLint. The first run in each file builds the TypeScript
// program, which alone takes about 4.5 s, so the 5 s default timed out whenever the machine was
// busy (for example under the repo-wide parallel `pnpm test`).
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
