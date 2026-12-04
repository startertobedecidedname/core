// The API's error responses carry an i18n key as their message (`error.<code>`, packages/contracts
// ERROR_CODES); clients show it through this. A key this client does not know yet (error codes
// grow) falls back to the generic message, never to the raw key.
import type { Locale } from './locales.js';
import { getTranslator } from './translator.js';

/** The text for an API error response's `message` key, in `locale`. */
export async function apiErrorMessage(locale: Locale, key: string): Promise<string> {
  const t = await getTranslator(locale, 'common');
  switch (key) {
    case 'error.invalid_request':
      return t('error.invalid_request');
    case 'error.not_found':
      return t('error.not_found');
    case 'error.payload_too_large':
      return t('error.payload_too_large');
    case 'error.unsupported_media_type':
      return t('error.unsupported_media_type');
    case 'error.rate_limited':
      return t('error.rate_limited');
    case 'error.not_ready':
      return t('error.not_ready');
    default:
      return t('error.internal');
  }
}
