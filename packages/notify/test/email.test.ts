// The email adapter over HTTPS (ROADMAP P0-14), against a fake fetch: the request it makes, how it
// maps the provider's documented statuses, and that it never leaks the key or an address.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DeliveryOptions } from '../src/deliver.js';
import {
  RESEND_EMAILS_URL,
  resendEmailProvider,
  stubEmailProvider,
  USER_AGENT,
} from '../src/email.js';
import { render, type RenderedMessage } from '../src/render.js';
import { Secret } from '../src/secret.js';
import { EMAIL } from './helpers.js';

/** A fictional key, random per run (never a literal: the secret scan rightly flags one). */
const KEY = `fixture_${randomBytes(12).toString('hex')}`;

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(answer: Response | Error): typeof fetch & { calls: Captured[] } {
  const calls: Captured[] = [];
  const f = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  }) as unknown as typeof fetch & { calls: Captured[] };
  f.calls = calls;
  return f;
}

const options = (): DeliveryOptions => ({
  idempotencyKey: 'notification/00000000-0000-4000-8000-000000000001/0',
  signal: new AbortController().signal,
});

const email = (): Promise<RenderedMessage> =>
  render('channel_test', 'email', 'en', { business: 'Example Bakery' });

function provider(f: typeof fetch) {
  return resendEmailProvider({ apiKey: new Secret(KEY), from: 'Sender@Example.com', fetch: f });
}

describe('resendEmailProvider()', () => {
  it('POSTs the rendered email over HTTPS with the key, an idempotency key and a User-Agent', async () => {
    const f = fakeFetch(Response.json({ id: 'b0f1c3a2-0000-4000-8000-000000000000' }));
    const outcome = await provider(f).deliver(await email(), EMAIL, options());
    expect(outcome).toEqual({ ok: true, providerRef: 'b0f1c3a2-0000-4000-8000-000000000000' });
    const [call] = f.calls;
    expect(call?.url).toBe(RESEND_EMAILS_URL);
    expect(RESEND_EMAILS_URL.startsWith('https://')).toBe(true);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    expect(call?.init.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      'Idempotency-Key': options().idempotencyKey,
    });
    expect(JSON.parse(call?.init.body as string)).toEqual({
      from: 'sender@example.com',
      to: [EMAIL],
      subject: 'Test message from Example Bakery',
      text: expect.stringContaining('Example Bakery') as unknown,
    });
  });

  it.each([
    [429, true, 'rate_limited'],
    [409, true, 'conflict'],
    [500, true, 'provider_unavailable'],
    [503, true, 'provider_unavailable'],
    [401, false, 'auth'],
    [403, false, 'auth'],
    [422, false, 'rejected'],
    [400, false, 'rejected'],
  ])(
    'maps HTTP %i to retryable=%s, %s, without reading the body',
    async (status, retryable, code) => {
      let read = false;
      // highWaterMark 0: the stream pulls only when someone reads it.
      const body = new ReadableStream(
        {
          pull(controller) {
            read = true;
            controller.enqueue(new TextEncoder().encode(`{"message":"bad address ${EMAIL}"}`));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const outcome = await provider(fakeFetch(new Response(body, { status }))).deliver(
        await email(),
        EMAIL,
        options(),
      );
      expect(outcome).toEqual({ ok: false, retryable, code });
      expect(read).toBe(false);
    },
  );

  it('maps a network error to a retryable code, keeping nothing from it', async () => {
    const outcome = await provider(fakeFetch(new Error(`connect failed for ${KEY}`))).deliver(
      await email(),
      EMAIL,
      options(),
    );
    expect(outcome).toEqual({ ok: false, retryable: true, code: 'network' });
    expect(JSON.stringify(outcome)).not.toContain(KEY);
  });

  it('maps an abort (the job timed out or the worker stops) to timeout', async () => {
    const controller = new AbortController();
    controller.abort();
    const outcome = await provider(fakeFetch(new Error('aborted'))).deliver(await email(), EMAIL, {
      ...options(),
      signal: controller.signal,
    });
    expect(outcome).toEqual({ ok: false, retryable: true, code: 'timeout' });
  });

  it('keeps a provider id only in its documented shape; the send stands either way', async () => {
    const f = fakeFetch(Response.json({ id: `<script>${EMAIL}` }));
    expect(await provider(f).deliver(await email(), EMAIL, options())).toEqual({ ok: true });
  });

  it('refuses anything but a RenderedMessage for email, without calling the provider', async () => {
    const f = fakeFetch(Response.json({ id: 'x' }));
    const sms = await render('channel_test', 'sms', 'en', { business: 'Example Bakery' });
    const forged = {
      channel: 'email',
      subject: 'Hi',
      text: 'literal text',
    } as unknown as RenderedMessage;
    for (const message of [sms, forged]) {
      expect(await provider(f).deliver(message, EMAIL, options())).toEqual({
        ok: false,
        retryable: false,
        code: 'wrong_channel',
      });
    }
    expect(f.calls).toHaveLength(0);
  });

  it('refuses an idempotency key the provider would refuse', async () => {
    const f = fakeFetch(Response.json({ id: 'x' }));
    const outcome = await provider(f).deliver(await email(), EMAIL, {
      ...options(),
      idempotencyKey: 'k'.repeat(257),
    });
    expect(outcome).toMatchObject({ ok: false, retryable: false });
    expect(f.calls).toHaveLength(0);
  });
});

describe('stubEmailProvider()', () => {
  it('accepts a rendered email and sends nothing; refuses anything else', async () => {
    const stub = stubEmailProvider();
    expect(await stub.deliver(await email(), EMAIL, options())).toEqual({
      ok: true,
      providerRef: 'stub',
    });
    const forged = { channel: 'email', text: 'x' } as unknown as RenderedMessage;
    expect((await stub.deliver(forged, EMAIL, options())).ok).toBe(false);
  });
});
