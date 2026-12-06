import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import {
  checkPgBossManifests,
  checkQueueHandlers,
  HANDLERS_FILE,
  QUEUE_REGISTRY_FILE,
  SCHEDULES_FILE,
} from '../src/queue-handlers.js';
import {
  listPackageManifests,
  listSourceFiles,
  readSourceFiles,
  repoRoot,
} from '../src/source-files.js';

const TEST_FILE = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/;

const registry = (entries: string) => `export const QUEUES = Object.freeze({\n${entries}\n});\n`;
const HEARTBEAT = `  heartbeat: defineQueue('platform.heartbeat', { scope: 'platform', parse }),`;
const ORDERS = `  orderAccepted: defineQueue('orders.accepted', { scope: 'business', parse }),`;
const schedules = (entries: string) =>
  `export const SCHEDULES = Object.freeze([\n${entries}\n]);\n`;
const HEARTBEAT_SCHEDULE = `  { queue: QUEUES.heartbeat, cron: '* * * * *' },`;
const handlers = (entries: string) =>
  `export function createHandlers(): Handlers {\n  return {\n${entries}\n  } satisfies Handlers;\n}\n`;
const IMPORTS = `import { QUEUES, enqueueJob } from '@platform/jobs';\n`;
const PRODUCER = `${IMPORTS}await enqueueJob(ctx, QUEUES.orderAccepted, { orderId }, { key });\n`;

function check(files: Record<string, string>) {
  return checkQueueHandlers(Object.entries(files).map(([path, text]) => ({ path, text }))).map(
    (f) => `${f.file}:${String(f.line)} ${f.rule}`,
  );
}

const base = {
  [QUEUE_REGISTRY_FILE]: registry([HEARTBEAT, ORDERS].join('\n')),
  [SCHEDULES_FILE]: schedules(HEARTBEAT_SCHEDULE),
  [HANDLERS_FILE]: handlers('    heartbeat: beat,\n    orderAccepted: async () => {},'),
  'apps/api/src/orders.ts': PRODUCER,
};

/** `base`, with the producer file replaced by `text`. */
const producing = (text: string) => check({ ...base, 'apps/api/src/orders.ts': text });

// Parses every source file in the repository: seconds alone, longer beside a full test run.
const REPOSITORY_SCAN_TIMEOUT_MS = 30_000;

