import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import { checkQueueHandlers, QUEUE_REGISTRY_FILE, SCHEDULES_FILE } from '../src/queue-handlers.js';
import { listSourceFiles, readSourceFiles, repoRoot } from '../src/source-files.js';

const TEST_FILE = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/;

const registry = (entries: string) => `export const QUEUES = Object.freeze({\n${entries}\n});\n`;
const HEARTBEAT = `  heartbeat: defineQueue('platform.heartbeat', { scope: 'platform', parse }),`;
const ORDERS = `  orderAccepted: defineQueue('orders.accepted', { scope: 'business', parse }),`;
const schedules = (entries: string) =>
  `export const SCHEDULES = Object.freeze([\n${entries}\n]);\n`;
const HEARTBEAT_SCHEDULE = `  { queue: QUEUES.heartbeat, cron: '* * * * *' },`;
const handlers = (entries: string) =>
  `export function createHandlers(): Handlers {\n  return {\n${entries}\n  } satisfies Handlers;\n}\n`;

function check(files: Record<string, string>) {
  return checkQueueHandlers(Object.entries(files).map(([path, text]) => ({ path, text }))).map(
    (f) => `${f.file}:${String(f.line)} ${f.rule}`,
  );
}

const base = {
  [QUEUE_REGISTRY_FILE]: registry([HEARTBEAT, ORDERS].join('\n')),
  [SCHEDULES_FILE]: schedules(HEARTBEAT_SCHEDULE),
  'apps/worker/src/handlers.ts': handlers(
    '    heartbeat: beat,\n    orderAccepted: async () => {},',
  ),
  'apps/api/src/orders.ts': `await jobs.enqueue(ctx, QUEUES.orderAccepted, { orderId }, { key });\n`,
};

describe('queue-handler census on the repository', () => {
  it('every queue has a producer and a handler', () => {
    const root = repoRoot();
    const findings = checkQueueHandlers(
      readSourceFiles(
        root,
        listSourceFiles(root).filter((file) => !TEST_FILE.test(file)),
      ),
    );
    expect(findings.map(formatFinding)).toEqual([]);
  });
});

describe('checkQueueHandlers()', () => {
  it('passes when every queue is produced and handled', () => {
    expect(check(base)).toEqual([]);
  });

  it('a queue with no handler', () => {
    expect(
      check({ ...base, 'apps/worker/src/handlers.ts': handlers('    heartbeat: beat,') }),
    ).toEqual([`${QUEUE_REGISTRY_FILE}:3 queues/no-handler`]);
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
        'apps/api/src/more.ts': `await jobs.enqueue(ctx, QUEUES.gone, {}, { key });\n`,
        'apps/worker/src/extra.ts': `const h: Handlers = { stale: async () => {} };\n`,
      }),
    ).toEqual([
      'apps/api/src/more.ts:1 queues/unknown-queue',
      'apps/worker/src/extra.ts:1 queues/unknown-queue',
    ]);
  });

  it('fails closed on an enqueue whose queue it cannot read', () => {
    expect(
      check({ ...base, 'apps/api/src/more.ts': `await jobs.enqueue(ctx, queue, {}, { key });\n` }),
    ).toEqual(['apps/api/src/more.ts:1 queues/unresolved-producer']);
    expect(
      check({
        ...base,
        [SCHEDULES_FILE]: schedules(`${HEARTBEAT_SCHEDULE}\n  { queue: q, cron: 'x' },`),
      }),
    ).toEqual([`${SCHEDULES_FILE}:3 queues/unresolved-producer`]);
  });

  it('fails closed on a handler map it cannot read', () => {
    expect(
      check({
        ...base,
        'apps/worker/src/handlers.ts': handlers(
          '    heartbeat: beat,\n    orderAccepted: async () => {},\n    ...more,',
        ),
      }),
    ).toEqual(['apps/worker/src/handlers.ts:5 queues/unresolved-handler']);
    expect(
      check({ ...base, 'apps/worker/src/x.ts': 'const h = build() satisfies Handlers;\n' }),
    ).toEqual(['apps/worker/src/x.ts:1 queues/unresolved-handler']);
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

  it('a queue defined outside the registry', () => {
    expect(
      check({
        ...base,
        'apps/api/src/q.ts': `const q = defineQueue('x.y', { scope: 'business', parse });\n`,
      }),
    ).toEqual(['apps/api/src/q.ts:1 queues/defined-outside-registry']);
  });

  it('pg-boss outside packages/jobs, in any import form', () => {
    expect(
      check({
        ...base,
        'apps/api/src/a.ts': `import { PgBoss } from 'pg-boss';\n`,
        'apps/api/src/b.ts': `const m = await import('pg-boss');\n`,
        'apps/api/src/c.cjs': `const m = require('pg-boss');\n`,
        'apps/api/src/d.ts': `export { PgBoss } from 'pg-boss';\n`,
        'packages/jobs/src/ok.ts': `import { PgBoss } from 'pg-boss';\n`,
      }),
    ).toEqual([
      'apps/api/src/a.ts:1 queues/pg-boss-outside-jobs',
      'apps/api/src/b.ts:1 queues/pg-boss-outside-jobs',
      'apps/api/src/c.cjs:1 queues/pg-boss-outside-jobs',
      'apps/api/src/d.ts:1 queues/pg-boss-outside-jobs',
    ]);
  });

  it('ignores an enqueue with another shape (a stream controller)', () => {
    expect(check({ ...base, 'apps/web/src/s.ts': 'controller.enqueue(chunk);\n' })).toEqual([]);
  });
});
