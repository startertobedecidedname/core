// The vault over the real migrated database, as app_user with RLS on (ROADMAP P0-13).
import { listAuditLog, withBusiness, type AuditLogEntry } from '@platform/db';
import {
  assertMatrixCovers,
  createTestBusiness,
  describeIsolation,
  isolationCase,
  trackCalls,
  useTestDatabase,
  type Reach,
} from '@platform/db/testing';
import { sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { AwsKmsKeyProvider } from '../src/aws-kms-key-provider.js';
import { newDataKey, seal } from '../src/envelope.js';
import { VaultError } from '../src/errors.js';
import { aadOf, type KeyProvider } from '../src/key-provider.js';
import {
  createVault,
  type SecretInfo,
  type SecretRequest,
  type Vault,
  type VaultAccess,
} from '../src/vault.js';
import {
  ARN_1,
  ARN_2,
  devProvider,
  FakeKms,
  isZeroed,
  must,
  SpyProvider,
  TEST_ENV,
  UnboundProvider,
} from './helpers.js';
import { DevKeyProvider } from '../src/dev-key-provider.js';

const testDb = useTestDatabase();

const SYSTEM = { type: 'system' } as const;
const ACCESS: VaultAccess[] = [
  { caller: 'payments.stripe', provider: 'stripe', purpose: 'api_key' },
  { caller: 'payments.stripe', provider: 'stripe', purpose: 'webhook_secret' },
  { caller: 'payments.paystack', provider: 'paystack', purpose: 'api_key' },
  ...['iso_store', 'iso_use', 'iso_list', 'iso_rotate'].map((provider) => ({
    caller: 'tests.isolation',
    provider,
    purpose: 'api_key',
  })),
];

const request = (
  provider = 'stripe',
  purpose = 'api_key',
  caller = `payments.${provider}`,
): SecretRequest => ({ caller, provider, purpose, actor: SYSTEM });

/** A fictional secret, random per call: never a real credential. */
const fixtureSecret = () => `fixture-${randomBytes(12).toString('hex')}`;

let a: string;
let b: string;
// The isolation matrix's own pair: rotation re-wraps every secret of a business, so these hold
// only secrets sealed under the matrix's KEKs.
let isoA: string;
let isoB: string;
beforeAll(async () => {
  a = (await createTestBusiness(testDb.db)).id;
  b = (await createTestBusiness(testDb.db)).id;
  isoA = (await createTestBusiness(testDb.db)).id;
  isoB = (await createTestBusiness(testDb.db)).id;
});

const store = (vault: Vault, businessId: string, req: SecretRequest, secret: string) =>
  withBusiness(testDb.db, businessId, (ctx) => vault.store(ctx, req, secret));

/** Opens the secret and returns a copy of it (a test may; an adapter returning it is refused). */
async function reveal(vault: Vault, businessId: string, req: SecretRequest): Promise<string> {
  let copy = '';
  await vault.use(testDb.db, businessId, req, (secret) => {
    copy = secret.toString('utf8');
    return Promise.resolve();
  });
  return copy;
}

async function rejection(run: () => Promise<unknown>): Promise<VaultError> {
  const error = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(VaultError);
  return error as VaultError;
}

const auditLog = (businessId: string): Promise<AuditLogEntry[]> =>
  withBusiness(testDb.db, businessId, (ctx) => listAuditLog(ctx, { limit: 1000 }));
const entriesFor = async (businessId: string, action: string, secretId: string) =>
  (await auditLog(businessId)).filter(
    (e) => e.action === action && e.subjectType === 'vault_secret' && e.subjectId === secretId,
  );

/** Runs SQL as the superuser on this file's database: an attacker with full database access. */
async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(inject('platformDb').adminUrl);
  url.pathname = `/${testDb.name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    // A superuser can switch the table's triggers off; the scenarios here model exactly that.
    await client.query(`set session_replication_role = replica`);
    return await fn(client);
  } finally {
    await client.end();
  }
}

interface Row {
  id: string;
  business_id: string;
  ciphertext: Buffer;
  nonce: Buffer;
  wrapped_key: Buffer;
  kek_id: string;
  version: number;
  rotated_at: Date | null;
}
const rowOf = (id: string) =>
  asAdmin(async (c) =>
    must((await c.query<Row>('select * from vault_secrets where id = $1', [id])).rows[0]),
  );

/** Flips one bit of byte `i` (negative: from the end) of a bytea column, as the superuser. */
const flipByte = (id: string, column: 'ciphertext' | 'nonce' | 'wrapped_key', i: number) =>
  asAdmin((c) =>
    c.query(
      `update vault_secrets set ${column} = set_byte(${column}, p.i, get_byte(${column}, p.i) # 1)
       from (select case when $2::int < 0 then octet_length(${column}) + $2::int else $2::int end as i
             from vault_secrets where id = $1) p where id = $1`,
      [id, i],
    ),
  );

/** Copies the sealed columns of one row into another, as the superuser. */
const transplant = (from: string, to: string) =>
  asAdmin((c) =>
    c.query(
      `update vault_secrets t set ciphertext = f.ciphertext, nonce = f.nonce,
         wrapped_key = f.wrapped_key, kek_id = f.kek_id, version = f.version
       from vault_secrets f where f.id = $1 and t.id = $2`,
      [from, to],
    ),
  );

describe('store and use', () => {
  it('round-trips a secret and shows only its last 4 characters', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const secret = fixtureSecret();
    const info = await store(vault, a, request(), secret);
    expect(info).toMatchObject({ provider: 'stripe', purpose: 'api_key', version: 1 });
    expect(info.last4).toBe(secret.slice(-4));
    expect(Object.keys(info).sort()).toEqual(
      ['createdAt', 'id', 'kekId', 'last4', 'provider', 'purpose', 'rotatedAt', 'version'].sort(),
    );
    expect(await reveal(vault, a, request())).toBe(secret);
    const listed = await withBusiness(testDb.db, a, (ctx) => vault.list(ctx));
    expect(listed.find((s) => s.id === info.id)).toEqual(info);
    const row = await rowOf(info.id);
    expect(row.ciphertext.includes(Buffer.from(secret))).toBe(false);
    expect(row.nonce).toHaveLength(12);
  });

  it('replaces a secret in place with a new version, data key and nonce', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const req = request('stripe', 'webhook_secret');
    const first = await store(vault, a, req, fixtureSecret());
    const before = await rowOf(first.id);
    const replacement = fixtureSecret();
    const second = await store(vault, a, req, replacement);
    expect(second.id).toBe(first.id);
    expect(second.version).toBe(first.version + 1);
    expect(second.last4).toBe(replacement.slice(-4));
    const after = await rowOf(first.id);
    expect(after.nonce.equals(before.nonce)).toBe(false);
    expect(after.wrapped_key.equals(before.wrapped_key)).toBe(false);
    expect(await reveal(vault, a, req)).toBe(replacement);
  });

  it('shows no last 4 for a secret shorter than 12 characters', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const info = await store(vault, b, request('paystack'), 'short-fixt1');
    expect(info.last4).toBeNull();
    expect(await reveal(vault, b, request('paystack'))).toBe('short-fixt1');
    const longer = await store(vault, b, request('paystack'), 'short-fixt12');
    expect(longer.last4).toBe('xt12');
  });

  it('refuses an empty secret and one over 16 KiB', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    expect((await rejection(() => store(vault, a, request('paystack'), ''))).code).toBe(
      'invalid_input',
    );
    expect(
      (await rejection(() => store(vault, a, request('paystack'), 'x'.repeat(16_385)))).code,
    ).toBe('invalid_input');
  });

  it('answers not_found for a secret that was never stored, and audits nothing', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const error = await rejection(() => reveal(vault, business, request()));
    expect(error.code).toBe('not_found');
    expect(await auditLog(business)).toEqual([]);
  });

  it('refuses a second writer that races the first insert, instead of overwriting it', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    let release!: () => void;
    const parked = new Promise<void>((resolve) => (release = resolve));
    const first = withBusiness(testDb.db, business, async (ctx) => {
      const info = await vault.store(ctx, request(), fixtureSecret());
      await parked; // hold the uncommitted insert until the second writer is blocked on it
      return info;
    });
    const second = store(vault, business, request(), fixtureSecret()).then(
      () => undefined,
      (e: unknown) => e,
    );
    for (let i = 0; ; i++) {
      const { rows } = await asAdmin((c) =>
        c.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity
           where datname = current_database() and wait_event_type = 'Lock'`,
        ),
      );
      if (must(rows[0]).n > 0) break;
      if (i > 500) throw new Error('the second writer never blocked');
    }
    release();
    const info = await first;
    const error = await second;
    expect(error).toBeInstanceOf(VaultError);
    expect((error as VaultError).code).toBe('conflict');
    expect(info.version).toBe(1);
  });
});

