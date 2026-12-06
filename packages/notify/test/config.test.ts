// The delivery worker's notification settings, read once at boot (product-lead ruling: boot-time in
// the worker, fail closed). The stub provider, which sends nothing, runs only when NODE_ENV is
// exactly development or test; production, an unset NODE_ENV and any other value need a real
// provider, and a problem names the setting, never its value.
import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { notificationChannels, readNotifyWorkerConfig } from '../src/config.js';

/** A fictional key, random per run (never a literal: the secret scan rightly flags one). */
const KEY = `fixture_${randomBytes(12).toString('hex')}`;
const FROM = 'Notifications@Example.com';
const BOTH = { NOTIFY_EMAIL_API_KEY: KEY, NOTIFY_EMAIL_FROM: FROM };

describe('readNotifyWorkerConfig()', () => {
  it('uses the stub provider in development and test when nothing is set', () => {
    for (const NODE_ENV of ['development', 'test']) {
      expect(readNotifyWorkerConfig({ NODE_ENV })).toEqual({
        config: { email: { provider: 'stub' } },
        problems: [],
      });
    }
  });

  it('never uses the stub outside development and test: production, unset and anything else', () => {
    for (const NODE_ENV of ['production', undefined, '', 'staging', 'Production', 'TEST']) {
      const result = readNotifyWorkerConfig({ NODE_ENV });
      expect(result.config).toBeUndefined();
      expect(result.problems.join('\n')).toContain('NOTIFY_EMAIL_API_KEY');
      expect(result.problems.join('\n')).toContain('NOTIFY_EMAIL_FROM');
    }
  });

  it('reads the provider settings in every environment, normalising the sender', () => {
    for (const NODE_ENV of ['production', 'development', 'test', undefined]) {
      const { config, problems } = readNotifyWorkerConfig({ NODE_ENV, ...BOTH });
      expect(problems).toEqual([]);
      expect(config?.email.provider).toBe('resend');
      if (config?.email.provider !== 'resend') throw new Error('unreachable');
      expect(config.email.from).toBe('notifications@example.com');
      expect(config.email.apiKey.reveal()).toBe(KEY);
      expect(inspect(config)).not.toContain(KEY);
      expect(JSON.stringify(config)).not.toContain(KEY);
    }
  });

  it('refuses one setting without the other, everywhere', () => {
    for (const NODE_ENV of ['production', 'development', 'test']) {
      const noFrom = readNotifyWorkerConfig({ NODE_ENV, NOTIFY_EMAIL_API_KEY: KEY });
      expect(noFrom.config).toBeUndefined();
      expect(noFrom.problems.join('\n')).toContain('NOTIFY_EMAIL_FROM');
      const noKey = readNotifyWorkerConfig({ NODE_ENV, NOTIFY_EMAIL_FROM: FROM });
      expect(noKey.config).toBeUndefined();
      expect(noKey.problems.join('\n')).toContain('NOTIFY_EMAIL_API_KEY');
    }
  });

  it('refuses a malformed key or sender, and never quotes either', () => {
    const badKey = 're_bad key\r\nX-Injected: 1';
    const badFrom = 'not an address <x@example.com>';
    const { config, problems } = readNotifyWorkerConfig({
      NODE_ENV: 'production',
      NOTIFY_EMAIL_API_KEY: badKey,
      NOTIFY_EMAIL_FROM: badFrom,
    });
    expect(config).toBeUndefined();
    expect(problems).toHaveLength(2);
    const text = problems.join('\n');
    expect(text).not.toContain('re_bad');
    expect(text).not.toContain('not an address');
  });
});

describe('notificationChannels()', () => {
  it('gives an email adapter only (the other channels have none yet)', () => {
    const stub = notificationChannels({ email: { provider: 'stub' } }, fetch);
    expect(Object.keys(stub)).toEqual(['email']);
    const { config } = readNotifyWorkerConfig({ NODE_ENV: 'production', ...BOTH });
    if (config === undefined) throw new Error('unreachable');
    expect(Object.keys(notificationChannels(config, fetch))).toEqual(['email']);
  });
});
