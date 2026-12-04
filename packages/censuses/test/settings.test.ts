import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import { checkDeadSettings, SETTINGS_REGISTRY_FILE } from '../src/settings.js';
import {
  listSourceFiles,
  readSourceFiles,
  repoRoot,
  type SourceFile,
} from '../src/source-files.js';

const REG = SETTINGS_REGISTRY_FILE;
const APP = 'apps/api/src/quote.ts';

const entry = (key: string) =>
  `  '${key}': defineSetting({ type: 'boolean', default: false, overridable: false, description: 'x' }),`;

/** A registry whose entries start on line 3. */
const registry = (...keys: string[]) =>
  `import { defineSetting } from './definitions.js';\nexport const SETTINGS = Object.freeze({\n${keys
    .map(entry)
    .join('\n')}\n});\n`;

/** A reader module whose body starts on line 3. */
const reader = (body: string, imports = "import { readSetting } from '@platform/db';") =>
  `${imports}\nexport async function quote(ctx: unknown) {\n${body}\n}\n`;

function check(files: Record<string, string>) {
  return checkDeadSettings(Object.entries(files).map(([path, text]) => ({ path, text })));
}

const rules = (files: Record<string, string>) =>
  check(files).map((f) => [f.file, f.line, f.rule] as const);

function repoSources(): SourceFile[] {
  const root = repoRoot();
  return readSourceFiles(
    root,
    listSourceFiles(root).filter((file) => !/(^|\/)test\/|\.test\.[cm]?[jt]sx?$/.test(file)),
  );
}

describe('dead-settings census on the repository', () => {
  it('every registered setting is read, and every read names a registered setting', () => {
    expect(checkDeadSettings(repoSources()).map(formatFinding)).toEqual([]);
  });

  it('finds the real registry and its settings (so the pass is not vacuous)', () => {
    const sources = repoSources();
    const real = sources.find((s) => s.path === REG);
    expect(real?.text).toContain("'fee.bps': defineSetting(");
    // Without any reader, every registered setting is a finding.
    const unread = checkDeadSettings(
      sources.filter((s) => !s.path.startsWith('packages/billing/')),
    );
    expect(unread.map((f) => f.rule)).toEqual(Array(5).fill('settings/unread'));
    expect(unread.map((f) => f.message.split(' ')[0])).toEqual([
      'fee.bps',
      'trial.days',
      'trial.feeMode',
      'dunning.retryDays',
      'dunning.pauseDay',
    ]);
  });

  it('a setting added to the real registry with no reader fails, at its line', () => {
    const sources = repoSources().map((s) =>
      s.path === REG
        ? {
            ...s,
            text: s.text.replace(
              'export const SETTINGS = Object.freeze({\n',
              `export const SETTINGS = Object.freeze({\n${entry('feature.unread')}\n`,
            ),
          }
        : s,
    );
    const findings = checkDeadSettings(sources);
    const line = (sources.find((s) => s.path === REG)?.text.split('\n') ?? []).findIndex((l) =>
      l.includes("'feature.unread'"),
    );
    expect(findings).toEqual([
      {
        file: REG,
        line: line + 1,
        rule: 'settings/unread',
        message: 'feature.unread is defined but no code reads it',
      },
    ]);
  });
});

