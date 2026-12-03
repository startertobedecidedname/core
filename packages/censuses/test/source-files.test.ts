import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import { jsxFindings, listSourceFiles, repoRoot } from '../src/source-files.js';

describe('source files', () => {
  const root = repoRoot();
  const files = listSourceFiles(root);

  it('finds the repository root', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      name?: string;
    };
    expect(pkg.name).toBe('platform');
    expect(existsSync(path.join(root, 'pnpm-workspace.yaml'))).toBe(true);
  });

  it('lists code files as repo-relative POSIX paths, this file included', () => {
    expect(files).toContain('packages/censuses/test/source-files.test.ts');
    expect(files).toContain('packages/config/eslint.js');
    for (const file of files) {
      expect(file).toMatch(/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/);
      expect(path.isAbsolute(file)).toBe(false);
      expect(file).not.toContain('\\');
    }
  });

  it('skips dependencies, build output and every dot-directory', () => {
    for (const file of files) {
      const parts = file.split('/');
      expect(
        parts.some((p) => ['node_modules', 'dist', 'coverage'].includes(p)),
        file,
      ).toBe(false);
      expect(
        parts.slice(0, -1).some((p) => p.startsWith('.')),
        file,
      ).toBe(false);
    }
  });

  it('is sorted, so findings come out in a stable order', () => {
    expect([...files].sort()).toEqual(files);
  });

  // Review B, item 8: build output in any form is skipped, and the root is found by its marker.
  // Re-check review, S3 item 6: only a package's own build output is skipped, so source folders
  // that happen to be called build or out (src/build, a route named out) are still scanned.
  it('skips build and out directories at a package root only', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pt-src-'));
    try {
      const dirs = ['src', 'build', 'out', 'pkg/build', 'pkg/out', 'pkg/src', 'pkg/src/build'];
      for (const dir of [...dirs, 'pkg/src/out']) {
        mkdirSync(path.join(root, dir), { recursive: true });
        writeFileSync(path.join(root, dir, 'a.ts'), 'export {};\n');
      }
      writeFileSync(path.join(root, 'package.json'), '{}\n');
      writeFileSync(path.join(root, 'pkg', 'package.json'), '{}\n');
      expect(listSourceFiles(root)).toEqual([
        'pkg/src/a.ts',
        'pkg/src/build/a.ts',
        'pkg/src/out/a.ts',
        'src/a.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('finds the root by walking up to pnpm-workspace.yaml', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pt-root-'));
    try {
      writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
      const deep = path.join(root, 'a/b/c');
      mkdirSync(deep, { recursive: true });
      expect(repoRoot(deep)).toBe(root);
      expect(() => repoRoot(tmpdir())).toThrow(/pnpm-workspace\.yaml/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// Review B, item 7: TypeScript everywhere (ARCHITECTURE §1); a .jsx file would escape type-aware
// lint and the literal-UI-string rule.
describe('TypeScript only', () => {
  it('finds no .jsx files in the repository', () => {
    expect(jsxFindings(listSourceFiles(repoRoot())).map(formatFinding)).toEqual([]);
  });

  it('reports a planted .jsx file with file and line', () => {
    expect(jsxFindings(['apps/web/src/a.tsx', 'apps/web/src/b.jsx'])).toEqual([
      expect.objectContaining({ file: 'apps/web/src/b.jsx', line: 1, rule: 'typescript-only' }),
    ]);
  });
});
