// Shutdown: a close that hangs (a request that never ends, a connection that never closes) must not
// keep the process alive past its deadline.
import { describe, expect, it } from 'vitest';
import { closeWithin, SHUTDOWN_DEADLINE_MS } from '../src/shutdown.js';

describe('closeWithin()', () => {
  it('resolves when the close finishes in time', async () => {
    let closed = false;
    await closeWithin(async () => {
      closed = true;
      return Promise.resolve();
    }, 1_000);
    expect(closed).toBe(true);
  });

  it('rejects once the deadline passes, when the close never finishes', async () => {
    await expect(closeWithin(() => new Promise<void>(() => undefined), 20)).rejects.toThrow(
      /did not close within 20 ms/,
    );
  });

  it('passes on a close that fails', async () => {
    await expect(closeWithin(() => Promise.reject(new Error('boom')), 1_000)).rejects.toThrow(
      'boom',
    );
  });

  it('has a finite default deadline', () => {
    expect(SHUTDOWN_DEADLINE_MS).toBeGreaterThan(0);
    expect(SHUTDOWN_DEADLINE_MS).toBeLessThanOrEqual(30_000);
  });
});
