// Shutdown with a deadline: a close that hangs (a request that never ends, a connection that never
// closes) must not keep the process alive, so the orchestrator's restart is never blocked.

/** How long a graceful shutdown may take before the process exits anyway, in ms. */
export const SHUTDOWN_DEADLINE_MS = 10_000;

/** Runs `close`, rejecting if it has not finished within `ms`. */
export async function closeWithin(close: () => Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`the server did not close within ${String(ms)} ms`));
    }, ms);
  });
  try {
    await Promise.race([close(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
