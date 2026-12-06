// The development key provider: refuses production (and anything but development or test), and
// binds each wrapped data key to its KEK and to the secret's context.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DevKeyProvider } from '../src/dev-key-provider.js';
import { newDataKey } from '../src/envelope.js';
import { VaultError } from '../src/errors.js';
import type { KeyContext } from '../src/key-provider.js';
import { devProvider, flipped, must, TEST_ENV } from './helpers.js';

const CONTEXT: KeyContext = {
  businessId: '00000000-0000-4000-8000-000000000001',
  provider: 'stripe',
  purpose: 'api_key',
  version: 3,
};

async function rejectsWith(code: string, run: () => Promise<unknown>): Promise<void> {
  const error = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(VaultError);
  expect((error as VaultError).code).toBe(code);
}

function refusedIn(env: Record<string, string | undefined>): unknown {
  try {
    new DevKeyProvider({ keks: { 'dev:one': randomBytes(32) }, currentKekId: 'dev:one', env });
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('DevKeyProvider refuses to start outside development and test', () => {
  // ROADMAP P0-13: the dev provider refuses to start in production.
  it('refuses NODE_ENV=production', () => {
    const error = refusedIn({ NODE_ENV: 'production' });
    expect(error).toBeInstanceOf(VaultError);
    expect((error as VaultError).code).toBe('dev_provider_refused');
  });

  it('refuses an unset NODE_ENV and every other value, whatever the case', () => {
    for (const NODE_ENV of [
      undefined,
      '',
      'Production',
      'PRODUCTION',
      'staging',
      'prod',
      ' test',
    ]) {
      const error = refusedIn({ NODE_ENV });
      expect(error, String(NODE_ENV)).toBeInstanceOf(VaultError);
      expect((error as VaultError).code).toBe('dev_provider_refused');
    }
  });

  it('starts in development and test', () => {
    expect(refusedIn({ NODE_ENV: 'development' })).toBeUndefined();
    expect(refusedIn({ NODE_ENV: 'test' })).toBeUndefined();
  });

  it('reads the process environment when none is given', () => {
    const before = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      expect(
        () => new DevKeyProvider({ keks: { 'dev:one': randomBytes(32) }, currentKekId: 'dev:one' }),
      ).toThrow(VaultError);
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  // Review: an `env` option can only narrow where the provider runs, never widen it. A process
  // in production refuses it even when the option says test.
  it('refuses when the process says production, whatever the env option says', async () => {
    const before = process.env.NODE_ENV;
    const env = { NODE_ENV: 'test' };
    const keks = { 'dev:one': randomBytes(32) };
    const provider = new DevKeyProvider({ keks, currentKekId: 'dev:one', env });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    try {
      for (const NODE_ENV of ['production', 'staging']) {
        process.env.NODE_ENV = NODE_ENV;
        const error = refusedIn(env);
        expect(error).toBeInstanceOf(VaultError);
        expect((error as VaultError).code).toBe('dev_provider_refused');
        await rejectsWith('dev_provider_refused', () => provider.unwrap(wrapped, CONTEXT));
      }
      delete process.env.NODE_ENV;
      expect(refusedIn(env)).toBeInstanceOf(VaultError);
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  it('refuses every operation once the environment says production', async () => {
    const env: Record<string, string | undefined> = { NODE_ENV: 'test' };
    const provider = new DevKeyProvider({
      keks: { 'dev:one': randomBytes(32), 'dev:two': randomBytes(32) },
      currentKekId: 'dev:one',
      env,
    });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    env.NODE_ENV = 'production';
    await rejectsWith('dev_provider_refused', () => provider.wrap(newDataKey(), CONTEXT));
    await rejectsWith('dev_provider_refused', () => provider.unwrap(wrapped, CONTEXT));
    await rejectsWith('dev_provider_refused', () => provider.rewrap(wrapped, 'dev:two', CONTEXT));
  });

  it('refuses malformed KEKs and an unknown current KEK', () => {
    const make = (keks: Record<string, Buffer>, currentKekId: string) => () =>
      new DevKeyProvider({ keks, currentKekId, env: TEST_ENV });
    expect(make({ 'dev:one': randomBytes(16) }, 'dev:one')).toThrow(VaultError);
    expect(make({ one: randomBytes(32) }, 'one')).toThrow(VaultError);
    expect(make({ 'dev:one': randomBytes(32) }, 'dev:two')).toThrow(VaultError);
  });
});

describe('DevKeyProvider wraps data keys', () => {
  it('round-trips a data key and never returns the KEK or the data key as the wrapped bytes', async () => {
    const { provider, keks } = devProvider();
    const dataKey = newDataKey();
    const wrapped = await provider.wrap(dataKey, CONTEXT);
    expect(wrapped.kekId).toBe('dev:one');
    expect(wrapped.wrappedKey.includes(dataKey)).toBe(false);
    expect(wrapped.wrappedKey.includes(must(keks['dev:one']))).toBe(false);
    expect((await provider.unwrap(wrapped, CONTEXT)).equals(dataKey)).toBe(true);
  });

  it.each([
    ['business_id', { businessId: '00000000-0000-4000-8000-000000000002' }],
    ['provider', { provider: 'paystack' }],
    ['purpose', { purpose: 'webhook_secret' }],
    ['version', { version: 4 }],
  ] as const)('refuses to unwrap under the wrong %s', async (_field, change) => {
    const { provider } = devProvider();
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    await rejectsWith('key_provider_failed', () =>
      provider.unwrap(wrapped, { ...CONTEXT, ...change }),
    );
  });

  it('detects a flipped bit in every byte of the wrapped key, and an unknown KEK', async () => {
    const { provider } = devProvider('dev:one', ['dev:one', 'dev:two']);
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    for (let i = 0; i < wrapped.wrappedKey.length; i++) {
      await rejectsWith('key_provider_failed', () =>
        provider.unwrap({ ...wrapped, wrappedKey: flipped(wrapped.wrappedKey, i) }, CONTEXT),
      );
    }
    await rejectsWith('key_provider_failed', () =>
      provider.unwrap({ ...wrapped, kekId: 'dev:two' }, CONTEXT),
    );
    await rejectsWith('key_provider_failed', () =>
      provider.unwrap({ ...wrapped, kekId: 'dev:three' }, CONTEXT),
    );
  });

  it('re-wraps under another KEK: the new wrapped key opens with that KEK alone', async () => {
    const keks = { 'dev:one': randomBytes(32), 'dev:two': randomBytes(32) };
    const both = new DevKeyProvider({ keks, currentKekId: 'dev:one', env: TEST_ENV });
    const dataKey = newDataKey();
    const before = await both.wrap(dataKey, CONTEXT);
    const after = await both.rewrap(before, 'dev:two', CONTEXT);
    expect(after.kekId).toBe('dev:two');
    expect(after.wrappedKey.equals(before.wrappedKey)).toBe(false);
    const onlyTwo = new DevKeyProvider({
      keks: { 'dev:two': keks['dev:two'] },
      currentKekId: 'dev:two',
      env: TEST_ENV,
    });
    expect((await onlyTwo.unwrap(after, CONTEXT)).equals(dataKey)).toBe(true);
    await rejectsWith('key_provider_failed', () => onlyTwo.unwrap(before, CONTEXT));
  });
});
