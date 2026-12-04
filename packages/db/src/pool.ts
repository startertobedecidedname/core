import pg from 'pg';

/** pg's Client, with the flag it sets once its connection has ended. */
type TrackedClient = pg.Client & { readonly _ended?: boolean };

// Every connection a pool made by createPool() has opened and not yet seen close. pg-pool forgets a
// connection as soon as it starts closing it, so only this set still knows about one mid-close.
const opened = new WeakMap<pg.Pool, Set<TrackedClient>>();

/** A pg pool whose connections closePool() can wait for, including ones already closing. */
export function createPool(config: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool(config);
  const clients = new Set<TrackedClient>();
  opened.set(pool, clients);
  pool.on('connect', (client) => {
    clients.add(client);
    client.once('end', () => {
      clients.delete(client);
    });
  });
  return pool;
}

/**
 * The connections still open or opening: the ones createPool() saw open, plus what pg-pool holds
 * now (idle, checked out, or still connecting) in its private `_clients` array (pg-pool 3.x,
 * pinned through the `pg` catalog entry). If an upgrade removes that array, this throws, and the
 * closePool tests fail.
 */
function connectionsOf(pool: pg.Pool): TrackedClient[] {
  const held = (pool as unknown as { _clients?: unknown })._clients;
  if (!Array.isArray(held)) {
    throw new Error('closePool(): this pg-pool version does not expose its connections');
  }
  return [...new Set([...(opened.get(pool) ?? []), ...(held as TrackedClient[])])];
}

/** Resolves once `client`'s connection has ended (a failed connect ends it too). */
function ended(client: TrackedClient): Promise<void> {
  if (client._ended === true) return Promise.resolve();
  return new Promise((resolve) => {
    client.once('end', () => {
      resolve();
    });
  });
}

/**
 * Ends `pool` and returns only once every connection it held has closed: idle, checked out,
 * still connecting, and (for a pool from createPool) already closing. pg's `pool.end()` resolves
 * as soon as it has asked each connection to close, before the sockets have closed. The difference
 * matters before `drop database ... with (force)`: the drop kills the connections still open, and
 * the pool re-emits that error; with no listener, Node treats it as uncaught. Rejects, naming how
 * many are left, if they have not closed in `timeoutMs` (a connection checked out and never
 * released keeps it open).
 */
export async function closePool(
  pool: pg.Pool,
  { timeoutMs = 30_000 }: { timeoutMs?: number } = {},
): Promise<void> {
  // From here on, a connection error means the connection is going away anyway.
  pool.on('error', () => undefined);
  const clients = connectionsOf(pool);
  // A checked-out connection has no pool listener (pg-pool removes it at checkout). If it is still
  // open when the database goes (a forced drop after a timeout), its error must not be uncaught.
  for (const client of clients) client.on('error', () => undefined);
  const done = Promise.all([pool.end(), ...clients.map(ended)]);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const open = clients.filter((c) => c._ended !== true).length;
      reject(
        new Error(
          `${String(open)} database connection(s) did not close within ${String(timeoutMs)} ms`,
        ),
      );
    }, timeoutMs);
  });
  try {
    await Promise.race([done, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
