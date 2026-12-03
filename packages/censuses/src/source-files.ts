import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Finding } from './finding.js';

const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
// Dependencies and build output, wherever they appear. Dot-directories are skipped too.
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
const ROOT_MARKER = 'pnpm-workspace.yaml';

/** The repository root: the nearest folder at or above `from` that holds `pnpm-workspace.yaml`. */
export function repoRoot(from: string = import.meta.dirname): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ROOT_MARKER))) return dir;
    if (path.dirname(dir) === dir) {
      throw new Error(`repoRoot: no ${ROOT_MARKER} at or above ${from}`);
    }
  }
}

/**
 * Every code file under `root`, as sorted repo-relative POSIX paths. Skips dependencies, build
 * output and every dot-directory (`.git`, `.turbo`, `.next`, editor and agent folders).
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

/**
 * TypeScript everywhere (ARCHITECTURE §1): a `.jsx` file is a finding. It would also escape the
 * type-aware lint, so the literal-UI-string rule would never see it.
 */
export function jsxFindings(files: string[]): Finding[] {
  return files
    .filter((file) => file.endsWith('.jsx'))
    .map((file) => ({
      file,
      line: 1,
      rule: 'typescript-only',
      message: 'JSX is written in .tsx files (ARCHITECTURE §1: TypeScript everywhere)',
    }));
}
