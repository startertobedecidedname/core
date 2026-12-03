import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Test the build that ships. use-intl's development build compiles every message with a brace,
// so a message called without its values throws there; its production build returns such a
// message as raw text. Vitest always adds the `development` export condition while testing, so
// use-intl is inlined (resolved by Vite, not Node) and its two entry points are pointed at the
// production build. test/build.test.ts checks that the production build is the one loaded.
const production = (file: string) =>
  fileURLToPath(new URL(`./node_modules/use-intl/dist/esm/production/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      'use-intl/core': production('core.js'),
      'use-intl/format-message': production('format-message/index.js'),
    },
  },
  test: {
    server: { deps: { inline: ['use-intl'] } },
  },
});
