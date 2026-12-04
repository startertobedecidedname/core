// The API skeleton over Fastify's inject: health and readiness, request ids, the error model, rate
// limiting and the raw body on webhook routes (ROADMAP P0-09).
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, REQUEST_TIMEOUT_MS, type AppOptions } from '../src/app.js';
import { clientErrorStatus } from '../src/errors.js';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

async function make(options: Partial<AppOptions> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ config: { logLevel: 'silent', trustProxy: [] }, ...options });
  apps.push(app);
  return app;
}

const errorShape = (code: string) => ({ code, message: `error.${code}` });

describe('health and readiness', () => {
  it('GET /health answers 200 without touching dependencies', async () => {
    const app = await make({
      readiness: { database: () => Promise.reject(new Error('down')) },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /ready answers 200 when every check passes', async () => {
    const app = await make({ readiness: { database: () => Promise.resolve() } });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { database: 'ok' } });
  });

  it('GET /ready answers 503 with the error model when a check fails, without its message', async () => {
    const app = await make({
      readiness: {
        database: () => Promise.reject(new Error('connection to 10.0.0.1 refused')),
        queue: () => Promise.resolve(),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      ...errorShape('not_ready'),
      details: { checks: { database: 'failed', queue: 'ok' } },
    });
    expect(res.body).not.toContain('10.0.0.1');
  });

  it('GET /ready fails a check that never settles, after its timeout', async () => {
    const app = await make({
      readiness: { stuck: () => new Promise<void>(() => undefined) },
      readinessTimeoutMs: 50,
    });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ details: { checks: { stuck: 'failed' } } });
  });
});

describe('readiness check that throws synchronously', () => {
  it('fails that check with 503, and leaves no unhandled rejection behind', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const app = await make({
        readiness: {
          sync: (): Promise<void> => {
            throw new Error('thrown before any promise');
          },
        },
        readinessTimeoutMs: 20,
      });
      const res = await app.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ details: { checks: { sync: 'failed' } } });
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('request ids', () => {
  it('gives every response an x-request-id', async () => {
    const app = await make();
    const a = await app.inject({ method: 'GET', url: '/health' });
    const b = await app.inject({ method: 'GET', url: '/health' });
    expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.headers['x-request-id']).not.toBe(a.headers['x-request-id']);
  });

  it.each([
    'edge-0123456789abcdef',
    'short',
    'has spaces in it ok',
    'x'.repeat(129),
    'line break-0123456789',
  ])(
    'never takes the request id from the client (%s): a caller cannot forge or collide log ids',
    async (incoming) => {
      const app = await make();
      const res = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': incoming },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(res.headers['x-request-id']).not.toBe(incoming);
    },
  );
});

describe('timeouts', () => {
  it('ends a request that has not arrived in full within the request timeout', async () => {
    const app = await make();
    expect(app.server.requestTimeout).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(0);
  });
});

