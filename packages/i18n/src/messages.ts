import enCommon from '../messages/en/common.json' with { type: 'json' };
import { DEFAULT_LOCALE, PSEUDO_LOCALE, type Locale } from './locales.js';
import { pseudoLocaliseMessages } from './pseudo.js';

/** A catalogue: ICU message strings, nested by key. Keys never contain a dot. */
export interface MessageTree {
  [key: string]: string | MessageTree;
}

/**
 * The catalogues on disk: `messages/<locale>/<namespace>.json`, imported statically so the package
 * does no I/O (ARCHITECTURE §2) and bundlers include them. A test checks that this registry
 * matches the files on disk exactly. The pseudo-locale is generated, never stored.
 */
export const CATALOGUES = {
  en: { common: enCommon },
} satisfies Partial<Record<Locale, Record<string, MessageTree>>>;

/** The source (`en`) messages; their shape is the type every locale is checked against. */
export type Messages = (typeof CATALOGUES)['en'];
export type Namespace = keyof Messages;

/** Deep-merges `override` onto `base`, key by key, without mutating either. */
export function mergeMessages(base: MessageTree, override: MessageTree): MessageTree {
  const out: MessageTree = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = out[key];
    out[key] =
      typeof value === 'object' && typeof current === 'object'
        ? mergeMessages(current, value)
        : value;
  }
  return out;
}

const cache = new Map<Locale, Messages>();

/**
 * The messages for a supported locale. A key a locale has not translated falls back to `en`;
 * `en-XA` is `en` pseudo-localised. This is also the messages loader for the web app's request
 * config (next-intl, P0-15).
 */
export function getMessages(locale: Locale): Messages {
  const cached = cache.get(locale);
  if (cached) return cached;
  const source: MessageTree = CATALOGUES[DEFAULT_LOCALE];
  let messages: MessageTree;
  if (locale === PSEUDO_LOCALE) {
    messages = pseudoLocaliseMessages(source);
  } else {
    const own: MessageTree | undefined = (CATALOGUES as Partial<Record<Locale, MessageTree>>)[
      locale
    ];
    messages = own ? mergeMessages(source, own) : source;
  }
  // Same shape as `en` by construction: the pseudo-locale is derived from it, and a merge onto
  // it only replaces leaves. The key census refuses locale keys that `en` lacks.
  const typed = deepFreeze(messages) as Messages;
  cache.set(locale, typed);
  return typed;
}

// The cached trees are shared by every caller, so nobody may change them in place.
function deepFreeze(tree: MessageTree): MessageTree {
  for (const value of Object.values(tree)) if (typeof value === 'object') deepFreeze(value);
  return Object.freeze(tree);
}
