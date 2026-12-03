// Integrity of the migration journal (QUALITY §2 gate 5, alongside replay).
//
// Drizzle's migrator applies only the files listed in meta/_journal.json. It skips an entry whose
// `when` is not later than the last applied one, and it never re-checks a file once applied. So
// replay alone cannot see a migration that is missing from the journal, out of order, or edited
// after it was merged: CI would replay the new text while production keeps the old one.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

export interface Journal {
  version: string;
  dialect: string;
  entries: JournalEntry[];
}

/** Repo-relative folder of the migrations, as `git diff --name-status` prints it. */
export const MIGRATIONS_REPO_PATH = 'packages/db/migrations';

export function parseJournal(text: string): Journal {
  return JSON.parse(text) as Journal;
}

export function readJournal(folder: string): Journal {
  return parseJournal(readFileSync(path.join(folder, 'meta', '_journal.json'), 'utf8'));
}

/**
 * Reads the base branch's journal through `show` (git show <base>:<path>). Only git's "path not in
 * that commit" error means the base has no migrations yet. Any other failure, or a journal that
 * does not parse, throws, so the history check is never skipped silently.
 */
export function readBaseJournal(show: () => string): Journal | undefined {
  let text: string;
  try {
    text = show();
  } catch (error) {
    if (/does not exist in|exists on disk, but not in/.test((error as Error).message)) {
      return undefined;
    }
    throw error;
  }
  return parseJournal(text);
}

export function listMigrationFiles(folder: string): string[] {
  return readdirSync(folder)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/** Problems in the journal itself: every file listed once, idx contiguous, `when` increasing. */
export function checkJournal(journal: Journal, files: string[]): string[] {
  const problems: string[] = [];
  const tags = new Set(journal.entries.map((e) => e.tag));
  for (const file of files) {
    if (!tags.has(file.replace(/\.sql$/, ''))) {
      problems.push(`${file} is not in the journal, so the migrator would never apply it`);
    }
  }
  const fileSet = new Set(files);
  let previous: JournalEntry | undefined;
  journal.entries.forEach((e, position) => {
    if (!fileSet.has(`${e.tag}.sql`)) problems.push(`journal entry ${e.tag} has no file`);
    if (e.idx !== position) {
      problems.push(
        `journal entry ${e.tag} has idx ${String(e.idx)}, expected ${String(position)}`,
      );
    }
    if (previous && e.when <= previous.when) {
      problems.push(
        `journal entry ${e.tag} has when ${String(e.when)}, not later than ${previous.tag}; ` +
          'the migrator would skip it on a database that has the earlier one',
      );
    }
    previous = e;
  });
  return problems;
}

/**
 * Problems in the change against the base branch: a migration already merged (present in the base
 * journal) must never be edited, renamed or removed, and its journal entry must stay as it was.
 */
export function checkMigrationHistory(input: {
  changes: { status: string; path: string }[];
  baseJournal: Journal | undefined;
  headJournal: Journal;
}): string[] {
  const { changes, baseJournal, headJournal } = input;
  if (!baseJournal) return [];
  const problems: string[] = [];
  const merged = new Set(baseJournal.entries.map((e) => `${MIGRATIONS_REPO_PATH}/${e.tag}.sql`));
  for (const change of changes) {
    if (merged.has(change.path) && !change.status.startsWith('A')) {
      problems.push(
        `${change.path} (status ${change.status}) is already merged and may have been applied: ` +
          'add a new migration instead of changing it',
      );
    }
  }
  for (const before of baseJournal.entries) {
    const after = headJournal.entries.find((e) => e.tag === before.tag);
    if (!after) {
      problems.push(`journal entry ${before.tag} was removed after it was merged`);
    } else if (JSON.stringify(after) !== JSON.stringify(before)) {
      problems.push(`journal entry ${before.tag} changed after it was merged`);
    }
  }
  return problems;
}
