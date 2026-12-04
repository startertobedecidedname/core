// Shared test helpers: role connection strings for this file's database, a small queue registry,
// and pollers that wait on database state (never on wall-clock sleeps alone).
import { roleUrl, type DbRole } from '@platform/db';
import type { TestDatabase } from '@platform/db/testing';
import { inject } from 'vitest';
import { defineQueue, emptyPayload, QUEUES } from '../src/queues.js';

export function urlFor(testDb: TestDatabase, role: DbRole): string {
  return roleUrl(inject('platformDb').adminUrl, role, testDb.name);
}

export interface NotePayload {
  readonly orderId: string;
}

export function notePayload(payload: unknown): NotePayload {
  const p = payload as Partial<NotePayload> | null;
  if (
    typeof p !== 'object' ||
    p === null ||
    Object.keys(p).length !== 1 ||
    typeof p.orderId !== 'string' ||
    !/^[a-z0-9-]{1,64}$/.test(p.orderId)
  ) {
    throw new TypeError('expected { orderId }');
  }
  return { orderId: p.orderId };
}

/** A registry for tests: two business queues and the real heartbeat. */
export const TEST_QUEUES = Object.freeze({
  note: defineQueue('test.note', { scope: 'business', parse: notePayload }),
  flaky: defineQueue('test.flaky', {
    scope: 'business',
    parse: notePayload,
    retry: { retryLimit: 2, retryDelaySeconds: 1, retryDelayMaxSeconds: 4, expireInSeconds: 30 },
  }),
  heartbeat: QUEUES.heartbeat,
  idle: defineQueue('test.idle', { scope: 'platform', parse: emptyPayload }),
});

/** Polls `probe` until it returns a value that is not undefined, or fails after `timeoutMs`. */
export async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  what: string,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
