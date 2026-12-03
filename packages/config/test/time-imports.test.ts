import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { createConfig } from '../eslint.js';

// ARCHITECTURE §5: Temporal comes from @platform/time, never from the polyfill directly, and only
// app entrypoints import the system clock (@platform/time/system).
const repoRoot = path.resolve(import.meta.dirname, '../../..');
// Static imports: typescript-eslint's no-restricted-imports. import(), require() and import types:
// no-restricted-syntax, as for the app boundary.
const RULES = ['@typescript-eslint/no-restricted-imports', 'no-restricted-syntax'];

async function importErrors(
  dir: string,
  code: string,
  options: { kind?: 'app' | 'package'; file?: string } = {},
) {
  const cwd = path.join(repoRoot, dir);
  // With a kind, lint with the preset alone; without one, with the package's own eslint.config.js.
  const eslint =
    options.kind === undefined
      ? new ESLint({ cwd })
      : new ESLint({
          cwd,
          overrideConfigFile: true,
          overrideConfig: createConfig({ kind: options.kind, tsconfigRootDir: cwd }),
        });
  const [result] = await eslint.lintText(code, {
    filePath: path.join(cwd, options.file ?? 'src/index.ts'),
  });
  if (!result) throw new Error('ESLint returned no result');
  const fatal = result.messages.filter((m) => m.fatal === true);
  expect(fatal, JSON.stringify(fatal)).toEqual([]);
  return result.messages.filter((m) => m.ruleId !== null && RULES.includes(m.ruleId));
}

const POLYFILL = "import { Temporal } from '@js-temporal/polyfill';\nexport const t = Temporal;\n";

describe('Temporal polyfill imports', () => {
  it.each([
    ['package', 'packages/money'],
    ['app', 'apps/api'],
  ] as const)('fail lint in a %s', async (kind, dir) => {
    const errors = await importErrors(dir, POLYFILL, { kind });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/@platform\/time/);
  });

  it('fail lint for a deep import of the polyfill', async () => {
    const errors = await importErrors(
      'packages/money',
      "import { Temporal } from '@js-temporal/polyfill/lib/index.js';\nexport const t = Temporal;\n",
      { kind: 'package' },
    );
    expect(errors).toHaveLength(1);
  });

  it('pass in the one file of @platform/time that wraps the polyfill', async () => {
    const errors = await importErrors(
      'packages/time',
      "export { Temporal } from '@js-temporal/polyfill';\n",
      { file: 'src/temporal.ts' },
    );
    expect(errors).toEqual([]);
  });

  it('fail in any other file of @platform/time', async () => {
    const errors = await importErrors('packages/time', POLYFILL, { file: 'src/zoned.ts' });
    expect(errors).toHaveLength(1);
  });
});

describe('system clock imports', () => {
  const SYSTEM =
    "import { systemClock } from '@platform/time/system';\nexport const now = systemClock.now();\n";

  it('fail lint in a package: domain code gets an injected Clock', async () => {
    const errors = await importErrors('packages/money', SYSTEM, { kind: 'package' });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/Clock/);
  });

  it('pass in an app, where the entrypoint wires the clock', async () => {
    const errors = await importErrors('apps/api', SYSTEM, { kind: 'app' });
    expect(errors).toEqual([]);
  });
});

describe('dynamic imports of the polyfill and the system clock', () => {
  const POLYFILL_FORMS = [
    "export async function load() { return import('@js-temporal/polyfill'); }\n",
    'export async function load() { return import(`@js-temporal/polyfill`); }\n',
    "export type T = typeof import('@js-temporal/polyfill');\n",
    "export const t: unknown = require('@js-temporal/polyfill');\n",
    "export async function load() { return import('@js-temporal/polyfill/lib/index.js'); }\n",
  ];

  it.each(POLYFILL_FORMS)('fail lint in a package: %s', async (code) => {
    const errors = await importErrors('packages/money', code, { kind: 'package' });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/@platform\/time/);
  });

  it.each(POLYFILL_FORMS)('fail lint in an app: %s', async (code) => {
    const errors = await importErrors('apps/api', code, { kind: 'app' });
    expect(errors).toHaveLength(1);
  });

  it.each([
    "export async function load() { return import('@platform/time/system'); }\n",
    "export type S = typeof import('@platform/time/system');\n",
    "export const s: unknown = require('@platform/time/system');\n",
  ])('the system clock fails lint in a package: %s', async (code) => {
    const errors = await importErrors('packages/money', code, { kind: 'package' });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/Clock/);
  });

  it('the system clock may be loaded dynamically in an app', async () => {
    const errors = await importErrors(
      'apps/api',
      "export async function load() { return import('@platform/time/system'); }\n",
      { kind: 'app' },
    );
    expect(errors).toEqual([]);
  });

  it('@platform/time itself may be loaded dynamically anywhere', async () => {
    const errors = await importErrors(
      'packages/money',
      "export async function load() { return import('@platform/time'); }\n",
      { kind: 'package' },
    );
    expect(errors).toEqual([]);
  });
});
