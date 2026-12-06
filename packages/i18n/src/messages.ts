import { DEFAULT_LOCALE, LOCALES, isSupportedLocale, type Locale } from './locales.js';

/** A catalogue: ICU message strings, nested by key. Keys never contain a dot. */
export interface MessageTree {
  [key: string]: string | MessageTree;
}

/**
 * One loader per locale over `messages/<locale>/<namespace>.json`. Dynamic imports, so a bundler
 * splits the catalogues per locale and a client holds only the locale it renders; the package
 * still does no I/O of its own (ARCHITECTURE §2). `en-XA` is a committed file generated from `en`
 * (`pnpm --filter @platform/i18n pseudo`); a test fails if it drifts. A test checks that these
 * loaders match the files on disk exactly.
 */
const LOADERS = {
  en: async () => ({
    common: (await import('../messages/en/common.json', { with: { type: 'json' } })).default,
    notify: (await import('../messages/en/notify.json', { with: { type: 'json' } })).default,
  }),
  'en-XA': async () => ({
    common: (await import('../messages/en-XA/common.json', { with: { type: 'json' } })).default,
    notify: (await import('../messages/en-XA/notify.json', { with: { type: 'json' } })).default,
  }),
} satisfies Record<Locale, () => Promise<Record<string, MessageTree>>>;

/** The source (`en`) messages; their shape is the type every locale is checked against. */
export type Messages = Awaited<ReturnType<(typeof LOADERS)['en']>>;
export type Namespace = keyof Messages;

function setOwn(tree: MessageTree, key: string, value: string | MessageTree) {
  // defineProperty, not assignment: a `__proto__` key stays a plain key and never reaches the
  // object's prototype.
  Object.defineProperty(tree, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Deep-merges `override` onto `base`, key by key, without mutating either. */
export function mergeMessages(base: MessageTree, override: MessageTree): MessageTree {
  const out: MessageTree = {};
  for (const [key, value] of Object.entries(base)) setOwn(out, key, value);
  for (const [key, value] of Object.entries(override)) {
    const current = Object.hasOwn(out, key) ? out[key] : undefined;
    setOwn(
      out,
      key,
      typeof value === 'object' && typeof current === 'object'
        ? mergeMessages(current, value)
        : value,
    );
  }
  return out;
}

// The cached trees are shared by every caller, so nobody may change them in place.
function deepFreeze(tree: MessageTree): MessageTree {
  for (const value of Object.values(tree)) if (typeof value === 'object') deepFreeze(value);
  return Object.freeze(tree);
}

// At most one entry per supported locale: anything else is refused before it is cached.
const cache = new Map<Locale, Promise<Messages>>();

/**
 * The messages for a supported locale. A key a locale has not translated falls back to `en`.
 * Rejects with a RangeError for any other locale. This is also the messages loader for the web
 * app's next-intl request config (P0-15).
 */
export function loadMessages(locale: Locale): Promise<Messages> {
  if (!isSupportedLocale(locale)) {
    return Promise.reject(
      new RangeError(
        `Unsupported locale "${String(locale)}"; expected one of ${LOCALES.join(', ')}`,
      ),
    );
  }
  const cached = cache.get(locale);
  if (cached) return cached;
  const loading = (async () => {
    const own: MessageTree = await LOADERS[locale]();
    const tree = locale === DEFAULT_LOCALE ? own : mergeMessages(await LOADERS.en(), own);
    // Same shape as `en`: a merge onto `en` only replaces leaves, and the key census refuses
    // locale keys that `en` lacks.
    return deepFreeze(tree) as Messages;
  })();
  cache.set(locale, loading);
  loading.catch(() => cache.delete(locale));
  return loading;
}
