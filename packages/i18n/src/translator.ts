import {
  createTranslator,
  type IntlError,
  type MarkupTranslationValues,
  type TranslationValues,
} from 'use-intl/core';
import type { Locale } from './locales.js';
import { getMessages, type MessageTree, type Messages, type Namespace } from './messages.js';

/**
 * The default error handler: a missing key or a formatting error throws. The key census keeps
 * every used key in `en`, and other locales fall back to `en`, so an error here is a bug to fix,
 * not something to paper over with the key name on screen.
 */
function throwIntlError(error: IntlError): never {
  throw error;
}

export interface TranslatorOptions {
  /** Called on a missing key or a formatting error. Defaults to throwing the error. */
  onError?: (error: IntlError) => void;
}

/**
 * A translator for one namespace of the platform catalogues, for the API (notifications, emails,
 * PDFs) and any code outside React. Keys and ICU arguments are type-checked against `en`.
 */
export function getTranslator<const NS extends Namespace>(
  locale: Locale,
  namespace: NS,
  options: TranslatorOptions = {},
) {
  return createTranslator<Messages, NS>({
    locale,
    messages: getMessages(locale),
    namespace,
    onError: options.onError ?? throwIntlError,
  });
}

/** A translator whose keys and arguments are not checked at compile time (caller-supplied messages). */
export interface LooseTranslator {
  (key: string, values?: TranslationValues): string;
  markup(key: string, values?: MarkupTranslationValues): string;
  has(key: string): boolean;
}

/**
 * A translator over messages supplied by the caller rather than the platform catalogues. For
 * tests and tools; product code uses `getTranslator`. Errors throw unless `onError` is given.
 */
export function translatorFor(config: {
  locale: string;
  messages: MessageTree;
  namespace?: string;
  onError?: (error: IntlError) => void;
}): LooseTranslator {
  const translator: unknown = createTranslator({
    locale: config.locale,
    messages: config.messages,
    ...(config.namespace === undefined ? {} : { namespace: config.namespace }),
    onError: config.onError ?? throwIntlError,
  });
  return translator as LooseTranslator;
}
