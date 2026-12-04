import { defineConfig } from 'vitest/config';

// Unit and contract tests: the app over Fastify's inject, no database. Files named *.db.test.ts run
// under vitest.db.config.ts instead.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.db.test.ts'],
  },
});
