// send() over a real database built from the migrations, as app_user (ROADMAP P0-14):
// - a marketing send with no consent is refused, and logged with a hashed recipient;
// - a withdrawal takes effect at the next send (GUARDRAILS §3.6);
// - a queued send writes its notification and its job in the caller's transaction (the outbox);
// - a repeated key adds nothing;
// - nothing that is kept or logged holds a plaintext address.
import { withBusiness, type TenantContext } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { recordConsent } from '../src/consent.js';
import { InvalidRecipientError } from '../src/recipient.js';
import { InvalidValuesError, send, type SendRequest } from '../src/send.js';
import { asSuperuser, queryIn } from './db-helpers.js';
import { EMAIL, hashKey, OTHER_EMAIL, PHONE } from './helpers.js';

const testDb = useTestDatabase();
const key = hashKey();
let business: string;

beforeAll(async () => {
  business = (await createTestBusiness(testDb.db)).id;
});

const inBusiness = <T>(fn: (ctx: TenantContext) => Promise<T>, id = business) =>
  withBusiness(testDb.db, id, fn);

let n = 0;
const news = (over: Partial<SendRequest<'business_news'>> = {}): SendRequest<'business_news'> => ({
  event: 'business_news',
  recipient: { email: EMAIL },
  locale: 'en',
  values: { business: 'Example Bakery', message: 'Open late on Friday' },
  key: `news:${String(++n)}`,
  ...over,
});
const channelTest = (
  over: Partial<SendRequest<'channel_test'>> = {},
): SendRequest<'channel_test'> => ({
  event: 'channel_test',
  recipient: { email: EMAIL },
  locale: 'en',
  values: { business: 'Example Bakery' },
  key: `test:${String(++n)}`,
  ...over,
});

interface LogRow {
  notification_id: string | null;
  event: string;
  channel: string | null;
  recipient_hash: string | null;
  status: string;
  attempt: number;
  error_code: string | null;
}

/** notification_log in one business, as the table owner (app_user may add rows, not read them). */
const logRows = (id = business): Promise<LogRow[]> =>
  queryIn<LogRow>(
    testDb,
    'app_owner',
    id,
    `select notification_id, event, channel, recipient_hash, status, attempt, error_code
       from notification_log order by logged_at, id`,
  );

/** A notification as the delivery worker (app_platform) reads it. */
const notificationRow = async (id: string) =>
  (
    await queryIn<{
      channels: string[];
      recipient_hashes: string[];
      recipient: unknown;
      status: string;
    }>(
      testDb,
      'app_platform',
      business,
      'select channels, recipient_hashes, recipient, status from notifications where id = $1',
      [id],
    )
  )[0];

async function outboxFor(notificationId: string) {
  return inBusiness(async (ctx) => {
    const { rows } = await ctx.tx.execute<{ queue: string; key: string; payload: unknown }>(
      sql`select queue, key, payload from job_outbox where key = ${`notification:${notificationId}`}`,
    );
    return rows;
  });
}

const emailHash = (id = business) => key.hash(id, 'email', EMAIL);