describe('the allow-list', () => {
  it('refuses a caller, provider or purpose that is not on it, before touching the database', async () => {
    const spy = new SpyProvider(devProvider().provider);
    const vault = createVault({ keyProvider: spy, access: ACCESS });
    const info = await store(vault, a, request('paystack'), fixtureSecret());
    const auditBefore = (await auditLog(a)).length;
    for (const req of [
      request('paystack', 'api_key', 'payments.stripe'), // another adapter
      request('stripe', 'api_key', 'payments.paystack'), // the right purpose of another provider
      request('paystack', 'webhook_secret'), // a purpose not listed for this caller
      request('paystack', 'api_key', 'payments.paystack.extra'),
    ]) {
      expect((await rejection(() => reveal(vault, a, req))).code).toBe('forbidden');
      expect((await rejection(() => store(vault, a, req, fixtureSecret()))).code).toBe('forbidden');
    }
    expect(spy.unwrapCalls).toBe(0);
    expect((await auditLog(a)).length).toBe(auditBefore);
    expect((await rowOf(info.id)).version).toBe(info.version);
  });

  it('refuses malformed and duplicate entries', () => {
    const keyProvider = devProvider().provider;
    for (const access of [
      [{ caller: 'Payments', provider: 'stripe', purpose: 'api_key' }],
      [{ caller: 'payments.stripe', provider: 'str|pe', purpose: 'api_key' }],
      [{ caller: 'payments.stripe', provider: 'stripe', purpose: '' }],
      [{ caller: `a.${'b'.repeat(130)}`, provider: 'stripe', purpose: 'api_key' }],
      [must(ACCESS[0]), { ...must(ACCESS[0]) }],
    ]) {
      expect(() => createVault({ keyProvider, access })).toThrow(VaultError);
    }
  });
});