describe('queue-handler census on the repository', () => {
  it('every queue has a producer and a handler', { timeout: REPOSITORY_SCAN_TIMEOUT_MS }, () => {
    const root = repoRoot();
    const findings = checkQueueHandlers(
      readSourceFiles(
        root,
        listSourceFiles(root).filter((file) => !TEST_FILE.test(file)),
      ),
    );
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('only packages/jobs depends on pg-boss', () => {
    const root = repoRoot();
    const manifests = listPackageManifests(root);
    expect(manifests).toContain('packages/jobs/package.json');
    expect(checkPgBossManifests(readSourceFiles(root, manifests)).map(formatFinding)).toEqual([]);
  });
});

describe('checkQueueHandlers()', () => {
  it('passes when every queue is produced and handled', () => {
    expect(check(base)).toEqual([]);
  });

  it('a queue with no handler', () => {
    expect(check({ ...base, [HANDLERS_FILE]: handlers('    heartbeat: beat,') })).toEqual([
      `${QUEUE_REGISTRY_FILE}:3 queues/no-handler`,
    ]);
  });

  it('a queue that is never enqueued or scheduled', () => {
    const { ['apps/api/src/orders.ts']: _orders, ...rest } = base;
    expect(check(rest)).toEqual([`${QUEUE_REGISTRY_FILE}:3 queues/no-producer`]);
    expect(check({ ...base, [SCHEDULES_FILE]: schedules('') })).toEqual([
      `${QUEUE_REGISTRY_FILE}:2 queues/no-producer`,
    ]);
  });

  it('a producer or a handler naming a queue the registry lacks', () => {
    expect(
      check({
        ...base,
        'apps/api/src/more.ts': `${IMPORTS}await enqueueJob(ctx, QUEUES.gone, {}, { key });\n`,
        [HANDLERS_FILE]: handlers(
          '    heartbeat: beat,\n    orderAccepted: async () => {},\n    stale: async () => {},',
        ),
      }),
    ).toEqual([
      'apps/api/src/more.ts:2 queues/unknown-queue',
      `${HANDLERS_FILE}:5 queues/unknown-queue`,
    ]);
  });

  it('fails closed on an enqueue whose queue it cannot read', () => {
    expect(producing(`${IMPORTS}await enqueueJob(ctx, queue, {}, { key });\n`)).toEqual([
      'apps/api/src/orders.ts:2 queues/unresolved-producer',
      `${QUEUE_REGISTRY_FILE}:3 queues/no-producer`,
    ]);
    expect(
      check({
        ...base,
        [SCHEDULES_FILE]: schedules(`${HEARTBEAT_SCHEDULE}\n  { queue: q, cron: 'x' },`),
      }),
    ).toEqual([`${SCHEDULES_FILE}:3 queues/unresolved-producer`]);
  });

  it.each([
    ['spread arguments', 'await enqueueJob(...args);'],
    [
      'a spread among four arguments',
      'await enqueueJob(ctx, QUEUES.orderAccepted, ...p, { key });',
    ],
    ['too few arguments', 'await enqueueJob(ctx, QUEUES.orderAccepted, {});'],
    ['an alias', 'const e = enqueueJob;\nawait e(ctx, QUEUES.orderAccepted, {}, { key });'],
    ['.call', 'await enqueueJob.call(null, ctx, QUEUES.orderAccepted, {}, { key });'],
    ['a destructured reference', 'const { enqueueJob: e } = jobs;'],
    ['a string name', "await jobs['enqueueJob'](ctx, QUEUES.orderAccepted, {}, { key });"],
    ['a property access', 'await jobs.enqueueJob(ctx, QUEUES.orderAccepted, {}, { key });'],
  ])('fails closed on enqueueJob through %s', (_what, line) => {
    const findings = producing(`${IMPORTS}${line}\n`);
    expect(findings).toContain(`${QUEUE_REGISTRY_FILE}:3 queues/no-producer`);
    expect(findings.some((f) => f.startsWith('apps/api/src/orders.ts:'))).toBe(true);
  });

  it.each([
    ['an aliased import', `import { enqueueJob as e } from '@platform/jobs';`],
    ['a namespace import', `import * as jobs from '@platform/jobs';`],
    ['a dynamic import', `const jobs = await import('@platform/jobs');`],
    ['a template dynamic import', 'const jobs = await import(`@platform/jobs`);'],
    ['require', `const jobs = require('@platform/jobs');`],
    ['import = require', `import jobs = require('@platform/jobs');`],
    ['a star re-export', `export * from '@platform/jobs';`],
    ['a named re-export', `export { enqueueJob } from '@platform/jobs';`],
  ])('fails closed on %s of the producer', (_what, line) => {
    expect(
      check({ ...base, 'apps/api/src/more.ts': `${line}\n` }).filter((f) =>
        f.startsWith('apps/api/src/more.ts:'),
      ),
    ).toEqual(['apps/api/src/more.ts:1 queues/unresolved-producer']);
  });

  it('a helper inside packages/jobs cannot pass a hand-built queue to enqueueJob', () => {
    const helper =
      `import { enqueueJob } from './producer.js';\n` +
      'export const send = (ctx, q, p, o) => enqueueJob(ctx, q, p, o);\n';
    expect(check({ ...base, 'packages/jobs/src/helper.ts': helper })).toEqual([
      'packages/jobs/src/helper.ts:1 queues/unresolved-producer',
      'packages/jobs/src/helper.ts:2 queues/unresolved-producer',
    ]);
  });

  it('fails closed on a QUEUES that is not the registry', () => {
    for (const text of [
      `import { enqueueJob } from '@platform/jobs';\nconst QUEUES = { orderAccepted: other };`,
      `import { enqueueJob } from '@platform/jobs';\nimport { FAKE as QUEUES } from './fake.js';`,
      `import { enqueueJob } from '@platform/jobs';\nimport { QUEUES } from './fake.js';`,
      `${IMPORTS}function f(QUEUES) {}`,
    ]) {
      expect(
        producing(`${text}\nawait enqueueJob(ctx, QUEUES.orderAccepted, {}, { key });\n`),
        text,
      ).toContain('apps/api/src/orders.ts:2 queues/unresolved-registry');
    }
  });

  it('fails closed on a handler map it cannot read, or one outside the worker', () => {
    expect(
      check({
        ...base,
        [HANDLERS_FILE]: handlers(
          '    heartbeat: beat,\n    orderAccepted: async () => {},\n    ...more,',
        ),
      }),
    ).toEqual([`${HANDLERS_FILE}:5 queues/unresolved-handler`]);
    expect(
      check({
        ...base,
        [HANDLERS_FILE]: `${handlers('    heartbeat: beat,')}const h = build() satisfies Handlers;\n`,
      }),
    ).toEqual([
      `${HANDLERS_FILE}:6 queues/unresolved-handler`,
      `${QUEUE_REGISTRY_FILE}:3 queues/no-handler`,
    ]);
  });

  it('a decoy handler map does not count: outside the worker, or cast', () => {
    const decoy = 'const h = { orderAccepted: async () => {} } as unknown as Handlers;\n';
    expect(
      check({
        ...base,
        [HANDLERS_FILE]: handlers('    heartbeat: beat,'),
        'apps/api/src/decoy.ts': `const d: Handlers = { orderAccepted: async () => {} };\n${decoy}`,
      }),
    ).toEqual([
      'apps/api/src/decoy.ts:1 queues/unresolved-handler',
      'apps/api/src/decoy.ts:2 queues/unresolved-handler',
      `${QUEUE_REGISTRY_FILE}:3 queues/no-handler`,
    ]);
  });

  it('there is one handler map', () => {
    expect(
      check({
        ...base,
        [HANDLERS_FILE]: `${base[HANDLERS_FILE]}const extra = { heartbeat: beat } satisfies Handlers;\n`,
      }),
    ).toEqual([`${HANDLERS_FILE}:7 queues/unresolved-handler`]);
  });

  it('fails closed on a registry entry that is not a literal defineQueue call', () => {
    expect(
      check({
        ...base,
        [QUEUE_REGISTRY_FILE]: registry(`${HEARTBEAT}\n${ORDERS}\n  other: makeQueue(),`),
      }),
    ).toEqual([`${QUEUE_REGISTRY_FILE}:4 queues/unresolved-registry`]);
    const { [QUEUE_REGISTRY_FILE]: _registry, ...rest } = base;
    expect(check(rest)).toContain(`${QUEUE_REGISTRY_FILE}:1 queues/unresolved-registry`);
  });

  it.each([
    ['a call', `const q = defineQueue('x.y', { scope: 'business', parse });`],
    ['an alias', `import { defineQueue as dq } from '@platform/jobs/queues';`],
    ['a namespace', `const q = jobs.defineQueue('x.y', options);`],
    ['a string name', `const q = jobs['defineQueue']('x.y', options);`],
  ])('a queue defined outside the registry: %s', (_what, line) => {
    expect(check({ ...base, 'apps/api/src/q.ts': `${line}\n` })).toEqual([
      'apps/api/src/q.ts:1 queues/defined-outside-registry',
    ]);
  });

  it('a second defineQueue in the registry file, outside QUEUES', () => {
    expect(
      check({
        ...base,
        [QUEUE_REGISTRY_FILE]: `${base[QUEUE_REGISTRY_FILE]}const x = defineQueue('a.b', o);\n`,
      }),
    ).toEqual([`${QUEUE_REGISTRY_FILE}:5 queues/defined-outside-registry`]);
  });

  it('pg-boss outside packages/jobs, in any form', () => {
    const forms = {
      'apps/api/src/a.ts': `import { PgBoss } from 'pg-boss';`,
      'apps/api/src/b.ts': `const m = await import('pg-boss');`,
      'apps/api/src/c.cjs': `const m = require('pg-boss');`,
      'apps/api/src/d.ts': `export { PgBoss } from 'pg-boss';`,
      'apps/api/src/e.ts': 'const m = await import(`pg-boss`);',
      'apps/api/src/f.ts': `const m = createRequire(import.meta.url)('pg-boss');`,
      'apps/api/src/g.ts': `import m = require('pg-boss');`,
      'apps/api/src/h.ts': `type B = typeof import('pg-boss');`,
    };
    expect(
      check({
        ...base,
        ...Object.fromEntries(Object.entries(forms).map(([f, t]) => [f, `${t}\n`])),
        'packages/jobs/src/ok.ts': `import { PgBoss } from 'pg-boss';\n`,
      }),
    ).toEqual(Object.keys(forms).map((f) => `${f}:1 queues/pg-boss-outside-jobs`));
  });

  it('SQL or the table object reaching the jobs tables outside packages/jobs and packages/db', () => {
    expect(
      check({
        ...base,
        'apps/api/src/a.ts': `await tx.execute(sql\`insert into job_outbox values (\${x})\`);\n`,
        'apps/api/src/b.ts': `await pool.query('select * from PGBOSS.job');\n`,
        'apps/api/src/c.ts': `await tx.insert(schema.jobOutbox).values(row);\n`,
        'packages/db/src/schema/ok.ts': `export const jobOutbox = pgTable('job_outbox', {});\n`,
        'packages/jobs/src/ok.ts': `await tx.execute(sql\`select 1 from job_outbox\`);\n`,
      }),
    ).toEqual([
      'apps/api/src/a.ts:1 queues/jobs-tables-outside-jobs',
      'apps/api/src/b.ts:1 queues/jobs-tables-outside-jobs',
      'apps/api/src/c.ts:1 queues/jobs-tables-outside-jobs',
    ]);
  });

  it('ignores an enqueue with another shape (a stream controller)', () => {
    expect(check({ ...base, 'apps/web/src/s.ts': 'controller.enqueue(chunk);\n' })).toEqual([]);
  });
});

describe('checkPgBossManifests()', () => {
  const manifest = (path: string, json: object) => ({ path, text: JSON.stringify(json) });

  it('allows pg-boss in packages/jobs only', () => {
    expect(
      checkPgBossManifests([
        manifest('packages/jobs/package.json', { dependencies: { 'pg-boss': '1' } }),
        manifest('apps/api/package.json', { dependencies: { pg: '1' } }),
      ]),
    ).toEqual([]);
  });

  it.each(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])(
    'refuses pg-boss in another package (%s)',
    (field) => {
      expect(
        checkPgBossManifests([
          manifest('apps/worker/package.json', { [field]: { 'pg-boss': '1' } }),
        ]).map((f) => f.file),
      ).toEqual(['apps/worker/package.json']);
    },
  );

  it('fails closed on a manifest that does not parse', () => {
    expect(
      checkPgBossManifests([{ path: 'apps/x/package.json', text: '{' }]).map((f) => f.rule),
    ).toEqual(['queues/pg-boss-outside-jobs']);
  });
});