describe('consent', () => {
  // ROADMAP P0-14: a send with no consent for marketing is refused.
  it('refuses a marketing send with no consent, logs the refusal hashed, and queues nothing', async () => {
    const before = (await logRows()).length;
    const result = await inBusiness((ctx) => send(ctx, key, news({ key: 'news:no-consent' })));
    expect(result).toEqual({ status: 'refused', reason: 'no_consent' });
    const added = (await logRows()).slice(before);
    expect(added).toEqual([
      {
        notification_id: null,
        event: 'business_news',
        channel: 'email',
        recipient_hash: emailHash(),
        status: 'refused',
        attempt: 0,
        error_code: 'no_consent',
      },
    ]);
    const queued = await inBusiness(async (ctx) => {
      const { rows } = await ctx.tx.execute(
        sql`select 1 from notifications where key = 'news:no-consent'`,
      );
      return rows.length;
    });
    expect(queued).toBe(0);
  });

  it('queues marketing after a grant, and refuses it again at the next send after a withdrawal', async () => {
    const recipient = { email: OTHER_EMAIL };
    const consent = (granted: boolean) =>
      inBusiness((ctx) =>
        recordConsent(ctx, key, {
          channel: 'email',
          address: OTHER_EMAIL,
          purpose: 'marketing',
          granted,
          source: granted ? 'checkout' : 'unsubscribe',
        }),
      );
    await consent(true);
    const first = await inBusiness((ctx) => send(ctx, key, news({ recipient })));
    expect(first.status).toBe('queued');
    await consent(false);
    expect(await inBusiness((ctx) => send(ctx, key, news({ recipient })))).toEqual({
      status: 'refused',
      reason: 'no_consent',
    });
    await consent(true);
    expect((await inBusiness((ctx) => send(ctx, key, news({ recipient })))).status).toBe('queued');
  });

  it('a grant in one business is not consent in another', async () => {
    const other = (await createTestBusiness(testDb.db)).id;
    await inBusiness(
      (ctx) =>
        recordConsent(ctx, key, {
          channel: 'email',
          address: EMAIL,
          purpose: 'marketing',
          granted: true,
          source: 'checkout',
        }),
      other,
    );
    expect(await inBusiness((ctx) => send(ctx, key, news()))).toEqual({
      status: 'refused',
      reason: 'no_consent',
    });
  });

  it('sends transactional messages without a grant, but honours a transactional withdrawal', async () => {
    const address = 'katherine.example@example.com';
    expect(
      (await inBusiness((ctx) => send(ctx, key, channelTest({ recipient: { email: address } }))))
        .status,
    ).toBe('queued');
    await inBusiness((ctx) =>
      recordConsent(ctx, key, {
        channel: 'email',
        address,
        purpose: 'transactional',
        granted: false,
        source: 'settings',
      }),
    );
    expect(
      await inBusiness((ctx) => send(ctx, key, channelTest({ recipient: { email: address } }))),
    ).toEqual({ status: 'refused', reason: 'no_consent' });
  });

  it('refuses with no_channel when no channel has both an address and a template', async () => {
    const result = await inBusiness((ctx) =>
      send(
        ctx,
        key,
        channelTest({ recipient: { phone: PHONE }, channelOrder: ['whatsapp', 'email'] }),
      ),
    );
    expect(result).toEqual({ status: 'refused', reason: 'no_channel' });
  });
});

