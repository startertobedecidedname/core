import { describe, expect, it } from 'vitest';
import { LOCALES, PSEUDO_LOCALE, languageSwitcher } from '../src/index.js';

describe('languageSwitcher', () => {
  it('labels the switcher and names the current language in the viewer’s locale', async () => {
    const s = await languageSwitcher('en');
    expect(s.label).toBe('Language');
    expect(s.currentName).toBe('English');
    expect(s.current).toBe('Language: English');
  });

  it('offers every real locale, each named in its own language, never the pseudo-locale', async () => {
    const s = await languageSwitcher('en');
    expect(s.options.map((o) => o.locale)).toEqual(LOCALES.filter((l) => l !== PSEUDO_LOCALE));
    expect(s.options).toContainEqual({ locale: 'en', name: 'English' });
  });
});
