import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import {
  checkI18nKeys,
  loadI18nAllowlist,
  loadRepoCatalogues,
  type CatalogueFile,
  type I18nAllowEntry,
} from '../src/i18n-keys.js';
import { listSourceFiles, readSourceFiles, repoRoot } from '../src/source-files.js';

const CAT = 'packages/i18n/messages';

function catalogue(locale: string, namespace: string, messages: unknown): CatalogueFile {
  return {
    path: `${CAT}/${locale}/${namespace}.json`,
    locale,
    namespace,
    text: JSON.stringify(messages, null, 2),
  };
}

function check(
  sources: Record<string, string>,
  catalogues: CatalogueFile[],
  allowlist: I18nAllowEntry[] = [],
) {
  return checkI18nKeys({
    sources: Object.entries(sources).map(([path, text]) => ({ path, text })),
    catalogues,
    allowlist,
  });
}

const page = (body: string) =>
  `import { getTranslator } from '@platform/i18n';\nexport function page(locale: 'en') {\n${body}\n}\n`;

describe('i18n key census on the repository', () => {
  it('every key used exists in en, every en key is used, and no locale has extra keys', () => {
    const root = repoRoot();
    const findings = checkI18nKeys({
      sources: readSourceFiles(
        root,
        listSourceFiles(root).filter((file) => !/(^|\/)test\/|\.test\.[cm]?[jt]sx?$/.test(file)),
      ),
      catalogues: loadRepoCatalogues(root),
      allowlist: loadI18nAllowlist(root),
    });
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('finds the real catalogues', () => {
    const files = loadRepoCatalogues(repoRoot()).map((c) => c.path);
    expect(files).toContain('packages/i18n/messages/en/common.json');
  });
});

describe('i18n key census: planted violations', () => {
  it('reports a key used in code but missing from en, with file and line', () => {
    const findings = check(
      {
        'apps/web/src/page.ts': page(
          "  const t = getTranslator(locale, 'common');\n  return t('missing');",
        ),
      },
      [catalogue('en', 'common', {})],
    );
    expect(findings).toEqual([
      expect.objectContaining({ file: 'apps/web/src/page.ts', line: 4, rule: 'i18n/missing-key' }),
    ]);
    expect(findings[0]?.message).toContain('common.missing');
  });

  it('reports a key in en that no code uses, at its line in the catalogue', () => {
    const findings = check({}, [catalogue('en', 'common', { used: 'x', unused: 'y' })]);
    expect(findings.map((f) => [f.file, f.line, f.rule])).toEqual([
      [`${CAT}/en/common.json`, 2, 'i18n/unused-key'],
      [`${CAT}/en/common.json`, 3, 'i18n/unused-key'],
    ]);
  });

  it('reports a key another locale has but en does not', () => {
    const findings = check(
      { 'a.ts': page("  const t = getTranslator(locale, 'common');\n  return t('open');") },
      [
        catalogue('en', 'common', { open: 'Open' }),
        catalogue('fr', 'common', { open: 'Ouvert', shut: 'Fermé' }),
      ],
    );
    expect(findings.map((f) => [f.file, f.line, f.rule])).toEqual([
      [`${CAT}/fr/common.json`, 3, 'i18n/extra-key'],
    ]);
  });

  it('accepts nested keys, rich, markup and has calls', () => {
    const findings = check(
      {
        'a.tsx': page(
          "  const t = getTranslator(locale, 'shop');\n  return [t('cart.title'), t.rich('cart.terms'), t.markup('cart.note'), t.has('cart.extra')];",
        ),
      },
      [catalogue('en', 'shop', { cart: { title: 'Cart', terms: 'T', note: 'N', extra: 'E' } })],
    );
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('resolves each call to its own translator binding, by scope', () => {
    const source = [
      "import { useTranslations } from 'use-intl';",
      // An outer translator that every inner one shadows.
      "const t = useTranslations('outer');",
      "export const top = t('top');",
      'export function A() {',
      "  const t = useTranslations('a');",
      "  return t('one');",
      '}',
      'export async function B() {',
      "  const t = await getTranslations({ locale: 'en', namespace: 'b' });",
      "  return t('two');",
      '}',
      'export function C() {',
      "  const t = createTranslator({ locale: 'en', messages: {}, namespace: 'c.sub' });",
      "  return t('three');",
      '}',
      'export function D(t: (k: string) => string) {',
      "  return t('ignored: a parameter is not a known translator');",
      '}',
    ].join('\n');
    const findings = check({ 'a.tsx': source }, [
      catalogue('en', 'a', { one: '1' }),
      catalogue('en', 'b', { two: '2' }),
      catalogue('en', 'c', { sub: { three: '3' } }),
      catalogue('en', 'outer', { top: 'T' }),
    ]);
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('reports a dynamic key unless allow-listed, and counts the allow-listed keys as used', () => {
    const source = page(
      "  const t = getTranslator(locale, 'common');\n  return t(`day.${String(1)}`);",
    );
    const cats = [catalogue('en', 'common', { day: { '1': 'Monday' } })];
    expect(check({ 'a.ts': source }, cats).map((f) => [f.file, f.line, f.rule])).toEqual([
      ['a.ts', 4, 'i18n/dynamic-key'],
      [`${CAT}/en/common.json`, 3, 'i18n/unused-key'],
    ]);
    const allow: I18nAllowEntry = {
      file: 'a.ts',
      rule: 'i18n/dynamic-key',
      match: 'return t(`day.${String(1)}`);',
      keys: ['common.day.1'],
      reason: 'weekday names by number',
    };
    expect(check({ 'a.ts': source }, cats, [allow]).map(formatFinding)).toEqual([]);
  });

  it('reports a translator whose namespace is not a literal, where it is called', () => {
    const findings = check(
      { 'a.ts': page("  const t = getTranslator(locale, pick());\n  return t('x');") },
      [],
    );
    expect(findings.map((f) => [f.file, f.line, f.rule])).toEqual([
      ['a.ts', 4, 'i18n/dynamic-namespace'],
    ]);
  });

  it('reports an allow-list entry that matches nothing (stale), and allow-listed keys missing from en', () => {
    const stale: I18nAllowEntry = {
      file: 'gone.ts',
      rule: 'i18n/dynamic-key',
      match: 't(key)',
      keys: ['common.nope'],
      reason: 'old',
    };
    const findings = check({}, [catalogue('en', 'common', {})], [stale]);
    expect(findings.map((f) => f.rule).sort()).toEqual([
      'i18n/missing-key',
      'i18n/stale-allowlist',
    ]);
    expect(findings.every((f) => f.file === 'packages/censuses/allowlists/i18n-keys.json')).toBe(
      true,
    );
  });

  it('reports a catalogue that is not a tree of strings with dot-free keys', () => {
    const findings = check({}, [
      catalogue('en', 'common', { count: 3 }),
      catalogue('en', 'other', { 'a.b': 'x' }),
      { path: `${CAT}/en/broken.json`, locale: 'en', namespace: 'broken', text: '{ "a": ' },
    ]);
    expect(findings.map((f) => [f.file, f.rule])).toEqual([
      [`${CAT}/en/broken.json`, 'i18n/invalid-catalogue'],
      [`${CAT}/en/common.json`, 'i18n/invalid-catalogue'],
      [`${CAT}/en/other.json`, 'i18n/invalid-catalogue'],
    ]);
  });

  // Review A, finding 2: a translator value the census cannot follow is a finding, never ignored.
  const T = "  const t = getTranslator(locale, 'common');";
  it.each([
    ['an alias', `${T}\n  const tt = t;\n  return tt('missing');`, 'a.ts', 4],
    ['an inline call', "  return getTranslator(locale, 'common')('missing');", 'a.ts', 3],
    [
      'destructuring',
      "  const { rich } = getTranslator(locale, 'common');\n  return rich('missing');",
      'a.ts',
      3,
    ],
    [
      'a property',
      "  const o = { t: getTranslator(locale, 'common') };\n  return o.t('missing');",
      'a.ts',
      3,
    ],
    ['an argument to a helper', `${T}\n  return helper(t);`, 'a.ts', 4],
    ['a component prop', `${T}\n  return <Row t={t} />;`, 'a.tsx', 4],
    ['element access', `${T}\n  return t['rich']('missing');`, 'a.ts', 4],
    ['t.call', `${T}\n  return t.call(null, 'missing');`, 'a.ts', 4],
    [
      'a later assignment',
      "  let u;\n  u = getTranslator(locale, 'common');\n  return u('missing');",
      'a.ts',
      4,
    ],
    [
      'a let binding',
      "  let u = getTranslator(locale, 'common');\n  return u('missing');",
      'a.ts',
      3,
    ],
    [
      'a block-scoped var',
      "  if (locale) {\n    var v = getTranslator(locale, 'common');\n  }\n  return v('missing');",
      'a.ts',
      4,
    ],
    [
      'the factory as a value',
      "  const f = getTranslator;\n  return f(locale, 'common')('missing');",
      'a.ts',
      3,
    ],
  ])('reports a translator used through %s', (_name, body, file, line) => {
    const findings = check({ [file]: page(body) }, [catalogue('en', 'common', {})]);
    expect(findings.map((f) => [f.file, f.line, f.rule])).toContainEqual([
      file,
      line,
      'i18n/unresolved-translator',
    ]);
  });

  it.each([
    [
      'a class field',
      "class A {\n  t = getTranslator('en', 'common');\n  go() {\n    return this.t('missing');\n  }\n}",
      2,
    ],
    ['an exported translator', "export const t = getTranslator('en', 'common');", 1],
    [
      'an aliased factory import',
      "import { getTranslator as gt } from '@platform/i18n';\nconst t = gt('en', 'common');\nexport const x = t('missing');",
      1,
    ],
    ['a re-export of a translator', "const t = getTranslator('en', 'common');\nexport { t };", 2],
    // Re-check review, S3 item 1: factory names reached other than by a direct call.
    [
      'element access to a factory',
      "import * as i18n from '@platform/i18n';\nconst t = i18n['getTranslator']('en', 'common');\nexport const x = t('missing');",
      2,
    ],
    [
      'a factory read as a property',
      "import * as i18n from '@platform/i18n';\nconst g = i18n.getTranslator;\nconst t = g('en', 'common');\nexport const x = t('missing');",
      2,
    ],
    [
      'a factory renamed by destructuring',
      "import * as i18n from '@platform/i18n';\nconst { getTranslator: g } = i18n;\nconst t = g('en', 'common');\nexport const x = t('missing');",
      2,
    ],
    [
      'a factory renamed by destructuring a dynamic import',
      "export async function f() {\n  const { getTranslator: g } = await import('@platform/i18n');\n  const t = g('en', 'common');\n  return t('missing');\n}",
      2,
    ],
    // Second re-check: computed keys and import-equals aliases.
    [
      'a factory renamed by a computed destructuring key',
      "import * as i18n from '@platform/i18n';\nconst { ['getTranslator']: g } = i18n;\nconst t = g('en', 'common');\nexport const x = t('missing');",
      2,
    ],
    [
      'a factory aliased by import-equals',
      "import * as i18n from '@platform/i18n';\nimport gt = i18n.getTranslator;\nconst t = gt('en', 'common');\nexport const x = t('missing');",
      2,
    ],
    [
      'a factory as an object property',
      "import { getTranslator } from '@platform/i18n';\nexport const api = {\n  make: getTranslator,\n};",
      3,
    ],
    [
      'a factory in a shorthand property',
      "import { getTranslator } from '@platform/i18n';\nexport const api = { getTranslator };",
      2,
    ],
  ])('reports %s', (_name, source, line) => {
    const findings = check({ 'a.ts': source }, [catalogue('en', 'common', {})]);
    expect(findings.map((f) => [f.file, f.line, f.rule])).toContainEqual([
      'a.ts',
      line,
      'i18n/unresolved-translator',
    ]);
  });

  // Re-check review, S3 item 1: a switch's case clauses share one scope.
  it('follows a translator declared in a case clause without braces', () => {
    const source = [
      "import { getTranslator } from '@platform/i18n';",
      'export function f(n: number) {',
      '  switch (n) {',
      '    case 1:',
      "      const t = getTranslator('en', 'common');",
      "      return t('missing');",
      '  }',
      '}',
    ].join('\n');
    const findings = check({ 'a.ts': source }, [catalogue('en', 'common', {})]);
    expect(findings.map((f) => [f.file, f.line, f.rule])).toEqual([
      ['a.ts', 6, 'i18n/missing-key'],
    ]);
  });

  it('follows an unrenamed factory from a dynamic import, and ignores type-only references', () => {
    const source = [
      'export async function f(): Promise<string> {',
      "  const { getTranslator } = await import('@platform/i18n');",
      "  const t = getTranslator('en', 'common');",
      "  return t('open');",
      '}',
      'export type T = ReturnType<typeof getTranslator>;',
    ].join('\n');
    const findings = check({ 'a.ts': source }, [catalogue('en', 'common', { open: 'Open' })]);
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('allows an unresolved translator only through an allow-list entry with a reason', () => {
    const source = page(`${T}\n  return helper(t);`);
    const entry: I18nAllowEntry = {
      file: 'a.ts',
      rule: 'i18n/unresolved-translator',
      match: 'return helper(t);',
      keys: [],
      reason: 'the helper is checked separately',
    };
    expect(check({ 'a.ts': source }, [catalogue('en', 'common', {})], [entry])).toEqual([]);
  });

  it('reads a key through a type assertion as the literal key', () => {
    const findings = check({ 'a.ts': page(`${T}\n  return t('open' as never);`) }, [
      catalogue('en', 'common', { open: 'Open' }),
    ]);
    expect(findings.map(formatFinding)).toEqual([]);
  });

  // Review A, finding 3.
  it('refuses a dynamic-call allow-list entry with no keys', () => {
    const source = page(`${T}\n  return t(key);`);
    const entry: I18nAllowEntry = {
      file: 'a.ts',
      rule: 'i18n/dynamic-key',
      match: 'return t(key);',
      keys: [],
      reason: 'hides everything',
    };
    const findings = check({ 'a.ts': source }, [catalogue('en', 'common', {})], [entry]);
    expect(findings.map((f) => f.rule)).toContain('i18n/invalid-allowlist');
  });

  // Review B, item 8.
  it('treats a catch parameter as a binding that shadows an outer translator', () => {
    const source = [
      "const t = getTranslator('en', 'common');",
      'export function f() {',
      '  try {',
      "    return t('open');",
      '  } catch (t) {',
      "    return t('not a key: the catch parameter shadows the translator');",
      '  }',
      '}',
    ].join('\n');
    const findings = check({ 'a.ts': source }, [catalogue('en', 'common', { open: 'Open' })]);
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it('skips files in the catalogue folder that are not locale folders or JSON', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pt-cat-'));
    try {
      const dir = path.join(root, CAT);
      mkdirSync(path.join(dir, 'en'), { recursive: true });
      writeFileSync(path.join(dir, '.DS_Store'), 'x');
      writeFileSync(path.join(dir, 'README'), 'x');
      writeFileSync(path.join(dir, 'en', '.DS_Store'), 'x');
      writeFileSync(path.join(dir, 'en', 'common.json'), '{}\n');
      expect(loadRepoCatalogues(root).map((c) => c.path)).toEqual([`${CAT}/en/common.json`]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses catalogue keys that would touch an object prototype', () => {
    const findings = check({}, [
      {
        path: `${CAT}/en/common.json`,
        locale: 'en',
        namespace: 'common',
        text: '{ "__proto__": "x", "constructor": "y" }',
      },
    ]);
    expect(findings.map((f) => [f.line, f.rule])).toEqual([
      [1, 'i18n/invalid-catalogue'],
      [1, 'i18n/invalid-catalogue'],
    ]);
  });
});