describe('every decrypt is audited', () => {
  // ROADMAP P0-13: every decrypt writes an audit row.
  it('writes one vault.decrypt entry per decrypt, naming the secret, the caller and the actor', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());
    expect(await entriesFor(business, 'vault.decrypt', info.id)).toHaveLength(0);
    const user = { type: 'user', id: randomUUID() } as const;
    await reveal(vault, business, request());
    await reveal(vault, business, request());
    await reveal(vault, business, { ...request(), actor: user });
    const entries = await entriesFor(business, 'vault.decrypt', info.id);
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.meta)).toEqual([
      { reference: 'payments.stripe' },
      { reference: 'payments.stripe' },
      { reference: 'payments.stripe' },
    ]);
    expect(entries.map((e) => [e.actorType, e.actorId])).toEqual([
      ['system', null],
      ['system', null],
      ['user', user.id],
    ]);
    const stored = await entriesFor(business, 'vault.store', info.id);
    expect(stored).toHaveLength(1);
    expect(must(stored[0]).meta).toEqual({ reference: 'payments.stripe' });
  });

  it('commits the audit entry before the secret is decrypted', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());
    let seenInside = -1;
    await vault.use(testDb.db, business, request(), async () => {
      seenInside = (await entriesFor(business, 'vault.decrypt', info.id)).length;
    });
    expect(seenInside).toBe(1);
  });

  // ROADMAP P0-13 (brief): a decrypt whose audit write fails returns nothing.
  it('decrypts nothing when the audit entry cannot be written', async () => {
    const spy = new SpyProvider(devProvider().provider);
    const vault = createVault({ keyProvider: spy, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const secret = fixtureSecret();
    const info = await store(vault, business, request(), secret);
    await asAdmin(async (c) => {
      await c.query(`create function test_refuse_decrypt_audit() returns trigger
        language plpgsql as $$ begin
          if new.action = 'vault.decrypt' then raise exception 'audit store unavailable'; end if;
          return new;
        end $$`);
      await c.query(`create trigger test_refuse_decrypt_audit before insert on audit_logs
        for each row execute function test_refuse_decrypt_audit()`);
    });
    try {
      let called = false;
      const error = await rejection(() =>
        vault.use(testDb.db, business, request(), (s) => {
          called = true;
          return Promise.resolve(s.toString('utf8'));
        }),
      );
      expect(error.code).toBe('audit_failed');
      expect(called).toBe(false);
      expect(spy.unwrapCalls).toBe(0); // the data key was never even unwrapped
      expect(inspect(error, { depth: 10 })).not.toContain(secret);
    } finally {
      await asAdmin(async (c) => {
        await c.query('drop trigger test_refuse_decrypt_audit on audit_logs');
        await c.query('drop function test_refuse_decrypt_audit()');
      });
    }
    expect(await entriesFor(business, 'vault.decrypt', info.id)).toHaveLength(0);
    // The control: with the audit write working again, the same call decrypts.
    expect(await reveal(vault, business, request())).toBe(secret);
  });
});

describe('the AAD binds each sealed row to its business, provider, purpose and version', () => {
  // A provider that does not bind the wrapped key to the context, so these failures come from the
  // data envelope's own AAD (with a real provider, the unwrap fails first: next test).
  const unbound = () => createVault({ keyProvider: new UnboundProvider(), access: ACCESS });

  it('fails when a row is moved to another business, provider or purpose, or its version changes', async () => {
    const vault = unbound();
    const business = (await createTestBusiness(testDb.db)).id;
    const other = (await createTestBusiness(testDb.db)).id;
    const source = await store(vault, business, request(), fixtureSecret());
    const cases: [string, string, SecretRequest][] = [];
    // business_id: the same provider, purpose and version under another business.
    const elsewhere = await store(vault, other, request(), fixtureSecret());
    cases.push(['business_id', other, request()]);
    // purpose: the same business, provider and version.
    const purpose = await store(
      vault,
      business,
      request('stripe', 'webhook_secret'),
      fixtureSecret(),
    );
    cases.push(['purpose', business, request('stripe', 'webhook_secret')]);
    // provider: the same business, purpose and version.
    const provider = await store(vault, business, request('paystack'), fixtureSecret());
    cases.push(['provider', business, request('paystack')]);
    for (const target of [elsewhere, purpose, provider]) {
      expect(target.version).toBe(source.version);
      await transplant(source.id, target.id);
    }
    for (const [field, businessId, req] of cases) {
      const error = await rejection(() => reveal(vault, businessId, req));
      expect(error.code, field).toBe('decrypt_failed');
    }
    // version: the row's own sealed bytes, under a different version.
    await asAdmin((c) =>
      c.query('update vault_secrets set version = 2 where id = $1', [source.id]),
    );
    expect((await rejection(() => reveal(vault, business, request()))).code).toBe('decrypt_failed');
    // The control: putting the version back opens it again.
    await asAdmin((c) =>
      c.query('update vault_secrets set version = 1 where id = $1', [source.id]),
    );
    expect(await reveal(vault, business, request())).toMatch(/^fixture-/);
  });

  it('fails at the unwrap with a real provider, which binds the data key to the same fields', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const other = (await createTestBusiness(testDb.db)).id;
    const source = await store(vault, business, request(), fixtureSecret());
    const target = await store(vault, other, request(), fixtureSecret());
    await transplant(source.id, target.id);
    expect((await rejection(() => reveal(vault, other, request()))).code).toBe(
      'key_provider_failed',
    );
  });
});

