// End to end through pg-boss: a notification queued by send() in a business transaction is relayed
// from the outbox, run by the worker's notify.deliver handler with the configured email channel
// (the local stub, which sends nothing), logged, and left final with its plaintext cleared.
import { roleUrl, withBusiness } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { RecipientHashKey, send } from '@platform/notify';
import { randomBytes } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';
import { startWorker } from '../src/worker.js';

const testDb = useTestDatabase();

async function inBusiness<T extends Record<string, unknown>>(
  business: string,
  text: string,
  params: unknown[],
): Promise<T | undefined> {
  const client = await testDb.pool('app_owner').connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.business_id', $1, true)`, [business]);
    const { rows } = await client.query<T>(text, params);
    await client.query('commit');
    return rows[0];
  } finally {
    client.release();
  }
}

describe('the worker delivers notifications', () => {
  it('relays, delivers on the configured channel, logs, and clears the plaintext', async () => {
    const business = (await createTestBusiness(testDb.db)).id;
    const key = new RecipientHashKey(randomBytes(32));
    const errors: Error[] = [];
    const worker = await startWorker(
      {
        jobsDatabaseUrl: roleUrl(inject('platformDb').adminUrl, 'app_platform', testDb.name),
        notify: { email: { provider: 'stub' } },
      },
      { report: (e) => errors.push(e), signals: () => undefined },
    );
    try {
      const result = await withBusiness(testDb.db, business, (ctx) =>
        send(ctx, key, {
          event: 'channel_test',
          recipient: { email: 'ada.example@example.com' },
          locale: 'en',
          values: { business: 'Example Bakery' },
          key: 'worker:e2e',
        }),
      );
      if (result.status !== 'queued') throw new Error('expected queued');
      const deadline = performance.now() + 30_000;
      let row: { status: string; recipient: unknown } | undefined;
      for (;;) {
        row = await inBusiness<{ status: string; recipient: unknown }>(
          business,
          'select status, recipient from notifications where id = $1',
          [result.notificationId],
        );
        if (row?.status !== 'pending') break;
        if (performance.now() > deadline) throw new Error('not delivered within 30 s');
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(row).toEqual({ status: 'sent', recipient: null });
      expect(
        await inBusiness(
          business,
          'select channel, status, provider_ref from notification_log where notification_id = $1',
          [result.notificationId],
        ),
      ).toEqual({ channel: 'email', status: 'sent', provider_ref: 'stub' });
    } finally {
      await worker.stop(5_000);
    }
    expect(errors.map((e) => e.message)).toEqual([]);
  });
});
