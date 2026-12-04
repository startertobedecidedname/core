// The billing settings of a business (P0-20): each value comes from the settings registry, so a
// change to a setting changes what billing reads, and a business's own trial length wins.
import { randomUUID } from 'node:crypto';
import {
  withBusiness,
  writeBusinessSetting,
  writePlatformSetting,
  type Database,
} from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeAll, describe, expect, it } from 'vitest';
import { billingSettings } from '../src/index.js';

const testDb = useTestDatabase();
const platformDb = (): Database => drizzle({ client: testDb.pool('app_platform') });
const staff = { type: 'platform', id: randomUUID() } as const;

let a: string;
let b: string;

beforeAll(async () => {
  a = (await createTestBusiness(testDb.db)).id;
  b = (await createTestBusiness(testDb.db)).id;
});

const settingsOf = (businessId: string) =>
  withBusiness(testDb.db, businessId, (ctx) => billingSettings(ctx));

describe('billingSettings', () => {
  it('reads the defaults from the registry (PRODUCT §3 and Q4)', async () => {
    expect(await settingsOf(a)).toEqual({
      feeBps: 800,
      trialDays: 30,
      trialFeeMode: 'waived',
      dunningRetryDays: [1, 3, 5],
      dunningPauseDay: 7,
    });
  });

  it('follows a platform change and a business override, and nothing else', async () => {
    await writePlatformSetting(platformDb(), { key: 'fee.bps', value: 500, actor: staff });
    await writePlatformSetting(platformDb(), { key: 'dunning.pauseDay', value: 9, actor: staff });
    await withBusiness(testDb.db, a, (ctx) =>
      writeBusinessSetting(ctx, { key: 'trial.days', value: 60, actor: staff }),
    );
    expect(await settingsOf(a)).toMatchObject({ feeBps: 500, trialDays: 60, dunningPauseDay: 9 });
    expect(await settingsOf(b)).toMatchObject({ feeBps: 500, trialDays: 30, dunningPauseDay: 9 });
  });
});
