import type pg from 'pg';

/**
 * Ends `pool` and returns only once every connection it opened has closed. pg's `pool.end()`
 * resolves as soon as it has asked each connection to close, before the sockets have closed.
 * The difference matters before `drop database ... with (force)`: the drop kills the connections
 * still open, and the pool re-emits that error. With no listener, Node treats it as uncaught.
 */
export async function closePool(pool: pg.Pool): Promise<void> {
  // From here on, a connection error means the connection is going away anyway.
  pool.on('error', () => undefined);
  // The pool emits 'remove' once a connection's socket has closed; it counts open and checked-out
  // connections in totalCount until then.
  let open = pool.totalCount;
  const allClosed = new Promise<void>((resolve) => {
    if (open === 0) resolve();
    pool.on('remove', () => {
      open -= 1;
      if (open <= 0) resolve();
    });
  });
  await pool.end();
  await allClosed;
}
