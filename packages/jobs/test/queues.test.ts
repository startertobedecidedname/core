// The queue registry, job ids, and pg-boss's construction SQL as migration 0002 holds it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pgBossConstructionSql, pgBossSchemaVersion } from '../src/construction.js';
import { assertJobKey, jobId, uuidV5 } from '../src/job-id.js';
import { DEFAULT_RETRY, QUEUES, defineQueue, emptyPayload } from '../src/queues.js';

const BUSINESS_A = '0d6f1c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const BUSINESS_B = '1e7a2d3b-4c5f-4a6b-9c7d-8e9f0a1b2c3d';

describe('defineQueue()', () => {
  it('names the dead-letter queue and fills the default retry policy', () => {
    const q = defineQueue('orders.accepted', { scope: 'business', parse: emptyPayload });
    expect(q).toMatchObject({
      name: 'orders.accepted',
      scope: 'business',
      deadLetter: 'orders.accepted.dead',
      retry: DEFAULT_RETRY,
    });
    expect(Object.isFrozen(q) && Object.isFrozen(q.retry)).toBe(true);
  });

  it('overrides part of the retry policy', () => {
    const q = defineQueue('orders.accepted', {
      scope: 'business',
      parse: emptyPayload,
      retry: { retryLimit: 0 },
    });
    expect(q.retry).toEqual({ ...DEFAULT_RETRY, retryLimit: 0 });
  });

  it.each([
    'orders',
    'Orders.accepted',
    'orders.accepted.dead',
    'orders..accepted',
    'orders.accepted ',
    '.orders',
    `a.${'b'.repeat(99)}`,
  ])('refuses the queue name %j', (name) => {
    expect(() => defineQueue(name, { scope: 'business', parse: emptyPayload })).toThrow(
      'invalid queue name',
    );
  });

  it.each([
    { retryLimit: -1 },
    { retryLimit: 1.5 },
    { retryDelaySeconds: 0 },
    { retryDelayMaxSeconds: Number.NaN },
    { expireInSeconds: 0 },
  ])('refuses the retry policy %j', (retry) => {
    expect(() =>
      defineQueue('orders.accepted', { scope: 'business', parse: emptyPayload, retry }),
    ).toThrow('must be a whole number');
  });
});

describe('emptyPayload()', () => {
  it('accepts {} only', () => {
    expect(emptyPayload({})).toEqual({});
    for (const bad of [null, [], 'x', 1, { a: 1 }]) {
      expect(() => emptyPayload(bad)).toThrow('expected an empty payload');
    }
  });
});

describe('the registry', () => {
  it('every queue name is unique, and each dead-letter queue is its own name', () => {
    const names = Object.values(QUEUES).flatMap((q) => [q.name, q.deadLetter]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the heartbeat is a platform queue that never retries', () => {
    expect(QUEUES.heartbeat).toMatchObject({
      name: 'platform.heartbeat',
      scope: 'platform',
      retry: { retryLimit: 0, expireInSeconds: 30 },
    });
  });
});

describe('jobId()', () => {
  it('is RFC 9562 UUIDv5 (the RFC test vector)', () => {
    // RFC 9562 Appendix A.4: the DNS namespace and "www.example.com".
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('is the same for the same queue, business and key, and differs when any of them does', () => {
    const id = jobId('orders.accepted', BUSINESS_A, 'order:1');
    expect(jobId('orders.accepted', BUSINESS_A, 'order:1')).toBe(id);
    expect(
      new Set([
        id,
        jobId('orders.accepted', BUSINESS_B, 'order:1'),
        jobId('orders.ready', BUSINESS_A, 'order:1'),
        jobId('orders.accepted', BUSINESS_A, 'order:2'),
        jobId('orders.accepted', null, 'order:1'),
      ]).size,
    ).toBe(5);
  });

  it('the parts cannot run into each other', () => {
    // A key cannot contain the separator, so "a" + "b\nc" can never equal "a\nb" + "c".
    expect(() => jobId('orders.accepted', BUSINESS_A, 'x\ny')).toThrow('job key');
  });

  it.each(['', 'has space', 'a/b', 'é', 'x'.repeat(201)])('refuses the key %j', (key) => {
    expect(() => assertJobKey(key)).toThrow('job key');
  });
});

describe('pg-boss construction SQL', () => {
  const sqlText = pgBossConstructionSql();

  it('drops only pg-boss’s own BEGIN and COMMIT', () => {
    expect(sqlText).not.toMatch(/^\s*(BEGIN|COMMIT);\s*$/m);
    expect(sqlText).toContain('CREATE SCHEMA IF NOT EXISTS pgboss');
  });

  it('reads the schema version it installs', () => {
    expect(pgBossSchemaVersion(sqlText)).toBe(48);
    expect(() => pgBossSchemaVersion('select 1')).toThrow('no version insert');
  });

  it('migration 0002 holds exactly the SQL the installed pg-boss generates', () => {
    const migration = readFileSync(
      fileURLToPath(new URL('../../db/migrations/0002_jobs.sql', import.meta.url)),
      'utf8',
    );
    const block =
      /-- BEGIN pg-boss construction SQL \(schema version (\d+)\)\n([\s\S]*?)\n-- END pg-boss construction SQL/.exec(
        migration,
      );
    expect(block?.[1]).toBe(String(pgBossSchemaVersion(sqlText)));
    expect(block?.[2]).toBe(sqlText);
  });
});
