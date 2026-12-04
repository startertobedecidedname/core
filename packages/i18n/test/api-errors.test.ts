// The API's error messages: every error response carries the key `error.<code>` (packages/contracts
// ERROR_CODES; apps/api/test/error-messages.test.ts checks each has a catalogue entry).
import { describe, expect, it } from 'vitest';
import { LOCALES, apiErrorMessage, loadMessages } from '../src/index.js';

const KEYS = [
  'error.invalid_request',
  'error.not_found',
  'error.payload_too_large',
  'error.unsupported_media_type',
  'error.rate_limited',
  'error.not_ready',
  'error.internal',
];

describe('apiErrorMessage()', () => {
  it.each(LOCALES)('renders each API error message in %s, each its own', async (locale) => {
    const messages = (await loadMessages(locale)).common.error as Record<string, string>;
    for (const key of KEYS) {
      expect(await apiErrorMessage(locale, key), key).toBe(messages[key.slice('error.'.length)]);
    }
  });

  it('covers every error message in the catalogue', async () => {
    const messages = (await loadMessages('en')).common.error as Record<string, string>;
    expect(Object.keys(messages).map((k) => `error.${k}`)).toEqual(KEYS);
  });

  it('falls back to the generic message for a key it does not know, never the raw key', async () => {
    expect(await apiErrorMessage('en', 'error.some_future_code')).toBe(
      await apiErrorMessage('en', 'error.internal'),
    );
  });
});
