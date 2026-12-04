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
});
