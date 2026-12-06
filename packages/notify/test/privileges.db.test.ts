// The notification tables' walls (GUARDRAILS §2.3, §4; ARCHITECTURE §3, §10), against the real
// migrations: what each role may do, the append-only evidence, a final notification staying
// final, and one business never reaching another's notifications, log or consent.
import { withBusiness, type DbRole } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { consentAllows, recordConsent } from '../src/consent.js';
import { createNotificationHandler } from '../src/deliver.js';
import { send } from '../src/send.js';
import { queryIn } from './db-helpers.js';
import { EMAIL, fakeAdapter, hashKey } from './helpers.js';

const testDb = useTestDatabase();
const key = hashKey();
let a: string;
let b: string;
let pendingId: string;
let sentId: string;

const queue = (business: string, k: string) =>
  withBusiness(testDb.db, business, (ctx) =>
    send(ctx, key, {
      event: 'channel_test',
      recipient: { email: EMAIL },
      locale: 'en',
      values: { business: 'Example Bakery' },
      key: k,
      channelOrder: ['email'],
    }),
  ).then((r) => {
    if (r.status !== 'queued') throw new Error('expected queued');
    return r.notificationId;
  });

beforeAll(async () => {
  a = (await createTestBusiness(testDb.db)).id;
  b = (await createTestBusiness(testDb.db)).id;
  pendingId = await queue(a, 'walls:pending');
  sentId = await queue(a, 'walls:sent');
  await createNotificationHandler({
    pool: testDb.pool('app_platform'),
    channels: { email: fakeAdapter() },
  })({
    id: randomUUID(),
    businessId: a,
    payload: { notificationId: sentId },
    retryCount: 0,
    signal: new AbortController().signal,
  });
  await withBusiness(testDb.db, a, (ctx) =>
    recordConsent(ctx, key, {
      channel: 'email',
      address: EMAIL,
      purpose: 'marketing',
      granted: true,
      source: 'checkout',
    }),
  );
});

