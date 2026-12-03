// The base that a diff-based gate compares HEAD with. On a push, CI passes the push's "before"
// commit. GitHub sends the all-zero object id when there is no "before": the first push of a
// branch, such as the push that creates `main`. That id names no object, so git fails on it.
//
// A zero base means that nothing existed before this push, so everything in HEAD is new: the gate
// then compares HEAD with git's empty tree, and so checks the whole tree. That is the strictest
// reading, and it never skips a commit of a push that carried several.
import { execFileSync } from 'node:child_process';

/** The all-zero object id, in SHA-1 (40) or SHA-256 (64) form. */
const ZERO_OBJECT_ID = /^(0{40}|0{64})$/;

export function isZeroObjectId(ref: string): boolean {
  return ZERO_OBJECT_ID.test(ref);
}

/** Runs git with `args` in `cwd` and returns its trimmed standard output. */
export type Git = (args: string[]) => string;

export function gitIn(cwd: string): Git {
  return (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}

/**
 * Returns `base` unchanged, or git's empty tree when `base` is the all-zero object id. Any other
 * ref is left for git to resolve, so a bad ref still fails the gate.
 */
export function resolveBase(base: string, git: Git): string {
  if (!isZeroObjectId(base)) return base;
  return git(['hash-object', '-t', 'tree', '/dev/null']);
}
