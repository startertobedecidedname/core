// Delivery (ROADMAP P0-14): the notify.deliver handler as app_platform over a real database. A
// failed send retries, then falls back to the next channel; consent is checked again at delivery;
// a final notification keeps no plaintext; every attempt is logged with a hashed recipient only.
// The queue's retries are driven by hand here (retryCount as pg-boss would pass it); the worker's
// end-to-end test runs them through pg-boss.
import { withBusiness } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { QUEUES, type BusinessJob, type NotificationPayload } from '@platform/jobs';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { ATTEMPTS_PER_CHANNEL } from '../src/channels.js';
import { recordConsent } from '../src/consent.js';
import {
  createNotificationHandler,
  NotificationDeliveryError,
  type ChannelAdapters,
} from '../src/deliver.js';
import { send, type SendRequest } from '../src/send.js';
import { asSuperuser, queryIn } from './db-helpers.js';
import { EMAIL, fakeAdapter, hashKey, PERMANENT, PHONE, RETRYABLE } from './helpers.js';

const testDb = useTestDatabase();
const key = hashKey();
let business: string;

beforeAll(async () => {
  business = (await createTestBusiness(testDb.db)).id;
});

let n = 0;
async function queue(over: Partial<SendRequest<'channel_test'>> = {}): Promise<string> {
  const result = await withBusiness(testDb.db, business, (ctx) =>
    send(ctx, key, {
      event: 'channel_test',
      recipient: { email: EMAIL, phone: PHONE },
      locale: 'en',
      values: { business: 'Example Bakery' },
      key: `deliver:${String(++n)}`,
      channelOrder: ['email', 'sms'],
      ...over,
    }),
  );
  if (result.status !== 'queued') throw new Error(`expected queued, got ${result.reason}`);
  return result.notificationId;
}

const job = (notificationId: string, retryCount = 0): BusinessJob<NotificationPayload> => ({
  id: randomUUID(),
  businessId: business,
  payload: { notificationId },
  retryCount,
  signal: new AbortController().signal,
});

/**
 * Runs the job as pg-boss would: again after each throw, with retryCount + 1, up to the queue's
 * retry limit. Returns the errors thrown on the way.
 */
async function runJob(
  handler: (job: BusinessJob<NotificationPayload>) => Promise<void>,
  id: string,
): Promise<unknown[]> {
  const thrown: unknown[] = [];
  for (let retry = 0; retry <= QUEUES.notification.retry.retryLimit; retry++) {
    try {
      await handler(job(id, retry));
      return thrown;
    } catch (error) {
      thrown.push(error);
    }
  }
  return thrown;
}

interface NotificationRow {
  status: string;
  step: number;
  attempt: number;
  recipient: unknown;
  values: unknown;
  finished_at: Date | null;
}
const notification = async (id: string) =>
  (
    await queryIn<NotificationRow>(
      testDb,
      'app_platform',
      business,
      'select status, step, attempt, recipient, "values", finished_at from notifications where id = $1',
      [id],
    )
  )[0];

interface LogRow {
  channel: string;
  recipient_hash: string;
  status: string;
  attempt: number;
  error_code: string | null;
  provider_ref: string | null;
}
const log = (id: string) =>
  queryIn<LogRow>(
    testDb,
    'app_owner',
    business,
    `select channel, recipient_hash, status, attempt, error_code, provider_ref
       from notification_log where notification_id = $1 order by logged_at, id`,
    [id],
  );

const handlerWith = (channels: ChannelAdapters) =>
  createNotificationHandler({ pool: testDb.pool('app_platform'), channels });

const emailHash = () => key.hash(business, 'email', EMAIL);
const phoneHash = () => key.hash(business, 'phone', PHONE);

describe('a successful delivery', () => {
  it('sends the rendered message once, logs it, and clears the plaintext', async () => {
    const email = fakeAdapter();
    const id = await queue();
    expect(await runJob(handlerWith({ email }), id)).toEqual([]);
    expect(email.calls).toEqual([
      {
        channel: 'email',
        subject: 'Test message from Example Bakery',
        text: expect.stringContaining('Example Bakery') as unknown,
        address: EMAIL,
        idempotencyKey: `notification/${id}/0`,
      },
    ]);
    expect(await notification(id)).toMatchObject({
      status: 'sent',
      recipient: null,
      values: null,
    });
    expect((await notification(id))?.finished_at).toBeInstanceOf(Date);
    expect(await log(id)).toEqual([
      {
        channel: 'email',
        recipient_hash: emailHash(),
        status: 'sent',
        attempt: 1,
        error_code: null,
        provider_ref: 'msg_1',
      },
    ]);
  });

  it('is idempotent: a job for a final notification does nothing', async () => {
    const email = fakeAdapter();
    const id = await queue();
    await runJob(handlerWith({ email }), id);
    await runJob(handlerWith({ email }), id);
    expect(email.calls).toHaveLength(1);
    expect(await log(id)).toHaveLength(1);
  });
});

