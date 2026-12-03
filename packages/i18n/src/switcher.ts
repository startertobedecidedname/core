import { LOCALES, PSEUDO_LOCALE, type Locale } from './locales.js';
import { getTranslator } from './translator.js';

/** The text a language switcher shows, for a viewer in `locale`. */
export interface LanguageSwitcher {
  /** The switcher's label ("Language"). */
  label: string;
  /** The current language, as a sentence ("Language: English"). */
  current: string;
  /** The current language's name, in that language. */
  currentName: string;
  /** Every locale a customer can pick, each named in its own language. Never the pseudo-locale. */
  options: { locale: Locale; name: string }[];
}

// Language names come from the runtime's CLDR data (Intl), not from our catalogues.
function languageName(tag: string): string {
  return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
}

/** Labels for the storefront language switcher (P1-44). */
export async function languageSwitcher(locale: Locale): Promise<LanguageSwitcher> {
  const t = await getTranslator(locale, 'common');
  const currentName = languageName(locale);
  return {
    label: t('languageSwitcher.label'),
    current: t('languageSwitcher.current', { language: currentName }),
    currentName,
    options: LOCALES.filter((l) => l !== PSEUDO_LOCALE).map((l) => ({
      locale: l,
      name: languageName(l),
    })),
  };
}