describe('tamper detection on the stored row', () => {
  it.each([
    ['ciphertext', 0],
    ['ciphertext', -17], // the last byte of the secret
    ['ciphertext', -1], // the last byte of the tag
    ['nonce', 0],
    ['nonce', -1],
    ['wrapped_key', 0],
    ['wrapped_key', -1],
  ] as const)('refuses a flipped bit in %s byte %i', async (column, i) => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const secret = fixtureSecret();
    const info = await store(vault, business, request(), secret);
    expect(await reveal(vault, business, request())).toBe(secret);
    await flipByte(info.id, column, i);
    const error = await rejection(() => reveal(vault, business, request()));
    expect(error.code).toBe(column === 'wrapped_key' ? 'key_provider_failed' : 'decrypt_failed');
    await flipByte(info.id, column, i); // the control: flipping it back opens it again
    expect(await reveal(vault, business, request())).toBe(secret);
  });
});

describe('key material is zeroed', () => {
  it('zeroes the data key after sealing and after opening, and the secret when the call settles', async () => {
    const spy = new SpyProvider(devProvider().provider);
    const vault = createVault({ keyProvider: spy, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    await store(vault, business, request(), fixtureSecret());
    expect(spy.wrapped).toHaveLength(1);
    expect(isZeroed(must(spy.wrapped[0]))).toBe(true);

    let handed: Buffer | undefined;
    let nonZeroInside = false;
    await vault.use(testDb.db, business, request(), (secret) => {
      handed = secret;
      nonZeroInside = !isZeroed(secret);
      return Promise.resolve();
    });
    expect(nonZeroInside).toBe(true);
    expect(isZeroed(must(handed))).toBe(true);
    expect(spy.unwrapped).toHaveLength(1);
    expect(isZeroed(must(spy.unwrapped[0]))).toBe(true);

    let thrownWith: Buffer | undefined;
    await expect(
      vault.use(testDb.db, business, request(), (secret) => {
        thrownWith = secret;
        return Promise.reject(new Error('adapter failed'));
      }),
    ).rejects.toThrow('adapter failed');
    expect(isZeroed(must(thrownWith))).toBe(true);
    expect(isZeroed(must(spy.unwrapped[1]))).toBe(true);
  });
});

describe('the secret never leaves the adapter call', () => {
  it('withholds a result or an error that contains the secret', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const secret = fixtureSecret();
    await store(vault, business, request(), secret);
    const leaks: ((s: Buffer) => Promise<unknown>)[] = [
      (s) => Promise.resolve(s.toString('utf8')),
      (s) => Promise.resolve(`Bearer ${s.toString('utf8')}`),
      (s) => Promise.resolve({ headers: { authorization: s.toString('utf8') } }),
      (s) => Promise.resolve(Buffer.from(s)),
      (s) => Promise.resolve({ body: { raw: new Uint8Array(s) } }),
      (s) => Promise.resolve(new Map([['key', [s.toString('utf8')]]])),
      (s) => Promise.resolve(new Set([s.toString('utf8')])),
      (s) => Promise.reject(new Error(`provider refused key ${s.toString('utf8')}`)),
      (s) => Promise.reject(new Error('wrapped', { cause: new Error(s.toString('utf8')) })),
      (s) =>
        Promise.reject(
          Object.assign(new Error('http 401'), { config: { key: s.toString('utf8') } }),
        ),
      // Forms review found that passed through.
      (s) => Promise.reject(new AggregateError([new Error(s.toString('utf8'))], 'all failed')),
      (s) =>
        Promise.resolve({ url: new URL(`https://api.example.com/v1?key=${s.toString('utf8')}`) }),
      (s) => Promise.resolve({ h: new Headers({ authorization: `Bearer ${s.toString('utf8')}` }) }),
      (s) =>
        Promise.resolve({
          r: new Request('https://api.example.com/v1', {
            headers: { authorization: `Bearer ${s.toString('utf8')}` },
          }),
        }),
      (s) =>
        Promise.reject(
          new Error(
            `Authorization: Basic ${Buffer.from(`acct:${s.toString('utf8')}`).toString('base64')}`,
          ),
        ),
      (s) => Promise.resolve(s.toString('base64')),
      (s) => Promise.resolve(s.toString('base64url')),
      (s) => Promise.resolve(s.toString('hex')),
      (s) => Promise.resolve(`key=${encodeURIComponent(`${s.toString('utf8')}/+ `)}`),
      (s) =>
        Promise.reject(
          Object.defineProperty(new Error('hidden'), 'request', {
            value: { key: s.toString('utf8') },
            enumerable: false,
          }),
        ),
      (s) => Promise.resolve({ [Symbol('key')]: s.toString('utf8') }),
      (s) => {
        let deep: unknown = s.toString('utf8');
        for (let i = 0; i < 40; i++) deep = { deep };
        return Promise.resolve(deep);
      },
      // Fails closed: a value whose properties cannot be read counts as holding the secret.
      () =>
        Promise.resolve({
          get x(): string {
            throw new Error('unreadable');
          },
        }),
      // Second review: a function with properties (an HTTP client instance is one), upper-case
      // hex, and a request whose body cannot be read here.
      (s) =>
        Promise.resolve({
          client: Object.assign(() => 0, { defaults: { key: s.toString('utf8') } }),
        }),
      (s) => Promise.resolve(s.toString('hex').toUpperCase()),
      () =>
        Promise.resolve({
          r: new Request('https://api.example.com/v1', { method: 'POST', body: 'opaque' }),
        }),
    ];
    for (const leak of leaks) {
      const error = await rejection(() => vault.use(testDb.db, business, request(), leak));
      expect(error.code).toBe('secret_leak');
      expect(error.cause).toBeUndefined();
      expect(inspect(error, { depth: 10 })).not.toContain(secret);
    }
    // An honest result and an honest error pass through unchanged.
    expect(
      await vault.use(testDb.db, business, request(), () => Promise.resolve({ ok: true })),
    ).toEqual({ ok: true });
    const honest = new Error('provider said no');
    await expect(
      vault.use(testDb.db, business, request(), () => Promise.reject(honest)),
    ).rejects.toBe(honest);
    // An honest provider error that carries the provider's response (its body is the provider's
    // reply, not ours) passes through too.
    const declined = Object.assign(new Error('http 402'), {
      response: new Response('{"error":"card_declined"}', {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
    });
    await expect(
      vault.use(testDb.db, business, request(), () => Promise.reject(declined)),
    ).rejects.toBe(declined);
  });

  it('finds the secret URL-encoded', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    // Characters that URL encoding changes, so the raw secret is not in the encoded text.
    const secret = `fixture/${randomBytes(8).toString('hex')}+key=value`;
    await store(vault, business, request(), secret);
    const error = await rejection(() =>
      vault.use(testDb.db, business, request(), (s) =>
        Promise.resolve(`https://api.example.com/?k=${encodeURIComponent(s.toString('utf8'))}`),
      ),
    );
    expect(error.code).toBe('secret_leak');
  });

  it('puts no secret material in any error it throws', async () => {
    const kms = new FakeKms();
    const spy = new SpyProvider(new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 }));
    const dataKeys: Buffer[] = [];
    const recording: KeyProvider = {
      get currentKekId() {
        return spy.currentKekId;
      },
      wrap: (k, c) => {
        dataKeys.push(Buffer.from(k));
        return spy.wrap(k, c);
      },
      unwrap: async (w, c) => {
        const k = await spy.unwrap(w, c);
        dataKeys.push(Buffer.from(k));
        return k;
      },
      rewrap: (w, t, c) => spy.rewrap(w, t, c),
    };
    const vault = createVault({ keyProvider: recording, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const secret = fixtureSecret();
    const info = await store(vault, business, request(), secret);
    expect(await reveal(vault, business, request())).toBe(secret);
    const row = await rowOf(info.id);

    const errors: VaultError[] = [];
    errors.push(
      await rejection(() => reveal(vault, business, request('stripe', 'api_key', 'x.y'))),
    );
    errors.push(await rejection(() => reveal(vault, business, request('paystack'))));
    errors.push(
      await rejection(() => vault.use(testDb.db, business, request(), (s) => Promise.resolve(s))),
    );
    kms.failNext = FakeKms.error('KMSInternalException', `failed for ${secret}`);
    errors.push(await rejection(() => reveal(vault, business, request())));
    await flipByte(info.id, 'ciphertext', 0);
    errors.push(await rejection(() => reveal(vault, business, request())));
    await flipByte(info.id, 'wrapped_key', -1);
    errors.push(await rejection(() => reveal(vault, business, request())));
    expect(errors.map((e) => e.code)).toEqual([
      'forbidden',
      'not_found',
      'secret_leak',
      'key_provider_failed',
      'decrypt_failed',
      'key_provider_failed',
    ]);

    expect(dataKeys.length).toBeGreaterThan(0);
    const material = [
      secret,
      ...dataKeys.flatMap((k) => [k.toString('hex'), k.toString('base64')]),
      ...[row.ciphertext, row.nonce, row.wrapped_key].flatMap((x) => [
        x.toString('hex'),
        x.toString('base64'),
      ]),
    ];
    for (const error of errors) {
      const text = `${inspect(error, { depth: 10, showHidden: true })}\n${String(error.stack)}\n${JSON.stringify(error)}`;
      for (const m of material) expect(text, error.code).not.toContain(m);
    }
  });
});

describe('rotation', () => {
  // ROADMAP P0-13: rotation re-wraps without changing plaintexts.
  it('re-wraps every data key under the new KEK, audited, without touching ciphertexts', async () => {
    const keks = { 'dev:one': randomBytes(32), 'dev:two': randomBytes(32) };
    const dev = (current: string, ids: string[]) =>
      new DevKeyProvider({
        keks: Object.fromEntries(ids.map((id) => [id, keks[id as keyof typeof keks]])),
        currentKekId: current,
        env: TEST_ENV,
      });
    const before = createVault({ keyProvider: dev('dev:one', ['dev:one']), access: ACCESS });
    const during = createVault({
      keyProvider: dev('dev:two', ['dev:one', 'dev:two']),
      access: ACCESS,
    });
    const after = createVault({ keyProvider: dev('dev:two', ['dev:two']), access: ACCESS });

    const business = (await createTestBusiness(testDb.db)).id;
    const other = (await createTestBusiness(testDb.db)).id;
    const plain = new Map<string, string>();
    const infos: SecretInfo[] = [];
    for (const req of [request(), request('stripe', 'webhook_secret'), request('paystack')]) {
      const secret = fixtureSecret();
      const info = await store(before, business, req, secret);
      plain.set(`${req.provider}/${req.purpose}`, secret);
      infos.push(info);
    }
    const untouched = await store(before, other, request(), fixtureSecret());
    const rowsBefore = await Promise.all(infos.map((i) => rowOf(i.id)));
    expect(rowsBefore.every((r) => r.kek_id === 'dev:one' && r.rotated_at === null)).toBe(true);

    // In batches of 2, so the job's loop over transactions is exercised.
    expect(await during.rotate(testDb.db, business, { actor: SYSTEM, batchSize: 2 })).toEqual({
      rewrapped: 3,
      failed: 0,
    });

    const rowsAfter = await Promise.all(infos.map((i) => rowOf(i.id)));
    for (const [i, r] of rowsAfter.entries()) {
      const was = must(rowsBefore[i]);
      expect(r.kek_id).toBe('dev:two');
      expect(r.wrapped_key.equals(was.wrapped_key)).toBe(false);
      expect(r.ciphertext.equals(was.ciphertext)).toBe(true);
      expect(r.nonce.equals(was.nonce)).toBe(true);
      expect(r.version).toBe(was.version);
      expect(r.rotated_at).toBeInstanceOf(Date);
      expect((await entriesFor(business, 'vault.rewrap', r.id)).map((e) => e.meta)).toEqual([{}]);
    }
    // The plaintexts are unchanged, and the old KEK is no longer needed to read them.
    for (const req of [request(), request('stripe', 'webhook_secret'), request('paystack')]) {
      expect(await reveal(after, business, req)).toBe(plain.get(`${req.provider}/${req.purpose}`));
    }
    expect((await rejection(() => reveal(before, business, request()))).code).toBe(
      'key_provider_failed',
    );
    // Another business's secrets are not touched by this business's rotation.
    expect((await rowOf(untouched.id)).kek_id).toBe('dev:one');
    // Idempotent: a second run has nothing left to re-wrap, and audits nothing.
    expect(await during.rotate(testDb.db, business, { actor: SYSTEM })).toEqual({
      rewrapped: 0,
      failed: 0,
    });
    for (const r of rowsAfter)
      expect(await entriesFor(business, 'vault.rewrap', r.id)).toHaveLength(1);
  });

  it('re-wraps through KMS ReEncrypt end to end', async () => {
    const kms = new FakeKms();
    const one = createVault({
      keyProvider: new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 }),
      access: ACCESS,
    });
    const two = createVault({
      keyProvider: new AwsKmsKeyProvider({ client: kms, keyArn: ARN_2, retiredKeyArns: [ARN_1] }),
      access: ACCESS,
    });
    const business = (await createTestBusiness(testDb.db)).id;
    const secret = fixtureSecret();
    const info = await store(one, business, request(), secret);
    expect(info.kekId).toBe(ARN_1);
    expect(await two.rotate(testDb.db, business, { actor: SYSTEM })).toEqual({
      rewrapped: 1,
      failed: 0,
    });
    expect((await rowOf(info.id)).kek_id).toBe(ARN_2);
    expect(await reveal(two, business, request())).toBe(secret);
  });

  it('refuses a batch size outside 1 to 1000', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    for (const batchSize of [0, 1001, 1.5]) {
      expect(
        (await rejection(() => vault.rotate(testDb.db, a, { actor: SYSTEM, batchSize }))).code,
      ).toBe('invalid_input');
    }
  });
});

