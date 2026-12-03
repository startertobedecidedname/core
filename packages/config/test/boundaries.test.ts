import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { createConfig } from '../eslint.js';

// ARCHITECTURE §2: an app may import packages; a package never imports an app.
const repoRoot = path.resolve(import.meta.dirname, '../../..');

async function boundaryErrors(kind: 'app' | 'package', dir: string, code: string) {
  const cwd = path.join(repoRoot, dir);
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: createConfig({ kind, tsconfigRootDir: cwd }),
  });
  const [result] = await eslint.lintText(code, { filePath: path.join(cwd, 'src/index.ts') });
  if (!result) throw new Error('ESLint returned no result');
  const fatal = result.messages.filter((m) => m.fatal === true);
  expect(fatal, JSON.stringify(fatal)).toEqual([]);
  return result.messages.filter(
    (m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax',
  );
}

describe('import boundaries', () => {
  it('fails lint when a package imports an app by name', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "import type { X } from '@platform/api';\nexport type Y = X;\n",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/never imports an app/);
  });

  it('fails lint when a package imports a file inside an app by name', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "import { x } from '@platform/web/src/thing.js';\nexport const y = x;\n",
    );
    expect(errors).toHaveLength(1);
  });

  it('fails lint when a package imports an app by relative path', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "import { x } from '../../../apps/api/src/index.js';\nexport const y = x;\n",
    );
    expect(errors).toHaveLength(1);
  });

  it.each([
    "export async function load() { return import('../../../apps/api/src/index.js'); }\n",
    "export async function load() { return import('@platform/worker'); }\n",
    // Second review of P0-02: an import type, a template literal and require forms.
    "export type Api = typeof import('@platform/api');\n",
    "export type Api = typeof import('../../../apps/api/src/index.js');\n",
    'export async function load() { return import(`@platform/api`); }\n',
    'export async function load(f: string) { return import(`../../../apps/web/${f}`); }\n',
    "declare const createRequire: (url: string) => (id: string) => unknown;\nexport const api: unknown = createRequire(import.meta.url)('@platform/api');\n",
    "export const api: unknown = require('../../../apps/api/src/index.js');\n",
  ])('fails lint when a package imports an app dynamically: %s', async (code) => {
    const errors = await boundaryErrors('package', 'packages/money', code);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/never imports an app/);
  });

  // A bound require (`const r = createRequire(…); r('…')`) cannot be traced by a selector, so a
  // package may not use createRequire at all.
  it.each(['node:module', 'module'])(
    'fails lint when a package imports createRequire from %s',
    async (from) => {
      const errors = await boundaryErrors(
        'package',
        'packages/money',
        `import { createRequire } from '${from}';\nconst r = createRequire(import.meta.url);\nexport const api: unknown = r('@platform/api');\n`,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toMatch(/createRequire/);
    },
  );

  it('allows an ordinary call with an app-like path string, such as a test fixture', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "const label = (p: string) => p;\nexport const x = label('apps/api/src/auth.ts');\n",
    );
    expect(errors).toEqual([]);
  });

  it('allows a package to import another package dynamically', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "export async function load() { return import('@platform/time'); }\n",
    );
    expect(errors).toEqual([]);
  });

  it('allows a package to import another package', async () => {
    const errors = await boundaryErrors(
      'package',
      'packages/money',
      "import { x } from '@platform/time';\nexport const y = x;\n",
    );
    expect(errors).toEqual([]);
  });

  it('allows an app to import a package', async () => {
    const errors = await boundaryErrors(
      'app',
      'apps/api',
      "import { x } from '@platform/money';\nexport const y = x;\n",
    );
    expect(errors).toEqual([]);
  });

  it('refuses an unknown kind', () => {
    expect(() => createConfig({ kind: 'library' as 'package', tsconfigRootDir: repoRoot })).toThrow(
      /kind must be/,
    );
  });
});
