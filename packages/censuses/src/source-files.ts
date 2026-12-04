import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Finding } from './finding.js';

const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
// Dependencies and tool output, wherever they appear. Dot-directories are skipped too.
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage']);
// Build output, skipped only at a package root (a folder with a package.json), because a source
// folder may be called build or out too.
const BUILD_DIRS = new Set(['build', 'out']);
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
 * Every code file under `root`, as sorted repo-relative POSIX paths. Skips dependencies,
 * `dist` and `coverage` anywhere, `build` and `out` at a package root, and every dot-directory
 * (`.git`, `.turbo`, `.next`, editor and agent folders).
 */
export function listSourceFiles(root: string): string[] {
  return listFiles(root, (name) => CODE_FILE.test(name));
}

/** Every package.json under `root` (the root's own included), skipping what listSourceFiles skips. */
export function listPackageManifests(root: string): string[] {
  return listFiles(root, (name) => name === 'package.json');
}

function listFiles(root: string, wanted: (name: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    const packageRoot = existsSync(path.join(dir, 'package.json'));
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const skipped =
          entry.name.startsWith('.') ||
          SKIPPED_DIRS.has(entry.name) ||
          (packageRoot && BUILD_DIRS.has(entry.name));
        if (!skipped) walk(path.join(dir, entry.name));
      } else if (entry.isFile() && wanted(entry.name)) {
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
