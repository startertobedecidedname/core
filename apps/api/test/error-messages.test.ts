// Every error response's message is an i18n key (`error.<code>`): each must exist in every shipped
// catalogue, or a client that translates it fails (the translator throws on a missing key).
import { readFileSync } from 'node:fs';
import { ERROR_CODES, errorMessageKey } from '@platform/contracts';
import { describe, expect, it } from 'vitest';

const catalogue = (locale: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../packages/i18n/messages/${locale}/common.json`, import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;

function lookup(tree: Record<string, unknown>, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        typeof node === 'object' && node !== null && Object.hasOwn(node, part)
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree,
    );
}

describe('error messages', () => {
  it.each(['en', 'en-XA'])('has a message for every error code in %s', (locale) => {
    const messages = catalogue(locale);
    for (const code of ERROR_CODES) {
      const message = lookup(messages, errorMessageKey(code));
      expect(typeof message === 'string' && message.length > 0, code).toBe(true);
    }
  });
});