describe('retries and fallback', () => {
  // ROADMAP P0-14: a failed send retries, then falls back to the next channel.
  it('retries a retryable failure, then falls back to the next channel', async () => {
    const email = fakeAdapter([RETRYABLE]);
    const sms = fakeAdapter([{ ok: true, providerRef: 'sms_1' }]);
    const id = await queue();
    const thrown = await runJob(handlerWith({ email, sms }), id);
    // The first ATTEMPTS_PER_CHANNEL - 1 failures throw, so the queue retries with back-off.
    expect(thrown).toHaveLength(ATTEMPTS_PER_CHANNEL - 1);
    for (const error of thrown) {
      expect(error).toBeInstanceOf(NotificationDeliveryError);
      expect((error as Error).message).toBe('notification delivery failed: rate_limited');
    }
    expect(email.calls).toHaveLength(ATTEMPTS_PER_CHANNEL);
    expect(email.calls.map((c) => c.idempotencyKey)).toEqual(
      Array(ATTEMPTS_PER_CHANNEL).fill(`notification/${id}/0`),
    );
    expect(sms.calls).toEqual([
      expect.objectContaining({
        channel: 'sms',
        address: PHONE,
        idempotencyKey: `notification/${id}/1`,
      }),
    ]);
    expect((await log(id)).map((r) => [r.channel, r.status, r.attempt, r.error_code])).toEqual([
      ['email', 'failed', 1, 'rate_limited'],
      ['email', 'failed', 2, 'rate_limited'],
      ['email', 'failed', 3, 'rate_limited'],
      ['sms', 'sent', 1, null],
    ]);
    expect((await log(id)).map((r) => r.recipient_hash)).toEqual([
      emailHash(),
      emailHash(),
      emailHash(),
      phoneHash(),
    ]);
    expect(await notification(id)).toMatchObject({ status: 'sent', recipient: null });
  });

  it('falls back at once on a permanent failure, and on an adapter that is not configured', async () => {
    const email = fakeAdapter([PERMANENT]);
    const sms = fakeAdapter();
    const id = await queue();
    expect(await runJob(handlerWith({ email, sms }), id)).toEqual([]);
    expect(email.calls).toHaveLength(1);
    expect(sms.calls).toHaveLength(1);

    const only = fakeAdapter();
    const other = await queue({ channelOrder: ['sms', 'email'] });
    expect(await runJob(handlerWith({ email: only }), other)).toEqual([]);
    expect((await log(other)).map((r) => [r.channel, r.status, r.error_code])).toEqual([
      ['sms', 'skipped', 'channel_unavailable'],
      ['email', 'sent', null],
    ]);
  });

  it('treats a throwing adapter as a retryable failure', async () => {
    const email = fakeAdapter(['throws']);
    const sms = fakeAdapter();
    const id = await queue();
    await runJob(handlerWith({ email, sms }), id);
    expect((await log(id)).map((r) => r.error_code)).toEqual([
      'adapter_error',
      'adapter_error',
      'adapter_error',
      null,
    ]);
  });

  it('ends failed, with the plaintext cleared, when every channel fails', async () => {
    const id = await queue();
    const thrown = await runJob(
      handlerWith({ email: fakeAdapter([RETRYABLE]), sms: fakeAdapter([RETRYABLE]) }),
      id,
    );
    expect(thrown).toHaveLength(2 * (ATTEMPTS_PER_CHANNEL - 1));
    expect(await notification(id)).toMatchObject({
      status: 'failed',
      recipient: null,
      values: null,
    });
    expect(await log(id)).toHaveLength(2 * ATTEMPTS_PER_CHANNEL);
  });

  it("moves on instead of retrying on the job's last run, so nothing is stranded", async () => {
    const email = fakeAdapter([RETRYABLE]);
    const sms = fakeAdapter();
    const id = await queue();
    const handler = handlerWith({ email, sms });
    await handler(job(id, QUEUES.notification.retry.retryLimit));
    expect(sms.calls).toHaveLength(1);
    expect(await notification(id)).toMatchObject({ status: 'sent' });
  });

  it('records nothing for a run that another run has overtaken', async () => {
    const id = await queue();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = handlerWith({
      email: {
        async deliver() {
          await gate;
          return { ok: true, providerRef: 'late' };
        },
      },
    });
    const fast = handlerWith({ email: fakeAdapter([{ ok: true, providerRef: 'fast' }]) });
    const late = slow(job(id));
    await fast(job(id));
    release();
    await late;
    expect((await log(id)).map((r) => r.provider_ref)).toEqual(['fast']);
  });
});

describe('consent at delivery', () => {
  it('honours a withdrawal made after send(): refused on that channel, then the next', async () => {
    const id = await queue();
    await withBusiness(testDb.db, business, (ctx) =>
      recordConsent(ctx, key, {
        channel: 'email',
        address: EMAIL,
        purpose: 'transactional',
        granted: false,
        source: 'unsubscribe',
      }),
    );
    const email = fakeAdapter();
    const sms = fakeAdapter();
    await runJob(handlerWith({ email, sms }), id);
    expect(email.calls).toHaveLength(0);
    expect((await log(id)).map((r) => [r.channel, r.status, r.error_code])).toEqual([
      ['email', 'refused', 'no_consent'],
      ['sms', 'sent', null],
    ]);
  });
});

describe('what is kept', () => {
  it('no log row, outbox row or finished notification holds an address or a value', async () => {
    const rows = await asSuperuser<{ t: string }>(
      testDb,
      `select row_to_json(l)::text as t from notification_log l
       union all select row_to_json(o)::text from job_outbox o
       union all select row_to_json(n)::text from notifications n where status <> 'pending'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.t).not.toContain(EMAIL);
      expect(r.t).not.toContain(PHONE);
      expect(r.t).not.toContain('Example Bakery');
    }
  });
});
