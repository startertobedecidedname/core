import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { platformPlugin } from './rules/no-literal-ui-strings.js';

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
/** Selectors for every non-static way to load a module whose specifier matches one of `regexes`. */
const dynamicLoads = (/** @type {string[]} */ regexes) =>
  regexes
    .flatMap((re) => [
      `ImportExpression[source.value=${re}]`,
      `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=${re}]`,
      `TSImportType[argument.literal.value=${re}]`,
      ...loaderCalls.map((call) => `${call}[arguments.0.value=${re}]`),
    ])
    .join(', ');
const dynamicAppImport = dynamicLoads(appSpecifiers);

// Time (ARCHITECTURE §5). Static imports: the core no-restricted-imports rule carries the app
// boundary, so these use typescript-eslint's copy of the rule, which runs independently. import(),
// require() and import types: no-restricted-syntax, next to the app boundary's selectors.
const TIME_RULE = '@typescript-eslint/no-restricted-imports';
const POLYFILL_MESSAGE =
  'Import Temporal from @platform/time (ARCHITECTURE §5). Only packages/time/src/temporal.ts ' +
  'imports the polyfill.';
const SYSTEM_CLOCK_MESSAGE =
  'Domain code gets an injected Clock (ARCHITECTURE §5). Only an app entrypoint imports ' +
  '@platform/time/system.';
const polyfillRestriction = {
  group: ['@js-temporal/polyfill', '@js-temporal/polyfill/**'],
  message: POLYFILL_MESSAGE,
};
const systemClockRestriction = { group: ['@platform/time/system'], message: SYSTEM_CLOCK_MESSAGE };
const polyfillSyntax = {
  selector: dynamicLoads(['/^@js-temporal\\x2Fpolyfill(\\x2F|$)/']),
  message: POLYFILL_MESSAGE,
};
const systemClockSyntax = {
  selector: dynamicLoads(['/^@platform\\x2Ftime\\x2Fsystem$/']),
  message: SYSTEM_CLOCK_MESSAGE,
};

/**
 * The import rules for one kind of workspace: the app boundary (packages only) and the time
 * restrictions. Both selector sets share no-restricted-syntax, so they are built together (a later
 * config object would replace the rule's options, not add to them). packages/time's
 * eslint.config.js switches the static rule off for src/temporal.ts, the one file that wraps the
 * polyfill.
 *
 * @param {'app' | 'package'} kind
 * @returns {import('eslint').Linter.Config}
 */
function importRules(kind) {
  if (kind === 'app') {
    return {
      rules: {
        [TIME_RULE]: ['error', { patterns: [polyfillRestriction] }],
        'no-restricted-syntax': ['error', polyfillSyntax],
      },
    };
  }
  return {
    rules: {
      ...packageBoundaries.rules,
      [TIME_RULE]: ['error', { patterns: [polyfillRestriction, systemClockRestriction] }],
      'no-restricted-syntax': [
        'error',
        { selector: dynamicAppImport, message: BOUNDARY_MESSAGE },
        polyfillSyntax,
        systemClockSyntax,
      ],
    },
  };
}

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
    importRules(kind),
    {
      // ARCHITECTURE §6: user-facing text in JSX goes through i18n, in apps and packages alike.
      // JSX lives only in .tsx: a .jsx file fails the typescript-only census (ARCHITECTURE §1).
      files: ['**/*.tsx'],
      plugins: { platform: platformPlugin },
      rules: { 'platform/no-literal-ui-strings': 'error' },
    },
    {
      files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    prettier,
  );
}
