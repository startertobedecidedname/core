// The queue registry, job ids, and pg-boss's construction SQL as migration 0005 holds it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pgBossConstructionSql, pgBossSchemaVersion } from '../src/construction.js';
import { assertJobKey } from '../src/producer.js';
import { DEFAULT_RETRY, QUEUES, defineQueue, emptyPayload } from '../src/queues.js';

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

describe('queue names and scopes', () => {
  it('a platform queue is named platform.<what>, and only a platform queue', () => {
    expect(() => defineQueue('platform.x', { scope: 'business', parse: emptyPayload })).toThrow(
      'platform queues, and only they',
    );
    expect(() => defineQueue('billing.close', { scope: 'platform', parse: emptyPayload })).toThrow(
      'platform queues, and only they',
    );
  });

  it('a queue may keep no dead letters', () => {
    expect(
      defineQueue('platform.x', { scope: 'platform', parse: emptyPayload, deadLetter: false })
        .deadLetter,
    ).toBeNull();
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
    const names = Object.values(QUEUES).flatMap((q) => [q.name, q.deadLetter ?? q.name + '.none']);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the heartbeat is a platform queue that never retries', () => {
    expect(QUEUES.heartbeat).toMatchObject({
      name: 'platform.heartbeat',
      scope: 'platform',
      deadLetter: null,
      retry: { retryLimit: 0, expireInSeconds: 30 },
    });
  });
});

describe('assertJobKey()', () => {
  it('accepts codes and ids', () => {
    expect(assertJobKey('order:0d6f1c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c:accepted')).toBe(
      'order:0d6f1c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c:accepted',
    );
  });

  it.each(['', 'has space', 'a/b', 'x\ny', 'é', 'a@b.c', 'x'.repeat(201), 7])(
    'refuses the key %j',
    (key) => {
      expect(() => assertJobKey(key)).toThrow('job key');
    },
  );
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

  it('migration 0005 holds exactly the SQL the installed pg-boss generates', () => {
    const migration = readFileSync(
      fileURLToPath(new URL('../../db/migrations/0005_jobs.sql', import.meta.url)),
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
