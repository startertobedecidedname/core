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

type Values = Record<string, unknown>;
type Translate = (key: string, values?: Values, ...rest: unknown[]) => unknown;
interface BaseTranslator extends Translate {
  rich: Translate;
  markup: Translate;
  raw: (key: string) => unknown;
  has: (key: string) => boolean;
}

/**
 * The values a message is formatted with. use-intl's production build returns a message called
 * without a values object as raw text ("Language: {language}") without calling onError, and
 * renders an undefined value as an empty string. So the values object is always passed, which
 * makes a missing argument or a malformed message reach the error handler, and an undefined or
 * null value throws a TypeError whatever the error handler does.
 */
function strictValues(key: string, values: Values | undefined): Values {
  if (values === undefined) return {};
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null) {
      throw new TypeError(`Message "${key}": the value "${name}" is ${String(value)}`);
    }
  }
  return values;
}

/** Wraps a use-intl translator so every call goes through `strictValues`. Same type, same API. */
function strict<T>(translator: T): T {
  const base = translator as unknown as BaseTranslator;
  const t: BaseTranslator = Object.assign(
    (key: string, values?: Values, ...rest: unknown[]) =>
      base(key, strictValues(key, values), ...rest),
    {
      rich: (key: string, values?: Values, ...rest: unknown[]) =>
        base.rich(key, strictValues(key, values), ...rest),
      markup: (key: string, values?: Values, ...rest: unknown[]) =>
        base.markup(key, strictValues(key, values), ...rest),
      raw: (key: string) => base.raw(key),
      has: (key: string) => base.has(key),
    },
  );
  return t as unknown as T;
}

export interface TranslatorOptions {
  /** Called on a missing key or a formatting error. Defaults to throwing the error. */
  onError?: (error: IntlError) => void;
}

/**
 * A translator for one namespace of the platform catalogues, for the API (notifications, emails,
 * PDFs) and any code outside React. Keys are type-checked against `en`. ICU arguments are not
 * (the JSON catalogues type every message as `string`): a missing, undefined or null argument
 * throws at run time instead, and an extra one is ignored. Rejects with a RangeError for an
 * unsupported locale.
 */
export async function getTranslator<const NS extends Namespace>(
  locale: Locale,
  namespace: NS,
  options: TranslatorOptions = {},
) {
  const messages = await loadMessages(locale);
  const translator = createTranslator<Messages, NS>({
    locale,
    messages,
    namespace,
    onError: options.onError ?? STRICT_ERROR_HANDLING.onError,
  });
  return strict(translator);
}

/** A translator whose keys and arguments are not checked at compile time (caller-supplied messages). */
export interface LooseTranslator {
  (key: string, values?: TranslationValues): string;
  markup: (key: string, values?: MarkupTranslationValues) => string;
  has: (key: string) => boolean;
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
  return strict(translator as LooseTranslator);
}