describe('queueing', () => {
  it('writes the notification and its job in the caller transaction, in the planned order', async () => {
    const result = await inBusiness((ctx) =>
      send(ctx, key, channelTest({ recipient: { email: EMAIL, phone: PHONE }, key: 'plan:1' })),
    );
    if (result.status !== 'queued') throw new Error('expected queued');
    expect(result.created).toBe(true);
    const row = await notificationRow(result.notificationId);
    // WhatsApp has no template, so email then SMS (ARCHITECTURE §10's default order).
    expect(row?.channels).toEqual(['email', 'sms']);
    expect(row?.recipient_hashes).toEqual([emailHash(), key.hash(business, 'phone', PHONE)]);
    expect(row?.recipient).toEqual({ email: EMAIL, phone: PHONE });
    expect(row?.status).toBe('pending');
    expect(await outboxFor(result.notificationId)).toEqual([
      {
        queue: 'notify.deliver',
        key: `notification:${result.notificationId}`,
        payload: { notificationId: result.notificationId },
      },
    ]);
  });

  it('keeps only the addresses a planned channel uses', async () => {
    const result = await inBusiness((ctx) =>
      send(
        ctx,
        key,
        channelTest({ recipient: { email: EMAIL, phone: PHONE }, channelOrder: ['email'] }),
      ),
    );
    if (result.status !== 'queued') throw new Error('expected queued');
    expect((await notificationRow(result.notificationId))?.recipient).toEqual({ email: EMAIL });
  });

  it('adds nothing when the transaction rolls back', async () => {
    const rollback = new Error('rollback');
    await expect(
      inBusiness(async (ctx) => {
        await send(ctx, key, channelTest({ key: 'rolled:back' }));
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    const counts = await inBusiness(async (ctx) => {
      const { rows } = await ctx.tx.execute<{ n: number; j: number }>(sql`
        select (select count(*)::int from notifications where key = 'rolled:back') as n,
               (select count(*)::int from job_outbox where queue = 'notify.deliver') as j`);
      return rows[0];
    });
    // Nothing for the rolled-back send; every job in the outbox belongs to a notification.
    expect(counts?.n).toBe(0);
    const orphans = await asSuperuser<{ n: number }>(
      testDb,
      `select count(*)::int as n from job_outbox o where o.queue = 'notify.deliver'
         and not exists (select 1 from notifications n
                          where n.id = (o.payload->>'notificationId')::uuid)`,
    );
    expect(orphans[0]?.n).toBe(0);
  });

  it('a repeated key returns the first notification and enqueues once', async () => {
    const first = await inBusiness((ctx) => send(ctx, key, channelTest({ key: 'repeat:1' })));
    const second = await inBusiness((ctx) => send(ctx, key, channelTest({ key: 'repeat:1' })));
    if (first.status !== 'queued' || second.status !== 'queued') throw new Error('expected queued');
    expect(second).toEqual({
      status: 'queued',
      notificationId: first.notificationId,
      created: false,
    });
    expect(await outboxFor(first.notificationId)).toHaveLength(1);
  });
});

describe('malformed requests throw, quoting nothing', () => {
  it.each([
    ['an unknown event', { event: 'nope' }],
    ['an unsupported locale', { locale: 'xx' }],
    ['a missing value', { values: {} }],
    ['an extra value', { values: { business: 'X', extra: 'Y' } }],
    ['a control character in a value', { values: { business: 'Example\u0007' } }],
    ['a line break in a one-line value', { values: { business: 'Example\nBakery' } }],
    ['an over-long value', { values: { business: 'x'.repeat(201) } }],
    ['a duplicated channel', { channelOrder: ['email', 'email'] }],
    ['an unknown channel', { channelOrder: ['pigeon'] }],
    ['an empty channel order', { channelOrder: [] }],
    ['a key with spaces', { key: 'has space' }],
  ])('%s', async (_what, over) => {
    const error = await inBusiness((ctx) =>
      send(ctx, key, channelTest(over as Partial<SendRequest<'channel_test'>>)),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(EMAIL);
  });

  it('an invalid address or none at all', async () => {
    for (const recipient of [{ email: 'not-an-address' }, { phone: '12345' }, {}]) {
      const error = await inBusiness((ctx) => send(ctx, key, channelTest({ recipient }))).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(InvalidRecipientError);
    }
    const values = await inBusiness((ctx) =>
      send(ctx, key, channelTest({ values: { business: '' } })),
    ).catch((e: unknown) => e);
    expect(values).toBeInstanceOf(InvalidValuesError);
  });
});

describe('no plaintext address is kept or logged', () => {
  // ROADMAP P0-14: logs hold no plaintext email addresses.
  it('notification_log, consent_records and the outbox hold hashes and ids only', async () => {
    const rows = await asSuperuser<{ t: string }>(
      testDb,
      `select row_to_json(l)::text as t from notification_log l
       union all select row_to_json(c)::text from consent_records c
       union all select row_to_json(o)::text from job_outbox o`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const address of [EMAIL, OTHER_EMAIL, 'katherine.example@example.com', PHONE]) {
      for (const r of rows) expect(r.t).not.toContain(address);
    }
    // No email address of any form, whatever the fixture.
    for (const r of rows) expect(r.t).not.toMatch(/[^\s"@]+@[^\s"@]+\.[a-z]+/i);
  });
});