describe('error model', () => {
  async function withTestRoutes() {
    const app = await make();
    app.post(
      '/test/validated',
      { schema: { body: z.object({ name: z.string().min(2), qty: z.number().int() }) } },
      () => ({ ok: true }),
    );
    app.get('/test/boom', () => {
      throw new Error('database password is hunter2');
    });
    return app;
  }

  it('answers 404 with the error model for an unknown route', async () => {
    const app = await make();
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(errorShape('not_found'));
  });

  it('answers 400 with the field and rule broken, never the submitted value', async () => {
    const app = await withTestRoutes();
    const res = await app.inject({
      method: 'POST',
      url: '/test/validated',
      payload: { name: 'x-private-value', qty: 1.5 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      ...errorShape('invalid_request'),
      details: { issues: [{ in: 'body', path: '/qty', rule: 'invalid_type' }] },
    });
    expect(res.body).not.toContain('x-private-value');
  });

  it('answers 400 for malformed JSON', async () => {
    const app = await withTestRoutes();
    const res = await app.inject({
      method: 'POST',
      url: '/test/validated',
      headers: { 'content-type': 'application/json' },
      payload: '{"name": ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(errorShape('invalid_request'));
  });

  it('answers 415 for an unsupported content type', async () => {
    const app = await withTestRoutes();
    const res = await app.inject({
      method: 'POST',
      url: '/test/validated',
      headers: { 'content-type': 'application/x-unknown' },
      payload: 'x',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toEqual(errorShape('unsupported_media_type'));
  });

  it('answers 413 for a body over the limit', async () => {
    const app = await withTestRoutes();
    const res = await app.inject({
      method: 'POST',
      url: '/test/validated',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'x'.repeat(2 * 1024 * 1024), qty: 1 }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual(errorShape('payload_too_large'));
  });

  it.each([200, 204, 302, 399, 401, 404, 600, 99])(
    'answers 500 for an error from outside the framework that carries statusCode %i',
    async (statusCode) => {
      const lines: string[] = [];
      const app = await make({
        config: { logLevel: 'error', trustProxy: [] },
        logStream: { write: (line) => lines.push(line) },
      });
      app.get('/test/provider', () => {
        throw Object.assign(new Error('provider said no'), { statusCode });
      });
      const res = await app.inject({ method: 'GET', url: '/test/provider' });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual(errorShape('internal'));
      expect(lines.join('')).toContain('request failed');
    },
  );

  it('answers 400 in the error model for a URL that cannot be decoded, without echoing it', async () => {
    const app = await make();
    const res = await app.inject({ method: 'GET', url: '/test/%zz?token=query-value-5678' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(errorShape('invalid_request'));
    expect(res.body).not.toContain('query-value-5678');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('does not echo client-chosen object keys in validation paths', async () => {
    const app = await make();
    app.post(
      '/test/record',
      { schema: { body: z.object({ m: z.record(z.string(), z.number()) }) } },
      () => ({ ok: true }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/test/record',
      payload: { m: { 'person@example.invalid': 'x' } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('person@');
    expect(res.json()).toEqual({
      ...errorShape('invalid_request'),
      details: { issues: [{ in: 'body', path: '/m/*', rule: 'invalid_type' }] },
    });
  });

  it('answers 500 in the error model when a handler throws something that is not an error', async () => {
    const app = await make();
    app.get('/test/undefined', () => {
      throw undefined; // eslint-disable-line @typescript-eslint/only-throw-error
    });
    app.get('/test/null', () => {
      throw null; // eslint-disable-line @typescript-eslint/only-throw-error
    });
    app.get('/test/reject', () => Promise.reject()); // eslint-disable-line @typescript-eslint/prefer-promise-reject-errors
    for (const url of ['/test/undefined', '/test/null', '/test/reject']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(500);
      expect(res.json(), url).toEqual(errorShape('internal'));
    }
  });

  it('takes no client status from a thrown value that is not an object', () => {
    for (const thrown of [undefined, null, 'x', 404]) {
      expect(clientErrorStatus(thrown), String(thrown)).toBeUndefined();
    }
  });

  it("treats an error claiming the rate limiter's code as a server fault", async () => {
    const app = await make();
    app.get('/test/claims-limit', () => {
      throw Object.assign(new Error('provider said no'), { code: 'rate_limited', statusCode: 400 });
    });
    const res = await app.inject({ method: 'GET', url: '/test/claims-limit' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual(errorShape('internal'));
  });

  it('answers 500 with the error model and hides the internal message', async () => {
    const app = await withTestRoutes();
    const res = await app.inject({ method: 'GET', url: '/test/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual(errorShape('internal'));
    expect(res.body).not.toContain('hunter2');
  });
});

describe('logs', () => {
  it('log a request by route and status, never its path values, query, body or error message', async () => {
    const lines: string[] = [];
    const app = await make({
      config: { logLevel: 'info', trustProxy: [] },
      logStream: { write: (line) => lines.push(line) },
    });
    app.post('/test/items/:secretId', () => {
      throw new Error('row for person@example.invalid not found');
    });
    const res = await app.inject({
      method: 'POST',
      url: '/test/items/path-value-1234?token=query-value-5678',
      payload: { name: 'body-value-9012' },
      headers: { 'x-request-id': 'edge-0123456789abcdef' },
    });
    expect(res.statusCode).toBe(500);
    const log = lines.join('');
    for (const leaked of ['path-value-1234', 'query-value-5678', 'body-value-9012', 'person@']) {
      expect(log).not.toContain(leaked);
    }
    const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const id = res.headers['x-request-id'];
    expect(id).not.toBe('edge-0123456789abcdef');
    expect(entries.every((e) => e.requestId === id)).toBe(true);
    expect(entries).toContainEqual(
      expect.objectContaining({ req: { method: 'POST', route: '/test/items/:secretId' } }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({ err: expect.objectContaining({ type: 'Error' }) as unknown }),
    );
    expect(entries).toContainEqual(expect.objectContaining({ res: { statusCode: 500 } }));
  });

  it('never logs a message line, even one that looks like a stack frame', async () => {
    const lines: string[] = [];
    const app = await make({
      config: { logLevel: 'info', trustProxy: [] },
      logStream: { write: (line) => lines.push(line) },
    });
    app.get('/test/multiline', () => {
      throw new Error('first line\n    at 555-0100 person@example.invalid');
    });
    await app.inject({ method: 'GET', url: '/test/multiline' });
    const log = lines.join('');
    expect(log).not.toContain('555-0100');
    expect(log).not.toContain('person@');
    expect(log).toContain('"stack":["at ');
  });
});

describe('rate limiting', () => {
  it('answers 429 with the error model once a limited route is over its limit', async () => {
    const app = await make();
    app.get('/test/limited', { config: { rateLimit: { max: 2, timeWindow: 60_000 } } }, () => ({
      ok: true,
    }));
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await app.inject({ method: 'GET', url: '/test/limited' })).statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    const res = await app.inject({ method: 'GET', url: '/test/limited' });
    expect(res.json()).toEqual(errorShape('rate_limited'));
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('does not limit routes that do not opt in', async () => {
    const app = await make();
    for (let i = 0; i < 20; i++) {
      expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    }
  });

  it('counts per client address, taken from X-Forwarded-For only behind a trusted proxy', async () => {
    // Fastify's inject connects from 127.0.0.1.
    const app = await make({ config: { logLevel: 'silent', trustProxy: ['127.0.0.1'] } });
    app.get('/test/ip', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, (req) => ({
      ip: req.ip,
    }));
    const from = (ip: string) =>
      app.inject({ method: 'GET', url: '/test/ip', headers: { 'x-forwarded-for': ip } });
    expect((await from('203.0.113.1')).json()).toEqual({ ip: '203.0.113.1' });
    expect((await from('203.0.113.2')).statusCode).toBe(200);
    expect((await from('203.0.113.1')).statusCode).toBe(429);
  });

  it('ignores X-Forwarded-For from a client that is not a trusted proxy', async () => {
    const app = await make({ config: { logLevel: 'silent', trustProxy: ['10.0.0.0/8'] } });
    app.get('/test/ip', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, (req) => ({
      ip: req.ip,
    }));
    const from = (ip: string) =>
      app.inject({ method: 'GET', url: '/test/ip', headers: { 'x-forwarded-for': ip } });
    expect((await from('203.0.113.1')).json()).toEqual({ ip: '127.0.0.1' });
    expect((await from('203.0.113.2')).statusCode).toBe(429);
  });

  it('counts an IPv6 client by its /64, so one host cannot rotate addresses inside its prefix', async () => {
    const app = await make();
    app.get('/test/ip6', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, () => ({
      ok: true,
    }));
    const from = (remoteAddress: string) =>
      app.inject({ method: 'GET', url: '/test/ip6', remoteAddress });
    expect((await from('2001:db8:1:2::1')).statusCode).toBe(200);
    expect((await from('2001:db8:1:2:ffff:ffff:ffff:ffff')).statusCode).toBe(429);
    expect((await from('2001:db8:1:3::1')).statusCode).toBe(200);
  });

  it('counts an IPv4 client, also in IPv4-mapped form, by its full address', async () => {
    const app = await make();
    app.get('/test/ip4', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, () => ({
      ok: true,
    }));
    const from = (remoteAddress: string) =>
      app.inject({ method: 'GET', url: '/test/ip4', remoteAddress });
    expect((await from('203.0.113.1')).statusCode).toBe(200);
    expect((await from('::ffff:203.0.113.1')).statusCode).toBe(429);
    expect((await from('203.0.113.2')).statusCode).toBe(200);
  });
});

describe('webhook routes: the raw body, byte for byte', () => {
  async function withEcho() {
    return make({
      webhooks: (scope) => {
        scope.post('/test-echo', (req) => {
          const body = req.body as Buffer;
          return {
            isBuffer: Buffer.isBuffer(body),
            length: body.length,
            sha256: createHash('sha256').update(body).digest('hex'),
          };
        });
      },
    });
  }

  it.each([
    [
      'JSON with odd spacing and key order',
      'application/json',
      Buffer.from('{ "b":1,\n  "a" : [ 2 ,3 ] }\n'),
    ],
    [
      'bytes that are not UTF-8',
      'application/octet-stream',
      Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x0a]),
    ],
    ['a form body', 'application/x-www-form-urlencoded', Buffer.from('a=1&b=%20x&a=2')],
    ['random bytes', 'application/json', randomBytes(4096)],
  ])('hands the handler the exact bytes sent: %s', async (_label, type, payload) => {
    const app = await withEcho();
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/test-echo',
      headers: { 'content-type': type },
      payload,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      isBuffer: true,
      length: payload.length,
      sha256: createHash('sha256').update(payload).digest('hex'),
    });
  });

  it('rate-limits webhook routes by default', async () => {
    const app = await make({
      webhookRateLimit: { max: 2, timeWindow: 60_000 },
      webhooks: (scope) => {
        scope.post('/test-limited', () => ({ ok: true }));
      },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      statuses.push(
        (await app.inject({ method: 'POST', url: '/webhooks/test-limited', payload: 'x' }))
          .statusCode,
      );
    }
    expect(statuses).toEqual([200, 200, 429]);
  });

  it('hands the handler empty bytes for a request with no body and no content type', async () => {
    const app = await withEcho();
    const res = await app.inject({ method: 'POST', url: '/webhooks/test-echo' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ isBuffer: true, length: 0 });
  });

  it("refuses a webhook route's own config.rateLimit, which the scope's limiter would skip", async () => {
    await expect(
      make({
        webhooks: (scope) => {
          scope.post('/test-own-limit', { config: { rateLimit: { max: 1 } } }, () => ({ ok: 1 }));
        },
      }),
    ).rejects.toThrow(/webhookRateLimit/);
  });

  it('keeps JSON parsing on every other route', async () => {
    const app = await withEcho();
    app.post('/test/json', (req) => ({ type: typeof req.body, body: req.body }));
    const res = await app.inject({ method: 'POST', url: '/test/json', payload: { a: 1 } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ type: 'object', body: { a: 1 } });
  });
});