// Review: the sealed row cannot be rolled back to an old secret, nor replaced, from outside the
// vault. A replacement must take the next version (and the AAD binds the version), a re-wrap keeps
// the version, and the times are the database's.
describe('the stored row moves forward only', () => {
  const asAppUser = (business: string, statement: ReturnType<typeof sql>) =>
    withBusiness(testDb.db, business, (ctx) => ctx.tx.execute(statement)).then(
      () => undefined,
      (e: unknown) => e,
    );
  const pgCode = (error: unknown): unknown => {
    for (let x: unknown = error; x instanceof Error; x = x.cause) {
      const code = (x as { code?: unknown }).code;
      if (code !== undefined) return code;
    }
    return undefined;
  };

  it('refuses to restore an earlier version of a secret', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const old = fixtureSecret();
    const info = await store(vault, business, request(), old);
    const v1 = await rowOf(info.id);
    await store(vault, business, request(), fixtureSecret());
    // Back to version 1: refused by the database.
    const rollback = await asAppUser(
      business,
      sql`update vault_secrets set ciphertext = ${v1.ciphertext}, nonce = ${v1.nonce},
            wrapped_key = ${v1.wrapped_key}, kek_id = ${v1.kek_id}, version = ${v1.version}
          where id = ${info.id}`,
    );
    expect(pgCode(rollback)).toBe('23514');
    // The old ciphertext under the next version: accepted by the table, refused by the AAD.
    expect(
      await asAppUser(
        business,
        sql`update vault_secrets set ciphertext = ${v1.ciphertext}, nonce = ${v1.nonce},
              wrapped_key = ${v1.wrapped_key}, kek_id = ${v1.kek_id}, version = version + 1
            where id = ${info.id}`,
      ),
    ).toBeUndefined();
    const error = await rejection(() => reveal(vault, business, request()));
    expect(['decrypt_failed', 'key_provider_failed']).toContain(error.code);
  });

  it('refuses a new ciphertext without the next version, and a re-wrap that changes the version or last 4', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());
    for (const statement of [
      sql`update vault_secrets set ciphertext = ${randomBytes(40)} where id = ${info.id}`,
      sql`update vault_secrets set nonce = ${randomBytes(12)}, version = version + 2 where id = ${info.id}`,
      sql`update vault_secrets set wrapped_key = ${randomBytes(60)}, version = version + 1 where id = ${info.id}`,
      sql`update vault_secrets set version = version + 1 where id = ${info.id}`,
      sql`update vault_secrets set last4 = 'zzzz' where id = ${info.id}`,
    ]) {
      expect(pgCode(await asAppUser(business, statement))).toBe('23514');
    }
  });

  it('keeps the times to the database, and the id to the database', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());
    for (const statement of [
      sql`update vault_secrets set created_at = now() - interval '1 year' where id = ${info.id}`,
      sql`update vault_secrets set rotated_at = null where id = ${info.id}`,
      sql`insert into vault_secrets (id, business_id, provider, purpose, ciphertext, nonce,
            wrapped_key, kek_id, version)
          values (${randomUUID()}, ${business}, 'paystack', 'api_key', ${randomBytes(40)},
            ${randomBytes(12)}, ${randomBytes(60)}, 'dev:one', 1)`,
    ]) {
      expect(pgCode(await asAppUser(business, statement))).toBe('42501');
    }
    expect(
      pgCode(
        await asAppUser(
          business,
          sql`insert into vault_secrets (business_id, provider, purpose, ciphertext, nonce,
                wrapped_key, kek_id, version)
              values (${business}, 'paystack', 'api_key', ${randomBytes(40)},
                ${randomBytes(12)}, ${randomBytes(60)}, 'dev:one', 5)`,
        ),
      ),
    ).toBe('23514');
  });
});