describe('dead-settings census: planted violations', () => {
  it('passes a registry whose every setting is read, by either reader', () => {
    expect(
      check({
        [REG]: registry('a.one', 'a.two'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n  return readPlatformSetting(ctx, `a.two`);",
          "import { readPlatformSetting, readSetting } from '@platform/db';",
        ),
      }),
    ).toEqual([]);
  });

  it('an unread setting, at its line in the registry', () => {
    expect(
      check({
        [REG]: registry('a.one', 'a.two'),
        [APP]: reader("  return readSetting(ctx, 'a.one');"),
      }),
    ).toEqual([
      {
        file: REG,
        line: 4,
        rule: 'settings/unread',
        message: 'a.two is defined but no code reads it',
      },
    ]);
  });

  it('a read of a setting the registry lacks, at the read', () => {
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader("  await readSetting(ctx, 'a.one');\n  return readSetting(ctx, 'a.typo');"),
      }),
    ).toEqual([[APP, 4, 'settings/undefined']]);
  });

  it('a key that is not a string literal', () => {
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n  const k = 'a.one';\n  return readSetting(ctx, k);",
        ),
      }),
    ).toEqual([[APP, 5, 'settings/unresolved-read']]);
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n  return readSetting(ctx, `a.${'one'}`);",
        ),
      }),
    ).toEqual([[APP, 4, 'settings/unresolved-read']]);
  });

  it('a call with the wrong number of arguments, or a spread', () => {
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n  await readSetting('a.one');\n" +
            "  await readSetting(ctx, 'a.one', 1);\n  return readSetting(...[ctx, 'a.one']);",
        ),
      }),
    ).toEqual([
      [APP, 4, 'settings/unresolved-read'],
      [APP, 5, 'settings/unresolved-read'],
      [APP, 6, 'settings/unresolved-read'],
    ]);
  });

  it('an aliased import, a reference, a property access and the name as a string', () => {
    const files = {
      [REG]: registry('a.one'),
      [APP]:
        "import { readSetting as read } from '@platform/db';\n" + // 1
        'import { readSetting } from "@platform/db";\n' + // 2
        'export const r = readSetting;\n' + // 3
        "export const p = (db: any) => db.readSetting(db, 'a.one');\n" + // 4
        "export const s = (db: any) => db['readSetting'](db, 'a.one');\n" + // 5
        "export const t = (ctx: any) => readSetting(ctx, 'a.one');\n", // 6 (counted)
    };
    expect(rules(files)).toEqual([
      [APP, 1, 'settings/unresolved-read'],
      [APP, 3, 'settings/unresolved-read'],
      [APP, 4, 'settings/unresolved-read'],
      [APP, 5, 'settings/unresolved-read'],
    ]);
  });

  it('a re-export outside packages/db, and a namespace, star or dynamic import of @platform/db', () => {
    const files = {
      [REG]: registry('a.one'),
      [APP]: reader(
        "  await readSetting(ctx, 'a.one');\n" + // 3
          "  const m = await import('@platform/db');\n" + // 4
          '  const n = await import(name);\n' + // 5
          "  const o = await import(`@platform/${'db'}`);\n" + // 6
          "  const ok = await import(`../messages/${'en'}.json`);\n" + // 7 (cannot name it)
          '  return [m, n, o, ok];',
      ),
      'apps/web/src/a.ts': "import * as db from '@platform/db';\nexport { db };\n",
      'apps/web/src/b.ts': "export * from '@platform/db';\n",
      'apps/web/src/c.ts': "export { readSetting } from '@platform/db';\n",
    };
    expect(rules(files)).toEqual([
      [APP, 4, 'settings/unresolved-read'],
      [APP, 5, 'settings/unresolved-read'],
      [APP, 6, 'settings/unresolved-read'],
      ['apps/web/src/a.ts', 1, 'settings/unresolved-read'],
      ['apps/web/src/b.ts', 1, 'settings/unresolved-read'],
      ['apps/web/src/c.ts', 1, 'settings/unresolved-read'],
    ]);
  });

  it('a plain re-export or relative import inside packages/db is allowed, and its reads count', () => {
    expect(
      check({
        [REG]: registry('a.one'),
        'packages/db/src/index.ts': "export { readPlatformSetting } from './settings/index.js';\n",
        'packages/db/src/seed/x.ts':
          "import { readPlatformSetting } from '../settings/index.js';\n" +
          "export const x = (db: any) => readPlatformSetting(db, 'a.one');\n",
      }),
    ).toEqual([]);
  });

  it('the registry read directly, outside the settings module', () => {
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n  return SETTINGS['a.one'].default;",
          "import { readSetting } from '@platform/db';",
        ),
      }),
    ).toEqual([[APP, 4, 'settings/registry-outside-settings']]);
  });

  it('a setting defined outside the registry', () => {
    expect(
      rules({
        [REG]: registry('a.one') + "export const STRAY = defineSetting({ type: 'boolean' });\n",
        [APP]: reader("  return readSetting(ctx, 'a.one');"),
        'packages/billing/src/x.ts':
          "import { defineSetting } from '@platform/db';\nexport const y = defineSetting({});\n",
      }),
    ).toEqual([
      ['packages/billing/src/x.ts', 1, 'settings/defined-outside-registry'],
      ['packages/billing/src/x.ts', 2, 'settings/defined-outside-registry'],
      [REG, 5, 'settings/defined-outside-registry'],
    ]);
  });

  it('a registry entry it cannot resolve, and a missing registry', () => {
    expect(
      rules({
        [REG]:
          "import { defineSetting } from './definitions.js';\n" +
          'const shared = defineSetting({});\n' +
          'export const SETTINGS = Object.freeze({\n' +
          "  'a.one': shared,\n" + // 4
          '  ...OTHER,\n' + // 5
          "  [`a.${'two'}`]: defineSetting({}),\n" + // 6
          '});\n',
      }),
    ).toEqual([
      [REG, 2, 'settings/defined-outside-registry'],
      [REG, 4, 'settings/unresolved-registry'],
      [REG, 5, 'settings/unresolved-registry'],
      [REG, 6, 'settings/defined-outside-registry'],
      [REG, 6, 'settings/unresolved-registry'],
    ]);
    expect(rules({ [REG]: 'export const SETTINGS = makeSettings();\n' })).toEqual([
      [REG, 1, 'settings/unresolved-registry'],
    ]);
    expect(rules({ [APP]: reader('  return 1;') })).toEqual([
      [REG, 1, 'settings/unresolved-registry'],
    ]);
  });

  it('the settings tables reached outside packages/db', () => {
    expect(
      rules({
        [REG]: registry('a.one'),
        [APP]: reader(
          "  await readSetting(ctx, 'a.one');\n" +
            "  await ctx.execute('select value from platform_settings');\n" + // 4
            '  return schema.businessSettings;', // 5
        ),
      }),
    ).toEqual([
      [APP, 4, 'settings/tables-outside-settings'],
      [APP, 5, 'settings/tables-outside-settings'],
    ]);
  });

  it('reports with file, line, rule and message', () => {
    const [f] = check({ [REG]: registry('a.one') });
    expect(f && formatFinding(f)).toBe(
      `${REG}:3 settings/unread: a.one is defined but no code reads it`,
    );
  });
});
