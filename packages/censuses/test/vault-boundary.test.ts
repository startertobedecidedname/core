import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import { listSourceFiles, readSourceFiles, repoRoot } from '../src/source-files.js';
import { checkVaultBoundary } from '../src/vault-boundary.js';

function check(sources: Record<string, string>) {
  return checkVaultBoundary(Object.entries(sources).map(([path, text]) => ({ path, text }))).map(
    (f) => `${f.file}:${String(f.line)} ${f.rule}`,
  );
}

describe('vault boundary census', () => {
  it('finds nothing in the repository', () => {
    const root = repoRoot();
    const findings = checkVaultBoundary(readSourceFiles(root, listSourceFiles(root)));
    expect(findings.map(formatFinding)).toEqual([]);
  }, 30_000); // parses every source file in the repository

  it('allows the public entry point, and anything inside packages/vault', () => {
    expect(
      check({
        'apps/api/src/a.ts': `import { createVault } from '@platform/vault';\nexport const v = createVault;`,
        'packages/payments/src/b.ts': `export { DevKeyProvider } from '@platform/vault';`,
        'packages/vault/src/envelope.ts': `import { createDecipheriv } from 'node:crypto';`,
        'packages/vault/src/aws.ts': `import { DecryptCommand } from '@aws-sdk/client-kms';`,
        'packages/vault/test/x.test.ts': `import { open } from '../src/envelope.js';`,
      }),
    ).toEqual([]);
  });

  it('finds a planted reach into the vault in every import form', () => {
    expect(
      check({
        'apps/api/src/a.ts': `import { open } from '@platform/vault/src/envelope.js';`,
        'apps/api/src/b.ts': `export * from '@platform/vault/src/envelope.js';`,
        'apps/api/src/c.ts': `const m = await import('@platform/vault/src/vault.js');`,
        'apps/worker/src/d.cjs': `const m = require('../../../packages/vault/src/envelope.js');`,
        'packages/payments/src/e.ts': `import type { Sealed } from '../../vault/src/envelope.js';`,
        'packages/payments/src/f.ts': `type T = import('../../vault/src/envelope.js').Sealed;`,
        'packages/payments/src/g.ts': `import x = require('../../vault/src/vault.js');`,
        'packages/vaultish/src/h.ts': `import { a } from '../../vaultish/src/a.js';`,
      }),
    ).toEqual([
      'apps/api/src/a.ts:1 vault/internal-import',
      'apps/api/src/b.ts:1 vault/internal-import',
      'apps/api/src/c.ts:1 vault/internal-import',
      'apps/worker/src/d.cjs:1 vault/internal-import',
      'packages/payments/src/e.ts:1 vault/internal-import',
      'packages/payments/src/f.ts:1 vault/internal-import',
      'packages/payments/src/g.ts:1 vault/internal-import',
    ]);
  });

  it('finds the KMS client and decrypt primitives outside the vault, but not in strings or comments', () => {
    expect(
      check({
        'apps/api/src/a.ts': `import { KMSClient } from '@aws-sdk/client-kms';`,
        'apps/worker/src/b.ts': `import { createDecipheriv } from 'node:crypto';`,
        'apps/worker/src/c.ts': `import * as c from 'node:crypto';\nconst d = c.createDecipheriv;`,
        'apps/worker/src/d.ts': `import c from 'node:crypto';\nconst d = c['createDecipheriv'];`,
        'apps/web/app/e.tsx': `export async function f(k: CryptoKey, b: ArrayBuffer) {\n  return crypto.subtle.decrypt({ name: 'AES-GCM' }, k, b);\n}`,
        'apps/api/src/clean.ts': `// createDecipheriv is not used here\nexport const t = 'createDecipheriv @aws-sdk/client-kms';\nexport const decrypt = (x: { decrypt(): void }) => x.decrypt();`,
      }),
    ).toEqual([
      'apps/api/src/a.ts:1 vault/kms-import',
      'apps/web/app/e.tsx:2 vault/decipher',
      'apps/worker/src/b.ts:1 vault/decipher',
      'apps/worker/src/c.ts:2 vault/decipher',
      'apps/worker/src/d.ts:2 vault/decipher',
    ]);
  });

  it('finds the evasions review found: subpaths, loaders, Decipheriv, subtle by index, unwrap', () => {
    expect(
      check({
        'apps/api/src/a.ts': `import { KMSClient } from '@aws-sdk/client-kms/dist-cjs/index.js';`,
        'apps/api/src/b.ts': `import { createRequire } from 'node:module';\nconst r = createRequire(import.meta.url);\nconst kms = r('@aws-sdk/client-kms');`,
        'apps/api/src/c.ts': `export const load = (m: string) => import(m);`,
        'apps/api/src/d.cjs': `const name = 'x';\nmodule.exports = require(name);`,
        'apps/worker/src/e.ts': `import * as c from 'node:crypto';\nconst d = new c.Decipheriv('aes-256-gcm', k, n);`,
        'apps/worker/src/f.ts': `import c from 'node:crypto';\nconst d = c['createDe' + 'cipheriv'];`,
        'apps/web/app/g.ts': `const s = crypto.subtle;\nexport const h = s['decrypt'];`,
        'apps/web/app/h.ts': `export const i = crypto.subtle['decrypt'];`,
        'apps/web/app/i.ts': `export const j = (k: CryptoKey) => crypto.subtle.unwrapKey('raw', k, k, 'AES-KW', 'AES-GCM', false, []);`,
        'apps/api/src/j.ts': `import { AwsKmsKeyProvider } from '@platform/vault';\nexport const k = (p: AwsKmsKeyProvider, w: never, c: never) => p.unwrap(w, c);`,
        'apps/api/src/k.ts': `import { DevKeyProvider } from '@platform/vault';\nexport const u = DevKeyProvider.prototype['rewrap'];`,
        'apps/api/src/l.ts': `export const m = ({ unwrap }: { unwrap: () => void }) => unwrap;`,
      }),
    ).toEqual([
      'apps/api/src/a.ts:1 vault/kms-import',
      'apps/api/src/b.ts:3 vault/kms-import',
      'apps/api/src/c.ts:1 vault/dynamic-load',
      'apps/api/src/d.cjs:2 vault/dynamic-load',
      'apps/api/src/j.ts:2 vault/key-unwrap',
      'apps/api/src/k.ts:2 vault/key-unwrap',
      'apps/api/src/l.ts:1 vault/key-unwrap',
      'apps/web/app/g.ts:2 vault/decipher',
      'apps/web/app/h.ts:1 vault/decipher',
      'apps/web/app/i.ts:1 vault/decipher',
      'apps/worker/src/e.ts:2 vault/decipher',
      'apps/worker/src/f.ts:2 vault/decipher',
    ]);
  });

  it('finds the second review round: destructured subtle, Reflect.get, required crypto; not zod', () => {
    expect(
      check({
        'apps/web/app/a.ts': `export const { decrypt } = crypto.subtle;`,
        'apps/web/app/b.ts': `export const { unwrapKey: u } = globalThis.crypto.subtle;`,
        'apps/web/app/c.ts': `export const d = Reflect.get(crypto.subtle, 'decrypt');`,
        'apps/api/src/d.cjs': `const c = require('node:crypto');
module.exports = (n) => c[n];`,
        'apps/api/src/e.ts': `const c = await import('node:crypto');
export const f = (n: string) => c[n as never];`,
        'apps/api/src/zod.ts': `import { z } from 'zod';
export const s = z.string().optional().unwrap();`,
        'apps/api/src/clean.ts': `export const { encrypt } = crypto.subtle;
export const g = Reflect.get(globalThis, 'x');`,
      }),
    ).toEqual([
      'apps/api/src/d.cjs:2 vault/decipher',
      'apps/api/src/e.ts:2 vault/decipher',
      'apps/web/app/a.ts:1 vault/decipher',
      'apps/web/app/b.ts:1 vault/decipher',
      'apps/web/app/c.ts:1 vault/decipher',
    ]);
  });
});