// Review: a row re-sealed under an attacker's own KMS key (another AWS account) is refused at use
// and is never laundered by rotation into the platform's KEK.
describe('a KEK the vault was not given', () => {
  const FOREIGN = 'arn:aws:kms:eu-west-1:999999999999:key/00000000-0000-4000-8000-0000000000ff';

  it('is refused by use() and skipped (audited) by rotate()', async () => {
    const kms = new FakeKms([ARN_1, ARN_2, FOREIGN]);
    const ours = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const vault = createVault({ keyProvider: ours, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());

    // The attacker seals a secret of their own for the next version under their own key, and
    // writes it in place as app_user (the column grants allow a replacement).
    const context = { businessId: business, provider: 'stripe', purpose: 'api_key', version: 2 };
    const dataKey = newDataKey();
    const sealed = seal(Buffer.from('fixture-attacker-chosen-secret'), aadOf(context), dataKey);
    const wrapped = await new AwsKmsKeyProvider({ client: kms, keyArn: FOREIGN }).wrap(
      dataKey,
      context,
    );
    await withBusiness(testDb.db, business, (ctx) =>
      ctx.tx.execute(sql`update vault_secrets set ciphertext = ${sealed.ciphertext},
          nonce = ${sealed.nonce}, wrapped_key = ${wrapped.wrappedKey}, kek_id = ${FOREIGN},
          version = 2 where id = ${info.id}`),
    );

    kms.sent.length = 0;
    const error = await rejection(() => reveal(vault, business, request()));
    expect(error.code).toBe('key_provider_failed');
    expect(error.detail).toBe('unknown_kek');
    expect(kms.sent).toHaveLength(0);

    const next = createVault({
      keyProvider: new AwsKmsKeyProvider({ client: kms, keyArn: ARN_2, retiredKeyArns: [ARN_1] }),
      access: ACCESS,
    });
    expect(await next.rotate(testDb.db, business, { actor: SYSTEM })).toEqual({
      rewrapped: 0,
      failed: 1,
    });
    expect((await rowOf(info.id)).kek_id).toBe(FOREIGN);
    expect((await entriesFor(business, 'vault.rewrap_failed', info.id)).map((e) => e.meta)).toEqual(
      [{ reason: 'key_provider_failed' }],
    );
  });
});

describe('rotation past a row it cannot re-wrap', () => {
  it('re-wraps the others, reports the failure, and ends', async () => {
    const keks = { 'dev:one': randomBytes(32), 'dev:two': randomBytes(32) };
    const before = createVault({
      keyProvider: new DevKeyProvider({ keks, currentKekId: 'dev:one', env: TEST_ENV }),
      access: ACCESS,
    });
    const during = createVault({
      keyProvider: new DevKeyProvider({ keks, currentKekId: 'dev:two', env: TEST_ENV }),
      access: ACCESS,
    });
    const business = (await createTestBusiness(testDb.db)).id;
    const infos = [];
    for (const req of [request(), request('stripe', 'webhook_secret'), request('paystack')]) {
      infos.push(await store(before, business, req, fixtureSecret()));
    }
    const sorted = [...infos].sort((x, y) => (x.id < y.id ? -1 : 1));
    const bad = must(sorted[0]);
    await flipByte(bad.id, 'wrapped_key', -1);
    // Batches of one, so the bad row is in a batch of its own and every batch is visited once.
    expect(await during.rotate(testDb.db, business, { actor: SYSTEM, batchSize: 1 })).toEqual({
      rewrapped: 2,
      failed: 1,
    });
    expect(await during.rotate(testDb.db, business, { actor: SYSTEM, batchSize: 1 })).toEqual({
      rewrapped: 0,
      failed: 1,
    });
    for (const info of infos) {
      expect((await rowOf(info.id)).kek_id).toBe(info.id === bad.id ? 'dev:one' : 'dev:two');
    }
  });

  it('refuses a re-wrap answered under another KEK than the current one', async () => {
    const { provider } = devProvider('dev:one', ['dev:one', 'dev:two']);
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(
      createVault({ keyProvider: provider, access: ACCESS }),
      business,
      request(),
      fixtureSecret(),
    );
    const liar: KeyProvider = {
      currentKekId: 'dev:two',
      wrap: (k, c) => provider.wrap(k, c),
      unwrap: (w, c) => provider.unwrap(w, c),
      // Re-wraps, but under the old KEK, and says so.
      rewrap: (w, _to, c) => provider.rewrap(w, 'dev:one', c),
    };
    const vault = createVault({ keyProvider: liar, access: ACCESS });
    expect(await vault.rotate(testDb.db, business, { actor: SYSTEM })).toEqual({
      rewrapped: 0,
      failed: 1,
    });
    expect((await rowOf(info.id)).kek_id).toBe('dev:one');
  });
});

describe('database grants', () => {
  it('lets app_user neither delete a secret nor move it to another business, provider or purpose', async () => {
    const vault = createVault({ keyProvider: devProvider().provider, access: ACCESS });
    const business = (await createTestBusiness(testDb.db)).id;
    const info = await store(vault, business, request(), fixtureSecret());
    for (const statement of [
      sql`delete from vault_secrets where id = ${info.id}`,
      sql`update vault_secrets set provider = 'paystack' where id = ${info.id}`,
      sql`update vault_secrets set purpose = 'other' where id = ${info.id}`,
      sql`update vault_secrets set business_id = ${a} where id = ${info.id}`,
      sql`truncate vault_secrets`,
    ]) {
      const error = await withBusiness(testDb.db, business, (ctx) =>
        ctx.tx.execute(statement),
      ).then(
        () => undefined,
        (e: unknown) => e,
      );
      let code: unknown;
      for (let x: unknown = error; x instanceof Error && code === undefined; x = x.cause) {
        code = (x as { code?: unknown }).code;
      }
      expect(code).toBe('42501'); // insufficient_privilege
    }
  });
});

// The isolation kit (ARCHITECTURE §3): business A cannot store over, decrypt, list or rotate B's
// secrets, and B's secret is intact afterwards. Every function of the vault is called through it.
const isoKeks = { 'dev:one': randomBytes(32), 'dev:two': randomBytes(32) };
const isoOld = createVault({
  keyProvider: new DevKeyProvider({ keks: isoKeks, currentKekId: 'dev:one', env: TEST_ENV }),
  access: ACCESS,
});
const tracked = trackCalls(
  createVault({
    keyProvider: new DevKeyProvider({ keks: isoKeks, currentKekId: 'dev:two', env: TEST_ENV }),
    access: ACCESS,
  }),
);
const isoRequest = (provider: string) => request(provider, 'api_key', 'tests.isolation');

interface Stored {
  owner: string;
  info: SecretInfo;
  secret: string;
}
async function prepareIn(vault: Vault, owner: string, provider: string): Promise<Stored> {
  const secret = fixtureSecret();
  return { owner, secret, info: await store(vault, owner, isoRequest(provider), secret) };
}
async function stillIntact(t: Stored): Promise<void> {
  const [now] = (await withBusiness(testDb.db, t.owner, (ctx) => isoOld.list(ctx))).filter(
    (s) => s.id === t.info.id,
  );
  expect(now).toEqual(t.info);
  expect(await reveal(isoOld, t.owner, isoRequest(t.info.provider))).toBe(t.secret);
}

describeIsolation<string>('vault isolation', () => ({ a: isoA, b: isoB }), [
  isolationCase<string, Stored>({
    name: 'store',
    prepare: (owner) => prepareIn(isoOld, owner, 'iso_store'),
    async act(actor, t): Promise<Reach> {
      await withBusiness(testDb.db, actor, (ctx) =>
        tracked.api.store(ctx, isoRequest('iso_store'), fixtureSecret()),
      );
      return (await rowOf(t.info.id)).version !== t.info.version ? 'ok' : 'not_found';
    },
    intact: (_owner, t) => stillIntact(t),
  }),
  isolationCase<string, Stored>({
    name: 'use',
    prepare: (owner) => prepareIn(isoOld, owner, 'iso_use'),
    async act(actor, t): Promise<Reach> {
      const opened = { same: false };
      try {
        await tracked.api.use(testDb.db, actor, isoRequest('iso_use'), (s) => {
          opened.same = s.equals(Buffer.from(t.secret));
          return Promise.resolve();
        });
      } catch (error) {
        if (error instanceof VaultError && error.code === 'not_found') return 'not_found';
        throw error;
      }
      return opened.same ? 'ok' : 'not_found';
    },
    intact: (_owner, t) => stillIntact(t),
  }),
  isolationCase<string, Stored>({
    name: 'list',
    prepare: (owner) => prepareIn(isoOld, owner, 'iso_list'),
    async act(actor, t): Promise<Reach> {
      const listed = await withBusiness(testDb.db, actor, (ctx) => tracked.api.list(ctx));
      return listed.some((s) => s.id === t.info.id) ? 'ok' : 'not_found';
    },
    intact: (_owner, t) => stillIntact(t),
  }),
  isolationCase<string, Stored>({
    name: 'rotate',
    prepare: (owner) => prepareIn(isoOld, owner, 'iso_rotate'),
    async act(actor, t): Promise<Reach> {
      await tracked.api.rotate(testDb.db, actor, { actor: SYSTEM });
      return (await rowOf(t.info.id)).kek_id === 'dev:two' ? 'ok' : 'not_found';
    },
    intact: (_owner, t) => stillIntact(t),
  }),
]);

afterAll(() => {
  // Every function of the vault was called by the matrix above (by real calls, not names).
  assertMatrixCovers(Object.keys(tracked.api), tracked.called);
});
