import examples from 'libphonenumber-js/examples.mobile.json';
import { getCountries, getExampleNumber } from 'libphonenumber-js/max';
import { describe, expect, it } from 'vitest';

import { COUNTRY_CODES, type CountryCode, type E164 } from '../src/index.js';
import { formatPhone, isE164, parsePhone } from '../src/phone.js';

// Fixture numbers are fictional: the published drama/fiction ranges (US 555-01xx, UK 020 7946 0xxx,
// Australia 0491 570 xxx), and otherwise the metadata's own example numbers, which are generated
// for documentation. GUARDRAILS §5.4. (The UK mobile drama range 07700 900xxx is unassigned, so
// full validation rightly refuses it.)

const example = (country: CountryCode) => {
  const number = getExampleNumber(country as never, examples);
  if (number === undefined) throw new Error(`no example number for ${country}`);
  return number;
};

describe('parsePhone(): fictional ranges', () => {
  it.each([
    ['(201) 555-0123', 'US', '+12015550123', 'US'],
    ['201.555.0123', 'US', '+12015550123', 'US'],
    ['+1 201 555 0123', 'GB', '+12015550123', 'US'],
    ['020 7946 0018', 'GB', '+442079460018', 'GB'],
    ['+44 20 7946 0018', 'US', '+442079460018', 'GB'],
    ['0491 570 156', 'AU', '+61491570156', 'AU'],
    ['  +61 491 570 156  ', undefined, '+61491570156', 'AU'],
  ] as const)('%j with default %s is %s (%s)', (input, region, e164, country) => {
    expect(parsePhone(input, region)).toEqual({ ok: true, e164, country });
  });
});

// Ten or more countries, including every seed business's country (ROADMAP: PT, JP, KE, US, KW,
// NP), each with a valid number typed nationally and internationally, and invalid variants.
const COUNTRIES: CountryCode[] = [
  'PT', 'JP', 'KE', 'US', 'KW', 'NP', 'GB', 'DE', 'FR', 'IN', 'BR', 'NG', 'CN', 'MX', 'AE', 'ZA',
  'AU', 'CA', 'EG', 'ID', 'PK', 'TR', 'KR', 'AR',
]; // prettier-ignore

describe.each(COUNTRIES)('parsePhone(): %s', (country) => {
  const valid = example(country);
  const national = valid.nationalNumber;

  it('reads the national format with the business country as default region', () => {
    expect(parsePhone(valid.formatNational(), country)).toEqual({
      ok: true,
      e164: valid.number,
      country,
    });
  });

  it('reads the international format with no default region', () => {
    expect(parsePhone(valid.formatInternational())).toEqual({
      ok: true,
      e164: valid.number,
      country,
    });
  });

  it('reads the international format whatever the default region', () => {
    const other: CountryCode = country === 'NP' ? 'PT' : 'NP';
    expect(parsePhone(valid.formatInternational(), other)).toEqual({
      ok: true,
      e164: valid.number,
      country,
    });
  });

  it('refuses a number that is too short', () => {
    const result = parsePhone(national.slice(0, 3), country);
    expect(result.ok).toBe(false);
  });

  it('refuses a number that is too long', () => {
    const result = parsePhone(`${valid.number}000000`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(['too_long', 'invalid']).toContain(result.error);
  });

  it('refuses a national number without a default region', () => {
    const typed = national.startsWith('0') ? national : `0${national}`;
    expect(parsePhone(typed).ok).toBe(false);
  });
});

describe('parsePhone(): trailing punctuation', () => {
  it.each(['+1 201 555 0123.', '+1 201 555 0123)'])(
    'ignores it in %j and stores the same E.164',
    (input) => {
      expect(parsePhone(input)).toMatchObject({ ok: true, e164: '+12015550123' });
    },
  );
});

describe('parsePhone(): refusals', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['abc', 'not_a_number'],
    ['+1 800 EXAMPLE', 'not_a_number'],
    ['call +1 201 555 0123 now', 'not_a_number'],
    ['>> +1 201 555 0123 <<', 'not_a_number'],
    ['+1 201 555 0123 ext. 5', 'not_a_number'],
    ['+999 1234 5678', 'invalid_country'],
    ['+1 201 555', 'too_short'],
    ['+', 'not_a_number'],
    ['1'.repeat(80), 'not_a_number'],
  ] as const)('%j fails with %s', (input, error) => {
    expect(parsePhone(input, 'US')).toEqual({ ok: false, error });
  });

  it.each([
    ['+1 211 555 0123', 'US'], // N11 is a service code, never an area code
    ['07700 900123', 'GB'], // the UK mobile drama range is not assigned
  ] as const)(
    'refuses %j: the right length, but not a number the country assigns',
    (input, region) => {
      expect(parsePhone(input, region)).toEqual({ ok: false, error: 'invalid' });
    },
  );

  it('refuses a number with a plausible length but an unassigned prefix', () => {
    // US area codes never start with 0 or 1.
    const result = parsePhone('(011) 555-0123', 'US');
    expect(result.ok).toBe(false);
  });

  it('refuses an extension typed with a separator the library understands', () => {
    expect(parsePhone('+1 201 555 0123 #5', 'US').ok).toBe(false);
  });
});

