// Drizzle's migrator applies only the files listed in meta/_journal.json, skips an entry whose
// `when` is not later than the last applied one, and never re-checks a file once applied. So a
// migration missing from the journal, out of order, or edited after merge would pass replay in CI
// and still differ in production. These checks close that gap.
import { describe, expect, it } from 'vitest';
import {
  checkJournal,
  checkMigrationHistory,
  type Journal,
  readBaseJournal,
  readJournal,
  listMigrationFiles,
} from '../src/journal.js';
import { MIGRATIONS_FOLDER } from '../src/migrate.js';

const entry = (idx: number, when: number, tag: string) => ({
  idx,
  version: '7',
  when,
  tag,
  breakpoints: true,
});
const journal = (...entries: ReturnType<typeof entry>[]): Journal => ({
  version: '7',
  dialect: 'postgresql',
  entries,
});

describe('migration journal', () => {
  it('lists every migration file in order, with nothing missing', () => {
    expect(
      checkJournal(readJournal(MIGRATIONS_FOLDER), listMigrationFiles(MIGRATIONS_FOLDER)),
    ).toEqual([]);
  });

  it('reports a migration file that the journal does not list (the migrator would skip it)', () => {
    const problems = checkJournal(journal(entry(0, 100, '0000_a')), ['0000_a.sql', '0001_b.sql']);
    expect(problems.join('\n')).toMatch(/0001_b\.sql.*not in the journal/);
  });

  it('reports a journal entry without its file', () => {
    const problems = checkJournal(journal(entry(0, 100, '0000_a'), entry(1, 200, '0001_b')), [
      '0000_a.sql',
    ]);
    expect(problems.join('\n')).toMatch(/0001_b.*no file/);
  });

  it('reports a gap in idx', () => {
    const problems = checkJournal(journal(entry(0, 100, '0000_a'), entry(2, 200, '0002_c')), [
      '0000_a.sql',
      '0002_c.sql',
    ]);
    expect(problems.join('\n')).toMatch(/idx/);
  });

  it('reports a `when` that does not increase (the migrator would skip that entry)', () => {
    const problems = checkJournal(journal(entry(0, 200, '0000_a'), entry(1, 200, '0001_b')), [
      '0000_a.sql',
      '0001_b.sql',
    ]);
    expect(problems.join('\n')).toMatch(/0001_b.*when/);
  });
});

describe('reading the base journal', () => {
  const missing = (message: string) => () => {
    throw new Error(message);
  };

  it.each([
    "fatal: path 'packages/db/migrations/meta/_journal.json' does not exist in 'abc123'",
    "fatal: path 'packages/db/migrations/meta/_journal.json' exists on disk, but not in 'abc123'",
  ])('treats a journal that is absent from the base as no migrations yet: %s', (message) => {
    expect(readBaseJournal(missing(message))).toBeUndefined();
  });

  it('fails on any other git error instead of skipping the history check', () => {
    expect(() => readBaseJournal(missing("fatal: invalid object name 'nope'"))).toThrow(
      /invalid object name/,
    );
  });

  it('fails on a base journal that is not valid JSON', () => {
    expect(() => readBaseJournal(() => '{ not json')).toThrow();
  });

  it('parses a base journal', () => {
    const text = JSON.stringify(journal(entry(0, 100, '0000_a')));
    expect(readBaseJournal(() => text)?.entries.map((e) => e.tag)).toEqual(['0000_a']);
  });
});

describe('migration history against the base branch', () => {
  const base = journal(entry(0, 100, '0000_a'));

  it('accepts a new migration appended to the journal', () => {
    expect(
      checkMigrationHistory({
        changes: [
          { status: 'A', path: 'packages/db/migrations/0001_b.sql' },
          { status: 'M', path: 'packages/db/migrations/meta/_journal.json' },
          { status: 'A', path: 'packages/db/migrations/meta/0001_snapshot.json' },
        ],
        baseJournal: base,
        headJournal: journal(entry(0, 100, '0000_a'), entry(1, 200, '0001_b')),
      }),
    ).toEqual([]);
  });

  it.each(['M', 'D', 'R100'])('reports a merged migration file with status %s', (status) => {
    const problems = checkMigrationHistory({
      changes: [{ status, path: 'packages/db/migrations/0000_a.sql' }],
      baseJournal: base,
      headJournal: base,
    });
    expect(problems.join('\n')).toMatch(/0000_a\.sql.*already merged/);
  });

  it('reports a changed or removed journal entry that was already merged', () => {
    const changed = checkMigrationHistory({
      changes: [],
      baseJournal: base,
      headJournal: journal(entry(0, 150, '0000_a')),
    });
    expect(changed.join('\n')).toMatch(/0000_a.*changed/);
    const removed = checkMigrationHistory({
      changes: [],
      baseJournal: base,
      headJournal: journal(),
    });
    expect(removed.join('\n')).toMatch(/0000_a.*removed/);
  });

  it('accepts any change when the base has no journal yet', () => {
    expect(
      checkMigrationHistory({ changes: [], baseJournal: undefined, headJournal: base }),
    ).toEqual([]);
  });
});
