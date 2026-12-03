import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';
import {
  CATALOGUES,
  DEFAULT_LOCALE,
  LOCALES,
  PSEUDO_LOCALE,
  getMessages,
  getTranslator,
  mergeMessages,
  pseudoLocaliseMessages,
  type MessageTree,
} from '../src/index.js';

const messagesDir = path.resolve(import.meta.dirname, '../messages');

function leaves(tree: MessageTree, prefix = ''): [string, unknown][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]],
  );
}

describe('catalogues', () => {
  it('registers exactly the JSON files on disk, one per locale and namespace', () => {
    const onDisk: Record<string, Record<string, unknown>> = {};
    for (const locale of readdirSync(messagesDir)) {
      for (const file of readdirSync(path.join(messagesDir, locale))) {
        expect(file, `${locale}/${file}`).toMatch(/^[a-z][A-Za-z0-9]*\.json$/);
        (onDisk[locale] ??= {})[file.replace(/\.json$/, '')] = JSON.parse(
          readFileSync(path.join(messagesDir, locale, file), 'utf8'),
        ) as unknown;
      }
    }
    expect(CATALOGUES).toEqual(onDisk);
  });

  it('has the source locale and no stored pseudo-locale (it is generated)', () => {
    expect(Object.keys(CATALOGUES)).toContain(DEFAULT_LOCALE);
    expect(Object.keys(CATALOGUES)).not.toContain(PSEUDO_LOCALE);
  });

  it('holds only string messages that parse as ICU with an other clause', () => {
    for (const [locale, namespaces] of Object.entries(CATALOGUES)) {
      for (const [key, value] of leaves(namespaces)) {
        expect(typeof value, `${locale}:${key}`).toBe('string');
        expect(
          () => parse(value as string, { requiresOtherClause: true }),
          `${locale}:${key}`,
        ).not.toThrow();
      }
    }
  });

  it('serves every supported locale; en-XA is generated from en', () => {
    for (const locale of LOCALES) expect(getMessages(locale)).toBeTypeOf('object');
    expect(getMessages(PSEUDO_LOCALE)).toEqual(pseudoLocaliseMessages(getMessages('en')));
  });

  it('gives a translator for each locale and namespace', () => {
    for (const locale of LOCALES) {
      const t = getTranslator(locale, 'common');
      expect(t).toBeTypeOf('function');
    }
  });

  it('falls back to en, key by key, for a message a locale has not translated', () => {
    const merged = mergeMessages(
      { common: { open: 'Open', closed: 'Closed', nested: { a: 'A', b: 'B' } } },
      { common: { open: 'Ouvert', nested: { b: 'Bé' } } },
    );
    expect(merged).toEqual({
      common: { open: 'Ouvert', closed: 'Closed', nested: { a: 'A', b: 'Bé' } },
    });
  });

  it('throws on a missing key instead of rendering the key name', () => {
    const t = getTranslator('en', 'common') as unknown as (key: string) => string;
    expect(() => t('doesNotExist')).toThrow();
  });
});
