/** The source locale. Every key exists here first; other locales fall back to it key by key. */
export const DEFAULT_LOCALE = 'en';

/**
 * The pseudo-locale (accented, bracketed, lengthened text), generated from `en` at load time. Used
 * in CI screenshots to catch missing keys and overflow (ARCHITECTURE §6). Never chosen by fallback.
 */
export const PSEUDO_LOCALE = 'en-XA';

/** Locales the platform serves. A new locale is added here and under `messages/<locale>/`. */
export const LOCALES = [DEFAULT_LOCALE, PSEUDO_LOCALE] as const;

export type Locale = (typeof LOCALES)[number];

export function isSupportedLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
