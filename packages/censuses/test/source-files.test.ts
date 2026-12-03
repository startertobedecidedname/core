import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listSourceFiles, repoRoot } from '../src/source-files.js';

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
});