describe('every country the metadata knows', () => {
  const known = getCountries()
    .map(String)
    .filter((c): c is CountryCode => (COUNTRY_CODES as readonly string[]).includes(c));

  it('covers at least 240 countries', () => {
    expect(known.length).toBeGreaterThanOrEqual(240);
  });

  // Every country, every run: a loop, not sampling, so a regression in one country is always red.
  it('parses each example number, nationally and internationally, to the same E.164', () => {
    for (const country of known) {
      const valid = example(country);
      const national = parsePhone(valid.formatNational(), country);
      const international = parsePhone(valid.formatInternational());
      expect(national, country).toMatchObject({ ok: true, e164: valid.number });
      expect(international, country).toMatchObject({ ok: true, e164: valid.number });
      expect(isE164(valid.number), country).toBe(true);
    }
  });

  it('refuses each example number cut to three digits or padded past any length', () => {
    for (const country of known) {
      const valid = example(country);
      expect(parsePhone(valid.nationalNumber.slice(0, 3), country).ok, country).toBe(false);
      expect(parsePhone(`${valid.number}000000`).ok, country).toBe(false);
    }
  });

  it('accepts a business country that has no phone metadata (Antarctica) for "+" numbers only', () => {
    expect(parsePhone('+442079460018', 'AQ')).toMatchObject({ ok: true, e164: '+442079460018' });
    expect(parsePhone('02079460018', 'AQ').ok).toBe(false);
  });
});

describe('isE164() and formatPhone()', () => {
  it('accepts only exact, valid E.164', () => {
    expect(isE164('+12015550123')).toBe(true);
    expect(isE164('+1 201 555 0123')).toBe(false);
    expect(isE164('12015550123')).toBe(false);
    expect(isE164('+1201555012')).toBe(false);
    // A valid number, but not in its exact E.164 form: the national 0 is kept after +44.
    expect(isE164('+4402079460018')).toBe(false);
    expect(isE164('+0123456789')).toBe(false);
    expect(isE164(12015550123)).toBe(false);
    expect(isE164(undefined)).toBe(false);
  });

  it('formats a stored number for display, storage and links', () => {
    const n = '+442079460018' as E164;
    expect(formatPhone(n)).toBe('+44 20 7946 0018');
    expect(formatPhone(n, 'national')).toBe('020 7946 0018');
    expect(formatPhone(n, 'e164')).toBe('+442079460018');
    expect(formatPhone(n, 'uri')).toBe('tel:+442079460018');
  });

  it('refuses to format a value that is not E.164', () => {
    expect(() => formatPhone('020 7946 0018' as E164)).toThrow(RangeError);
  });

  it('round-trips: parse(format(x)) === x for the example of every country', () => {
    const known = getCountries()
      .map(String)
      .filter((c): c is CountryCode => (COUNTRY_CODES as readonly string[]).includes(c));
    for (const country of known) {
      const e164 = example(country).number as E164;
      for (const style of ['international', 'e164'] as const) {
        expect(parsePhone(formatPhone(e164, style)), `${country} ${style}`).toMatchObject({
          ok: true,
          e164,
        });
      }
    }
  });
});
