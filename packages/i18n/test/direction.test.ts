import { describe, expect, it } from 'vitest';
import { isRtl, textDirection } from '../src/index.js';

describe('text direction', () => {
  it.each(['ar', 'ar-EG', 'he', 'fa', 'ur', 'dv', 'yi', 'ps', 'ckb', 'sd'])('%s is RTL', (tag) => {
    expect(isRtl(tag)).toBe(true);
    expect(textDirection(tag)).toBe('rtl');
  });

  it.each(['en', 'en-XA', 'fr', 'ja', 'zh-Hant', 'hi', 'ru', 'ne', 'sw'])('%s is LTR', (tag) => {
    expect(isRtl(tag)).toBe(false);
    expect(textDirection(tag)).toBe('ltr');
  });

  it('follows an explicit script subtag over the language default', () => {
    expect(isRtl('pa-Arab')).toBe(true);
    expect(isRtl('pa')).toBe(false);
    expect(isRtl('az-Arab')).toBe(true);
    expect(isRtl('az')).toBe(false);
  });

  // Review A, item 8: historic right-to-left scripts too.
  it.each(['arc-Armi', 'ae-Avst', 'phn-Phnx', 'sog-Sogd', 'xpr-Prti', 'xmn-Mani'])(
    '%s is RTL',
    (tag) => {
      expect(isRtl(tag)).toBe(true);
    },
  );

  it('refuses a tag that is not BCP 47', () => {
    expect(() => isRtl('not a locale')).toThrow(RangeError);
  });
});
