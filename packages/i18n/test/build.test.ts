import { createTranslator } from 'use-intl/core';
import { describe, expect, it } from 'vitest';

// The tests run against use-intl's production build, the one that ships (vitest.config.ts).
// Only that build skips compiling a message called without values; this pins that the
// production build is the one loaded, so the values tests cannot silently pass on the
// development build.
describe('use-intl build under test', () => {
  it('is the production build: a raw message without values is returned uncompiled', () => {
    const t = createTranslator({ locale: 'en', messages: { g: 'Hello {name}' } });
    expect(t('g' as never)).toBe('Hello {name}');
  });
});
