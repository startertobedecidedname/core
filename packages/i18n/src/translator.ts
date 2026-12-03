import {
  createTranslator,
  type IntlError,
  type MarkupTranslationValues,
  type TranslationValues,
} from 'use-intl/core';
import type { Locale } from './locales.js';
import { loadMessages, type MessageTree, type Messages, type Namespace } from './messages.js';

/**
 * Strict error handling: a missing key or a formatting error throws, and no fallback (such as
 * the key name) is ever rendered. The key census keeps every used key in `en`, and other locales
 * fall back to `en`, so an error here is a bug to fix. next-intl's defaults log and render a
 * fallback instead, so the web app (P0-15) passes these two handlers to its next-intl config.
 */
export const STRICT_ERROR_HANDLING = {
  onError: (error: IntlError): never => {
    throw error;
  },
  getMessageFallback: (info: { error: IntlError; key: string; namespace?: string }): never => {
    throw info.error;
  },
};

export interface TranslatorOptions {
  /** Called on a missing key or a formatting error. Defaults to throwing the error. */
  onError?: (error: IntlError) => void;
}

/**
 * A translator for one namespace of the platform catalogues, for the API (notifications, emails,
 * PDFs) and any code outside React. Keys and ICU arguments are type-checked against `en`.
 * Rejects with a RangeError for an unsupported locale.
 */
export async function getTranslator<const NS extends Namespace>(
  locale: Locale,
  namespace: NS,
  options: TranslatorOptions = {},
) {
  const messages = await loadMessages(locale);
  return createTranslator<Messages, NS>({
    locale,
    messages,
    namespace,
    onError: options.onError ?? STRICT_ERROR_HANDLING.onError,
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
    onError: config.onError ?? STRICT_ERROR_HANDLING.onError,
  });
  return translator as LooseTranslator;
}
