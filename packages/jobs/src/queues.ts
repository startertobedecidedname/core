// The queue registry (ARCHITECTURE §11): every queue is defined here, once. A queue has a name, a
// scope, a payload parser and its retry policy. Producers name a queue as `QUEUES.<key>`, the
// worker's handler map is typed against this registry (a queue without a handler does not compile),
// and the queue-handler census checks both directions in the source.
//
// Payloads hold ids and short codes only, never personal data: a pg-boss job row is not under RLS,
// it is kept after it runs (pg-boss retention), and the worker sees it for every business.
//
// Names: a platform queue's name starts with `platform.`, a business queue's never does (the outbox
// refuses `platform.*` and `*.dead` at the database), and `.dead` is reserved for dead-letter queues.

import { assertUuid } from '@platform/db';

/**
 * `business`: the job belongs to one business. It is enqueued inside that business's tenant
 * transaction, carries the business id, and its handler works inside `withBusiness()`.
 * `platform`: platform machinery with no business (the heartbeat; later, billing runs that then
 * read one business at a time).
 */
export type QueueScope = 'business' | 'platform';

export interface RetryPolicy {
  /** Attempts after the first, before the job goes to its dead-letter queue. */
  readonly retryLimit: number;
  /** Seconds before the first retry; doubled on each retry (back-off), up to retryDelayMaxSeconds. */
  readonly retryDelaySeconds: number;
  readonly retryDelayMaxSeconds: number;
  /** A run longer than this fails (and is retried): the job's timeout. */
  readonly expireInSeconds: number;
}

export interface QueueDefinition<
  Name extends string = string,
  Payload = unknown,
  Scope extends QueueScope = QueueScope,
> {
  readonly name: Name;
  readonly scope: Scope;
  /**
   * The queue that holds this queue's jobs once their retries are spent, kept for
   * DEAD_LETTER_RETENTION_SECONDS; or null for a queue whose failures need no keeping (the
   * heartbeat: the next beat replaces a missed one).
   */
  readonly deadLetter: `${Name}.dead` | null;
  readonly retry: RetryPolicy;
  /** Validates a payload; throws on anything else. Runs on enqueue and again in the worker. */
  parse(payload: unknown): Payload;
}

/** The payload type of a queue. */
export type PayloadOf<Q> = Q extends QueueDefinition<string, infer P> ? P : never;

export const DEFAULT_RETRY: RetryPolicy = Object.freeze({
  retryLimit: 5,
  retryDelaySeconds: 30,
  retryDelayMaxSeconds: 3600,
  expireInSeconds: 300,
});

// Dotted lower-case: `<area>.<what>`. pg-boss allows more; a narrow alphabet keeps names safe to
// print and to use as keys. `.dead` is reserved for dead-letter queues.
const QUEUE_NAME = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/**
 * How long a dead-lettered job is kept: the longest pg-boss allows (365 days), so a failure is never
 * dropped silently before someone has looked at it.
 */
export const DEAD_LETTER_RETENTION_SECONDS = 365 * 24 * 60 * 60;

export function defineQueue<const Name extends string, Payload, const Scope extends QueueScope>(
  name: Name,
  options: {
    scope: Scope;
    parse: (payload: unknown) => Payload;
    retry?: Partial<RetryPolicy>;
    /** Default true. */
    deadLetter?: boolean;
  },
): QueueDefinition<Name, Payload, Scope> {
  if (!QUEUE_NAME.test(name) || name.length > 100 || name.endsWith('.dead')) {
    throw new TypeError(`defineQueue: invalid queue name "${name}"`);
  }
  if (name.startsWith('platform.') !== (options.scope === 'platform')) {
    throw new TypeError(
      `defineQueue: "${name}": platform queues, and only they, are named platform.<what>`,
    );
  }
  const retry = { ...DEFAULT_RETRY, ...options.retry };
  for (const [key, value] of Object.entries(retry)) {
    if (!Number.isSafeInteger(value) || value < (key === 'retryLimit' ? 0 : 1)) {
      throw new TypeError(`defineQueue: ${name}: ${key} must be a whole number`);
    }
  }
  return Object.freeze({
    name,
    scope: options.scope,
    deadLetter: options.deadLetter === false ? null : (`${name}.dead` as const),
    retry: Object.freeze(retry),
    parse: options.parse,
  });
}

/** A payload with no fields: `{}`. Anything else is refused. */
export function emptyPayload(payload: unknown): Record<string, never> {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    Object.keys(payload).length > 0
  ) {
    throw new TypeError('expected an empty payload');
  }
  return {};
}

/** A notification to deliver (ARCHITECTURE §10): its id only. The row holds everything else. */
export interface NotificationPayload {
  readonly notificationId: string;
}

export function notificationPayload(payload: unknown): NotificationPayload {
  const p = payload as Partial<NotificationPayload> | null;
  if (typeof p !== 'object' || p === null || Array.isArray(p) || Object.keys(p).length !== 1) {
    throw new TypeError('expected { notificationId }');
  }
  return { notificationId: assertUuid(p.notificationId, 'notificationId') };
}

/** Every queue. A new queue is added here, with a handler in the worker and at least one producer. */
export const QUEUES = Object.freeze({
  /** The scheduler's heartbeat: a scheduled job whose handler records that it ran (/ready). */
  heartbeat: defineQueue('platform.heartbeat', {
    scope: 'platform',
    parse: emptyPayload,
    // A missed beat is replaced by the next one a minute later: no retries, a short timeout, and
    // nothing to keep when one fails.
    retry: { retryLimit: 0, expireInSeconds: 30 },
    deadLetter: false,
  }),
  /**
   * Delivers one notification (packages/notify), trying its channels in order. Each channel gets
   * up to 3 attempts, then the next channel is tried in the same run; so the retries cover three
   * channels of three attempts each (packages/notify checks this against its channel list).
   */
  notification: defineQueue('notify.deliver', {
    scope: 'business',
    parse: notificationPayload,
    retry: { retryLimit: 8 },
  }),
});

export type Queues = typeof QUEUES;
export type QueueKey = keyof Queues;
