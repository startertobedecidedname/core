// Templates are i18n messages (ROADMAP P0-14): the renderer makes a message only from catalogue
// keys named by the event registry, in `en` and the pseudo-locale, and nothing else can make one.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QUEUES } from '@platform/jobs';
import { ATTEMPTS_PER_CHANNEL, CHANNELS } from '../src/channels.js';
import { EVENTS, registryKeys, templatesFor } from '../src/events.js';
import { render, RenderedMessage, RenderError } from '../src/render.js';

const catalogue = (locale: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL(`../../i18n/messages/${locale}/notify.json`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

function leafKeys(tree: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string'
      ? [`${prefix}${k}`]
      : leafKeys(v as Record<string, unknown>, `${prefix}${k}.`),
  );
}

describe('the event registry and the catalogue', () => {
  it('names exactly the keys of the notify catalogue, in en and the pseudo-locale', () => {
    const keys = [...registryKeys()].sort();
    expect(leafKeys(catalogue('en')).sort()).toEqual(keys);
    expect(leafKeys(catalogue('en-XA')).sort()).toEqual(keys);
  });

  it('matches the i18n census allow-list entry for the renderer (the keys its one call reads)', () => {
    const allowlist = JSON.parse(
      readFileSync(new URL('../../censuses/allowlists/i18n-keys.json', import.meta.url), 'utf8'),
    ) as { file: string; keys: string[] }[];
    const entry = allowlist.find((e) => e.file === 'packages/notify/src/render.ts');
    expect(entry?.keys.slice().sort()).toEqual(
      registryKeys()
        .map((k) => `notify.${k}`)
        .sort(),
    );
  });

  it('marketing and transactional events both exist, and WhatsApp has no template yet', () => {
    expect(EVENTS.channel_test.purpose).toBe('transactional');
    expect(EVENTS.business_news.purpose).toBe('marketing');
    expect(templatesFor('channel_test', 'whatsapp')).toBeUndefined();
  });

  it('gives the delivery queue a retry for every attempt on every channel', () => {
    expect(QUEUES.notification.retry.retryLimit + 1).toBe(ATTEMPTS_PER_CHANNEL * CHANNELS.length);
  });
});

describe('render()', () => {
  it('renders an email from the catalogue, with the values', async () => {
    const m = await render('channel_test', 'email', 'en', { business: 'Example Bakery' });
    expect(m).toBeInstanceOf(RenderedMessage);
    expect(m.channel).toBe('email');
    expect(m.subject).toBe('Test message from Example Bakery');
    expect(m.text).toContain('Example Bakery');
  });

  it('renders in the pseudo-locale', async () => {
    const m = await render('business_news', 'sms', 'en-XA', {
      business: 'Example Bakery',
      message: 'Open late on Friday',
    });
    expect(m.subject).toBeUndefined();
    expect(m.text).toBe('[Example Bakery: Open late on Friday]');
  });

  it('refuses a channel with no template, and a value that is missing', async () => {
    await expect(render('channel_test', 'whatsapp', 'en', { business: 'X' })).rejects.toThrow(
      RenderError,
    );
    await expect(render('channel_test', 'email', 'en', {})).rejects.toThrow(RenderError);
  });

  it('refuses a subject that would hold a line break, without quoting the value', async () => {
    const error = await render('channel_test', 'email', 'en', {
      business: 'Example\r\nBcc: someone@example.com',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RenderError);
    expect((error as Error).message).not.toContain('someone@example.com');
  });

  it('cannot be made outside the renderer, and never serialises its text', async () => {
    const Ctor = RenderedMessage as unknown as new (...args: unknown[]) => RenderedMessage;
    expect(() => new Ctor(Symbol('RenderedMessage'), 'email', 'Hi', 'text')).toThrow(TypeError);
    const m = await render('channel_test', 'email', 'en', { business: 'Example Bakery' });
    expect(JSON.stringify(m)).toBe('{"channel":"email"}');
  });
});
