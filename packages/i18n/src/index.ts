// ICU message catalogues, locale negotiation and text direction. The pseudo-locale generator (the
// ICU printer and the pseudo walker) is a separate export, `@platform/i18n/pseudo`, so runtime
// bundles never ship it. They still ship an ICU parser: use-intl formats through
// intl-messageformat, which parses each message.
export { apiErrorMessage } from './api-errors.js';
export { isRtl, textDirection } from './direction.js';
export {
  DEFAULT_LOCALE,
  LOCALES,
  PSEUDO_LOCALE,
  isSupportedLocale,
  type Locale,
} from './locales.js';
export {
  loadMessages,
  mergeMessages,
  type MessageTree,
  type Messages,
  type Namespace,
} from './messages.js';
export { negotiateLocale, parseAcceptLanguage, type NegotiationInput } from './negotiate.js';
export { languageSwitcher, type LanguageSwitcher } from './switcher.js';
export {
  STRICT_ERROR_HANDLING,
  getTranslator,
  translatorFor,
  type LooseTranslator,
  type TranslatorOptions,
} from './translator.js';
