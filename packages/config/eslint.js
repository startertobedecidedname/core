import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Workspace names of the apps. A package never imports one of these (ARCHITECTURE §2). */
export const APP_PACKAGES = [
  '@platform/api',
  '@platform/worker',
  '@platform/web',
  '@platform/business',
];

const BOUNDARY_MESSAGE =
  'A package never imports an app (ARCHITECTURE §2). Move the shared code into a package.';

// no-restricted-imports covers only static imports and re-exports. These selectors cover the other
// ways to load a module: import() with a string or a template literal, a TypeScript import type
// (`typeof import('…')`), and the CommonJS loaders: require('…'), require.resolve('…') and
// createRequire(…)('…'). Selector regexes cannot contain a literal slash, so it is written as \x2F.
const appNames = APP_PACKAGES.map((name) => name.replace('@platform/', '')).join('|');
const appSpecifiers = [`/(^|\\x2F)apps\\x2F/`, `/^@platform\\x2F(${appNames})(\\x2F|$)/`];
const loaderCalls = [
  "CallExpression[callee.name='require']",
  "CallExpression[callee.object.name='require']",
  "CallExpression[callee.type='CallExpression'][callee.callee.name='createRequire']",
];
const dynamicAppImport = appSpecifiers
  .flatMap((re) => [
    `ImportExpression[source.value=${re}]`,
    `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=${re}]`,
    `TSImportType[argument.literal.value=${re}]`,
    ...loaderCalls.map((call) => `${call}[arguments.0.value=${re}]`),
  ])
  .join(', ');

/** @type {import('eslint').Linter.Config} */
const packageBoundaries = {
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: [...APP_PACKAGES, ...APP_PACKAGES.map((name) => `${name}/**`), '**/apps/**'],
            message: BOUNDARY_MESSAGE,
          },
        ],
        // A bound loader (`const r = createRequire(…); r('…')`) cannot be traced by a selector, so
        // packages do not use createRequire at all.
        paths: ['node:module', 'module'].map((name) => ({
          name,
          importNames: ['createRequire'],
          message:
            'Packages do not use createRequire: a bound require can load an app unseen by lint ' +
            '(ARCHITECTURE §2). Use import or import().',
        })),
      },
    ],
    'no-restricted-syntax': ['error', { selector: dynamicAppImport, message: BOUNDARY_MESSAGE }],
  },
};

/**
 * Shared ESLint preset. Every app and package has an eslint.config.js that calls this with its
 * kind, so the rules that depend on where code lives (import boundaries) are explicit.
 *
 * @param {{ kind: 'app' | 'package'; tsconfigRootDir: string }} options
 */
export function createConfig({ kind, tsconfigRootDir }) {
  if (kind !== 'app' && kind !== 'package') {
    throw new Error(`createConfig: kind must be 'app' or 'package', got ${String(kind)}`);
  }

  return defineConfig(
    { ignores: ['dist/**', 'coverage/**', '.turbo/**', 'node_modules/**'] },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    {
      languageOptions: {
        globals: globals.node,
        parserOptions: {
          projectService: { allowDefaultProject: ['*.js'] },
          tsconfigRootDir,
        },
      },
      rules: {
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'all' },
        ],
        '@typescript-eslint/consistent-type-imports': 'error',
      },
    },
    kind === 'package' ? packageBoundaries : {},
    {
      files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    prettier,
  );
}
