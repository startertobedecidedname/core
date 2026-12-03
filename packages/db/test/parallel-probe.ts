// Shared body of parallel-a.db.test.ts and parallel-b.db.test.ts (ROADMAP P0-03: two test files run
// in parallel without interfering). Each file writes into a table of the same name in its own
// database, then waits until the other file has written too. That proves the two files ran at the
// same time: run them one after the other and the wait times out. Each file must then see only
// its own row, in a database whose name differs from the other file's.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, inject, it, vi } from 'vitest';
import type { TestDatabase } from '../src/testing/index.js';

export function parallelProbe(testDb: TestDatabase, me: 'a' | 'b'): void {
  const other = me === 'a' ? 'b' : 'a';

  it(`file ${me} runs alongside file ${other} in its own database`, async () => {
    const owner = testDb.pool('app_owner');
    await owner.query('create table harness_probe (marker text not null)');
    await owner.query('grant select, insert on harness_probe to app_user');

    const inserted = await testDb
      .pool()
      .query('insert into harness_probe (marker) values ($1)', [me]);
    expect(inserted.rowCount).toBe(1);

    const dir = inject('platformDb').scratchDir;
    writeFileSync(path.join(dir, me), testDb.name);

    const otherDb = await vi.waitFor(() => readFileSync(path.join(dir, other), 'utf8'), {
      timeout: 30_000,
      interval: 50,
    });
    expect(otherDb).not.toBe(testDb.name);

    // The other file has written its row by now. Only this file's row is visible here.
    const { rows } = await testDb
      .pool()
      .query<{ marker: string }>('select marker from harness_probe order by marker');
    expect(rows).toEqual([{ marker: me }]);
  });
}
