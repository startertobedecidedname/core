import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isStructurallySame, parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  LOCALES,
  PSEUDO_LOCALE,
  STRICT_ERROR_HANDLING,
  getTranslator,
  loadMessages,
  mergeMessages,
  type MessageTree,
} from '../src/index.js';
import { pseudoLocaliseMessages } from '../src/pseudo.js';

const messagesDir = path.resolve(import.meta.dirname, '../messages');

function leaves(tree: MessageTree, prefix = ''): [string, unknown][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]],
  );
}

function readDisk(): Record<string, Record<string, MessageTree>> {
  const onDisk: Record<string, Record<string, MessageTree>> = {};
  for (const locale of readdirSync(messagesDir)) {
    if (!statSync(path.join(messagesDir, locale)).isDirectory()) continue;
    for (const file of readdirSync(path.join(messagesDir, locale))) {
      expect(file, `${locale}/${file}`).toMatch(/^[a-z][A-Za-z0-9]*\.json$/);
      (onDisk[locale] ??= {})[file.replace(/\.json$/, '')] = JSON.parse(
        readFileSync(path.join(messagesDir, locale, file), 'utf8'),
      ) as MessageTree;
    }
  }
  return onDisk;
}

/**
 * The ICU arguments, plural/select options and tags of each translated message must equal the
 * source message's, or the translator throws at run time. Returns the keys that differ.
 */
function argumentMismatches(source: MessageTree, translated: MessageTree): string[] {
  const src = new Map(leaves(source));
  return leaves(translated)
    .filter(([key, value]) => {
      const original = src.get(key);
      if (typeof original !== 'string' || typeof value !== 'string') return false;
      return !isStructurallySame(parse(original), parse(value)).success;
    })
    .map(([key]) => key);
}

describe('catalogues', () => {
  it('loads exactly the JSON files on disk, one per supported locale and namespace', async () => {
    const onDisk = readDisk();
    expect(Object.keys(onDisk).sort()).toEqual([...LOCALES].sort());
    for (const locale of LOCALES) {
      // en-XA and en are complete; other locales are merged onto en, so compare the overlap.
      expect(await loadMessages(locale)).toEqual(
        mergeMessages(onDisk.en ?? {}, onDisk[locale] ?? {}),
      );
    }
  });

  it('holds only string messages that parse as ICU with an other clause', () => {
    for (const [locale, namespaces] of Object.entries(readDisk())) {
      for (const [key, value] of leaves(namespaces)) {
        expect(typeof value, `${locale}:${key}`).toBe('string');
        expect(
          () => parse(value as string, { requiresOtherClause: true }),
          `${locale}:${key}`,
        ).not.toThrow();
      }
    }
  });

  it('has at least one real key in en, so the census and en-XA do real work', () => {
    expect(leaves(readDisk().en ?? {}).length).toBeGreaterThan(0);
  });

  it('keeps the committed en-XA equal to en pseudo-localised (run `pnpm --filter @platform/i18n pseudo`)', () => {
    const disk = readDisk();
    expect(disk[PSEUDO_LOCALE]).toEqual(pseudoLocaliseMessages(disk[DEFAULT_LOCALE] ?? {}));
  });

  // Review A, item 8: every translation takes exactly the source message's arguments.
  it('gives every translated message the same ICU arguments as en', () => {
    const disk = readDisk();
    for (const [locale, namespaces] of Object.entries(disk)) {
      expect(argumentMismatches(disk.en ?? {}, namespaces), locale).toEqual([]);
    }
  });

  it('detects a translation whose arguments differ from en', () => {
    expect(
      argumentMismatches(
        { a: 'Hi {name}', b: '{n, plural, one {#} other {#}}', c: 'Same {x}' },
        { a: 'Salut {nom}', b: '{n, select, one {#} other {#}}', c: 'Pareil {x}' },
      ),
    ).toEqual(['a', 'b']);
  });

  it('serves en-XA from the real catalogue through the loader', async () => {
    const pseudo = await loadMessages(PSEUDO_LOCALE);
    const en = await loadMessages(DEFAULT_LOCALE);
    expect(pseudo).not.toEqual(en);
    for (const [key, value] of leaves(pseudo)) {
      expect(value, key).toMatch(/^\[[^A-Za-z]*(\{[a-z]+\}[^A-Za-z]*)*\]$/);
    }
  });

  it('refuses an unsupported locale instead of caching it', async () => {
    await expect(loadMessages('fr' as never)).rejects.toThrow(RangeError);
    await expect(getTranslator('xx' as never, 'common')).rejects.toThrow(RangeError);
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

  // Review A, item 8.
  it('never lets a __proto__ key reach an object prototype when merging', () => {
    const override = JSON.parse('{ "__proto__": { "polluted": "yes" }, "a": "x" }') as MessageTree;
    const merged = mergeMessages({ a: 'A' }, override);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect((merged as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('throws on a missing key instead of rendering the key name', async () => {
    const t = (await getTranslator('en', 'common')) as unknown as (key: string) => string;
    expect(() => t('doesNotExist')).toThrow();
  });

  // Review B, item 2: the same strict handling, exported for the web app's next-intl config.
  it('exports strict error handling for next-intl', () => {
    const error = new Error('MISSING_MESSAGE') as never;
    expect(() => {
      STRICT_ERROR_HANDLING.onError(error);
    }).toThrow();
    expect(() =>
      STRICT_ERROR_HANDLING.getMessageFallback({ error, key: 'k', namespace: 'n' }),
    ).toThrow();
  });
});