/** The SQLSTATE of running `text` as `role` inside business `business`, or 'ok'. */
async function outcome(role: DbRole, business: string, text: string, params: unknown[] = []) {
  try {
    await queryIn(testDb, role, business, text, params);
    return 'ok';
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
}

describe('notifications', () => {
  it('app_user adds and finds its id, but never reads an address or a value back', async () => {
    expect(await outcome('app_user', a, 'select id, key from notifications')).toBe('ok');
    for (const column of ['recipient', '"values"', 'recipient_hashes', 'event', '*']) {
      expect(await outcome('app_user', a, `select ${column} from notifications`), column).toBe(
        '42501',
      );
    }
    expect(
      await outcome('app_user', a, `update notifications set status = 'failed' where id = $1`, [
        pendingId,
      ]),
    ).toBe('42501');
    expect(
      await outcome('app_user', a, 'delete from notifications where id = $1', [pendingId]),
    ).toBe('42501');
  });

  it('app_platform moves a notification on but cannot add or remove one, nor move its business', async () => {
    expect(
      await outcome('app_platform', a, `update notifications set business_id = $1 where id = $2`, [
        b,
        pendingId,
      ]),
    ).toBe('42501');
    expect(
      await outcome('app_platform', a, 'delete from notifications where id = $1', [pendingId]),
    ).toBe('42501');
    expect(
      await outcome(
        'app_platform',
        a,
        `insert into notifications (business_id, key, event, purpose, locale, channels,
           recipient_hashes, recipient, "values")
         values ($1, 'x', 'channel_test', 'transactional', 'en', array['email'],
           array[repeat('a', 64)], '{}'::jsonb, '{}'::jsonb)`,
        [a],
      ),
    ).toBe('42501');
  });

  it('a final notification stays final, and pending keeps its plaintext only while pending', async () => {
    expect(
      await outcome(
        'app_platform',
        a,
        `update notifications set status = 'pending', recipient = '{}'::jsonb,
           "values" = '{}'::jsonb, finished_at = null where id = $1`,
        [sentId],
      ),
    ).toBe('23514');
    expect(
      await outcome('app_platform', a, `update notifications set recipient = null where id = $1`, [
        pendingId,
      ]),
    ).toBe('23514');
  });
});

describe('notification_log and consent_records are append-only', () => {
  for (const table of ['notification_log', 'consent_records']) {
    for (const role of ['app_user', 'app_platform', 'app_owner'] as const) {
      it(`${table}: ${role} cannot update, delete or truncate`, async () => {
        for (const statement of [
          `update ${table} set business_id = business_id`,
          `delete from ${table}`,
          `truncate ${table}`,
        ]) {
          expect(await outcome(role, a, statement), statement).not.toBe('ok');
        }
      });
    }
  }

  it('app_user may add log rows but not read them; app_platform may not read them either', async () => {
    expect(await outcome('app_user', a, 'select 1 from notification_log')).toBe('42501');
    expect(await outcome('app_platform', a, 'select 1 from notification_log')).toBe('42501');
    expect(
      await outcome(
        'app_user',
        a,
        `insert into notification_log (business_id, event, status, attempt, error_code, provider_ref)
         values ($1, 'channel_test', 'sent', 1, null, 'forged')`,
        [a],
      ),
    ).toBe('42501');
  });

  // send() logs only refusals; a delivery outcome is the worker's to log. So app_user cannot
  // forge a 'sent' or 'failed' row as evidence of a delivery.
  it('app_user may log a refusal only', async () => {
    for (const status of ['sent', 'failed', 'skipped']) {
      expect(
        await outcome(
          'app_user',
          a,
          `insert into notification_log (business_id, event, status, attempt, error_code)
           values ($1, 'channel_test', $2, 1, case when $2 = 'sent' then null else 'x' end)`,
          [a, status],
        ),
        status,
      ).toBe('23514');
    }
    expect(
      await outcome(
        'app_user',
        a,
        `insert into notification_log (business_id, event, status, attempt, error_code)
         values ($1, 'channel_test', 'refused', 0, 'no_channel')`,
        [a],
      ),
    ).toBe('ok');
  });

  it('the times are the database’s', async () => {
    expect(
      await outcome(
        'app_user',
        a,
        `insert into consent_records (business_id, channel, recipient_hash, purpose, granted,
           source, recorded_at)
         values ($1, 'email', repeat('a', 64), 'marketing', true, 'checkout', now() - interval '1 year')`,
        [a],
      ),
    ).toBe('42501');
  });
});

describe('tenant isolation', () => {
  it("B sees none of A's notifications, consent or log, by id or by key", async () => {
    for (const [role, text] of [
      ['app_user', `select id from notifications where id = '${pendingId}'`],
      ['app_platform', `select id from notifications where id = '${pendingId}'`],
      ['app_user', 'select id from consent_records'],
      ['app_platform', 'select id from consent_records'],
      ['app_owner', 'select id from notification_log'],
    ] as const) {
      expect(await queryIn(testDb, role, b, text), `${role}: ${text}`).toEqual([]);
    }
  });

  it("A's consent is not B's consent, and a key in A does not collide in B", async () => {
    const hash = key.hash(a, 'email', EMAIL);
    expect(
      await withBusiness(testDb.db, a, (ctx) => consentAllows(ctx, 'email', hash, 'marketing')),
    ).toBe(true);
    expect(
      await withBusiness(testDb.db, b, (ctx) => consentAllows(ctx, 'email', hash, 'marketing')),
    ).toBe(false);
    expect(key.hash(b, 'email', EMAIL)).not.toBe(hash);
    const inB = await queue(b, 'walls:pending');
    expect(inB).not.toBe(pendingId);
  });

  it("B's delivery job cannot deliver A's notification", async () => {
    const email = fakeAdapter();
    await createNotificationHandler({ pool: testDb.pool('app_platform'), channels: { email } })({
      id: randomUUID(),
      businessId: b,
      payload: { notificationId: pendingId },
      retryCount: 0,
      signal: new AbortController().signal,
    });
    expect(email.calls).toHaveLength(0);
    const [row] = await queryIn<{ status: string }>(
      testDb,
      'app_platform',
      a,
      'select status from notifications where id = $1',
      [pendingId],
    );
    expect(row?.status).toBe('pending');
  });

  it('app_user cannot write a row for another business', async () => {
    expect(
      await outcome(
        'app_user',
        a,
        `insert into consent_records (business_id, channel, recipient_hash, purpose, granted, source)
         values ($1, 'email', repeat('a', 64), 'marketing', true, 'checkout')`,
        [b],
      ),
    ).toBe('42501');
  });
});
