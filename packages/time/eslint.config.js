import { createConfig } from '@platform/config/eslint';

export default [
  ...createConfig({ kind: 'package', tsconfigRootDir: import.meta.dirname }),
  // The one file that wraps the Temporal polyfill (ARCHITECTURE §5).
  {
    files: ['src/temporal.ts'],
    rules: { '@typescript-eslint/no-restricted-imports': 'off' },
  },
];
