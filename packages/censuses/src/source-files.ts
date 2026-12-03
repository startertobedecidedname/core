import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage']);

/** The repository root (this file lives in `packages/censuses/src`). */
export function repoRoot(): string {
  return path.resolve(import.meta.dirname, '../../..');
}

/**
 * Every code file under `root`, as sorted repo-relative POSIX paths. Skips dependencies, build
 * output and every dot-directory (`.git`, `.turbo`, editor and agent folders).
 */
export function listSourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name));
        }
      } else if (entry.isFile() && CODE_FILE.test(entry.name)) {
        out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/'));
      }
    }
  };
  walk(root);
  return out.sort();
}

export interface SourceFile {
  /** Repo-relative POSIX path. */
  path: string;
  text: string;
}

/** Reads the given repo-relative files. */
export function readSourceFiles(root: string, files: string[]): SourceFile[] {
  return files.map((file) => ({ path: file, text: readFileSync(path.join(root, file), 'utf8') }));
}
