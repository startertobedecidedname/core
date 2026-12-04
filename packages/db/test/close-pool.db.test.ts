// closePool(): pg's pool.end() resolves before its connections have closed. A database dropped
// WITH (FORCE) right after that kills the still-open connections, and the pool re-emits that error
// with no listener, crashing the run. closePool() returns only once every connection has closed.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { closePool, createPool } from '../src/pool.js';
import { roleUrl } from '../src/roles.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

/** A pool on the test database that records whether each connection it made has closed. */
function trackedPool(max: number, make: (config: pg.PoolConfig) => pg.Pool = createPool) {
  const pool = make({
    connectionString: roleUrl(inject('platformDb').adminUrl, 'app_user', testDb.name),
    max,
  });
  const ended: boolean[] = [];
  pool.on('connect', (client) => {
    const i = ended.push(false) - 1;
    client.on('end', () => {
      ended[i] = true;
    });
  });
  return { pool, ended };
}

describe('closePool()', () => {
  it('returns only after every idle connection has closed', async () => {
    const { pool, ended } = trackedPool(3);
    const clients = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    for (const c of clients) c.release();
    await closePool(pool);
    expect(ended).toEqual([true, true, true]);
  });

  it('waits for a connection released during the close', async () => {
    const { pool, ended } = trackedPool(2);
    const [a, b] = await Promise.all([pool.connect(), pool.connect()]);
    a.release();
    const closing = closePool(pool);
    b.release();
    await closing;
    expect(ended).toEqual([true, true]);
  });

  it('waits for a connection that was already being removed', async () => {
    // pg-pool forgets a connection as soon as it starts closing it, so with this the only one, the
    // pool has nothing left to wait for: only createPool()'s own record still knows about it.
    const { pool, ended } = trackedPool(1);
    const a = await pool.connect();
    a.release(new Error('the query failed: drop this connection'));
    await closePool(pool);
    expect(ended).toEqual([true]);
  });

  it('absorbs connection errors raised while the pool shuts down, and still waits for each', async () => {
    const { pool, ended } = trackedPool(2);
    const [a, b] = await Promise.all([pool.connect(), pool.connect()]);
    a.release();
    b.release();
    const closing = closePool(pool);
    // What a forced drop does to a connection that has not closed yet.
    (a as unknown as { emit(event: string, error: Error): void }).emit(
      'error',
      new Error('terminating connection due to administrator command'),
    );
    await closing;
    expect(ended).toEqual([true, true]);
  });

  it('returns when a connection attempt in progress fails, instead of hanging', async () => {
    const pool = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none' });
    const attempt = pool.connect().then(
      () => 'connected',
      () => 'failed',
    );
    await expect(closePool(pool, { timeoutMs: 5_000 })).resolves.toBeUndefined();
    expect(await attempt).toBe('failed');
  });

  it('waits for every idle connection of a pool not made by createPool()', async () => {
    const { pool, ended } = trackedPool(2, (config) => new pg.Pool(config));
    const clients = await Promise.all([pool.connect(), pool.connect()]);
    for (const c of clients) c.release();
    await closePool(pool);
    expect(ended).toEqual([true, true]);
  });

  it('waits for a connection that was still connecting when the close began', async () => {
    // Not yet connected, so only pg-pool knows about it: createPool() records a connection once
    // it has connected.
    const { pool, ended } = trackedPool(1);
    const connecting = pool.connect();
    const closing = closePool(pool);
    (await connecting).release();
    await closing;
    expect(ended).toEqual([true]);
  });

  it('closes a pool that never connected', async () => {
    const pool = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none' });
    await expect(closePool(pool)).resolves.toBeUndefined();
  });

  it('fails loudly, instead of hanging, when a connection is never given back', async () => {
    const { pool } = trackedPool(1);
    const held = await pool.connect();
    await expect(closePool(pool, { timeoutMs: 200 })).rejects.toThrow(
      /1 database connection\(s\) did not close within 200 ms/,
    );
    held.release();
  });
});
