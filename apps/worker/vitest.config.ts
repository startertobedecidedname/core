import { defineConfig } from 'vitest/config';

// Unit tests: no database. Files named *.db.test.ts run under vitest.db.config.ts instead.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.db.test.ts'],
  },
});
