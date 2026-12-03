// closePool(): pg's pool.end() resolves before its connections have closed. A database dropped
// WITH (FORCE) right after that kills the still-open connections, and the pool re-emits that error
// with no listener, crashing the run. closePool() returns only once every connection has closed.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { closePool } from '../src/pool.js';
import { roleUrl } from '../src/roles.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

describe('closePool()', () => {
  it('returns only after every connection, idle or checked out, has closed', async () => {
    const pool = new pg.Pool({
      connectionString: roleUrl(inject('platformDb').adminUrl, 'app_user', testDb.name),
      max: 3,
    });
    const [a, b, c] = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    a.release();
    b.release();
    let closed = 0;
    pool.on('remove', () => {
      closed += 1;
    });
    const closing = closePool(pool);
    c.release();
    await closing;
    expect(closed).toBe(3);
  });

  it('closes a pool that never connected', async () => {
    const pool = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none' });
    await expect(closePool(pool)).resolves.toBeUndefined();
  });

  it('absorbs a connection error raised while the pool shuts down', async () => {
    const pool = new pg.Pool({
      connectionString: roleUrl(inject('platformDb').adminUrl, 'app_user', testDb.name),
      max: 1,
    });
    const client = await pool.connect();
    client.release();
    const closing = closePool(pool);
    // What the forced drop does to a connection that has not closed yet.
    (client as unknown as { emit(event: string, error: Error): void }).emit(
      'error',
      new Error('terminating connection due to administrator command'),
    );
    await expect(closing).resolves.toBeUndefined();
  });
});
