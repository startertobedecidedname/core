import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  AddressError,
  COUNTRY_CODES,
  formatAddress,
  parseAddress,
  type Address,
  type AddressIssue,
} from '../src/index.js';

// Fictional addresses only (GUARDRAILS §5.4).

const issuesOf = (input: unknown): AddressIssue[] => {
  try {
    parseAddress(input);
  } catch (e) {
    if (e instanceof AddressError) return [...e.issues];
    throw e;
  }
  return [];
};

describe('parseAddress(): strict country code, free-form everything else', () => {
  it('keeps every field exactly as given, in order', () => {
    const input = {
      lines: ['  Flat 3 ', 'Example House', '12 Sample Street', 'Rear entrance'],
      locality: 'lisboa',
      region: '',
      postalCode: 'not-a-real-code ',
      countryCode: 'PT',
      geo: { lat: 38.7, lng: -9.1 },
    };
    expect(parseAddress(input)).toEqual(input);
  });

  it('accepts any script and any postal code: only the country code is validated', () => {
    const jp = { lines: ['架空町1-2-3'], region: '東京都', postalCode: '???', countryCode: 'JP' };
    expect(parseAddress(jp)).toEqual(jp);
    const kw = { lines: ['قطعة ١ شارع ٢'], locality: 'مدينة', countryCode: 'KW' };
    expect(parseAddress(kw)).toEqual(kw);
    const blank = { lines: [''], countryCode: 'NP' };
    expect(parseAddress(blank)).toEqual(blank);
  });

  it('drops unknown fields and treats null optional fields as absent', () => {
    expect(
      parseAddress({
        lines: ['1 Test Road'],
        countryCode: 'KE',
        locality: null,
        extra: 'x',
        geo: null,
      }),
    ).toEqual({ lines: ['1 Test Road'], countryCode: 'KE' });
  });

  it('returns a copy: changing the input later does not change the address', () => {
    const lines = ['1 Test Road'];
    const address = parseAddress({ lines, countryCode: 'US' });
    lines.push('changed');
    expect(address.lines).toEqual(['1 Test Road']);
  });

  it.each([
    ['not an object', 'x', [{ path: '', code: 'not_an_object' }]],
    ['null', null, [{ path: '', code: 'not_an_object' }]],
    ['an array', [], [{ path: '', code: 'not_an_object' }]],
    ['no lines', { countryCode: 'PT' }, [{ path: 'lines', code: 'invalid_lines' }]],
    ['zero lines', { lines: [], countryCode: 'PT' }, [{ path: 'lines', code: 'invalid_lines' }]],
    [
      'five lines',
      { lines: ['a', 'b', 'c', 'd', 'e'], countryCode: 'PT' },
      [{ path: 'lines', code: 'invalid_lines' }],
    ],
    ['a non-string line', { lines: ['a', 7], countryCode: 'PT' }, [{ path: 'lines.1', code: 'invalid_lines' }]],
    ['lines as a string', { lines: 'a', countryCode: 'PT' }, [{ path: 'lines', code: 'invalid_lines' }]],
    ['a numeric postal code', { lines: ['a'], postalCode: 1000, countryCode: 'PT' }, [{ path: 'postalCode', code: 'invalid_field' }]],
    ['no country', { lines: ['a'] }, [{ path: 'countryCode', code: 'invalid_country' }]],
    ['a lower-case country', { lines: ['a'], countryCode: 'pt' }, [{ path: 'countryCode', code: 'invalid_country' }]],
    ['an alpha-3 country', { lines: ['a'], countryCode: 'PRT' }, [{ path: 'countryCode', code: 'invalid_country' }]],
    ['a non-ISO country', { lines: ['a'], countryCode: 'XK' }, [{ path: 'countryCode', code: 'invalid_country' }]],
    ['latitude out of range', { lines: ['a'], countryCode: 'PT', geo: { lat: 91, lng: 0 } }, [{ path: 'geo', code: 'invalid_geo' }]],
    ['a NaN longitude', { lines: ['a'], countryCode: 'PT', geo: { lat: 0, lng: Number.NaN } }, [{ path: 'geo', code: 'invalid_geo' }]],
    ['geo as a string', { lines: ['a'], countryCode: 'PT', geo: '1,2' }, [{ path: 'geo', code: 'invalid_geo' }]],
  ])('refuses %s', (_name, input, issues) => {
    expect(issuesOf(input)).toEqual(issues);
  }); // prettier-ignore

  it('reports every issue at once', () => {
    expect(issuesOf({ lines: [], region: 5, countryCode: 'ZZ' }).map((i) => i.path)).toEqual([
      'lines',
      'region',
      'countryCode',
    ]);
  });

  it('reads each field once, so the value checked is the value kept', () => {
    let reads = 0;
    const input = {
      lines: ['1 Test Road'],
      get countryCode() {
        reads += 1;
        return reads === 1 ? 'US' : 'Secret Lane 9';
      },
    };
    expect(parseAddress(input).countryCode).toBe('US');
  });

  it('checks a hole in a sparse lines array like any other non-string line', () => {
    const lines: string[] = [];
    lines[1] = '1 Test Road';
    expect(() => parseAddress({ lines, countryCode: 'US' })).toThrow(AddressError);
  });

  it('never puts address text in the error message', () => {
    expect.assertions(1);
    try {
      parseAddress({ lines: ['Secret Lane 1', 9], countryCode: 'PT' });
    } catch (e) {
      expect(String(e)).not.toContain('Secret');
    }
  });

  const line = fc.string({ unit: 'grapheme', maxLength: 40 });
  const optional = fc.option(line, { nil: undefined });
  const address = fc
    .record({
      lines: fc.array(line, { minLength: 1, maxLength: 4 }),
      locality: optional,
      region: optional,
      postalCode: optional,
      countryCode: fc.constantFrom(...COUNTRY_CODES),
    })
    .map((a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)));

  it('round-trips through JSON unchanged and never re-ordered (property)', () => {
    fc.assert(
      fc.property(address, (input) => {
        const parsed = parseAddress(input);
        expect(parsed).toEqual(input);
        expect(parseAddress(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
      }),
      { numRuns: 500 },
    );
  });

  it('formatting never changes the stored address (property)', () => {
    fc.assert(
      fc.property(address, (input) => {
        const parsed = parseAddress(input);
        const snapshot = JSON.stringify(parsed);
        formatAddress(parsed);
        expect(JSON.stringify(parsed)).toBe(snapshot);
      }),
      { numRuns: 300 },
    );
  });
});

describe('formatAddress(): per-country display order', () => {
  const at = (a: Omit<Address, 'lines'> & { lines: string[] }) => formatAddress(parseAddress(a));

  it.each([
    [
      'US: locality, region and postal code on one line',
      { lines: ['100 Example Ave', 'Suite 5'], locality: 'Austin', region: 'TX', postalCode: '73301', countryCode: 'US' },
      ['100 Example Ave', 'Suite 5', 'Austin, TX 73301'],
    ],
    [
      'GB: postal code on its own line',
      { lines: ['1 Sample Street'], locality: 'London', postalCode: 'SW1A 0AA', countryCode: 'GB' },
      ['1 Sample Street', 'London', 'SW1A 0AA'],
    ],
    [
      'PT: postal code before locality',
      { lines: ['Rua Exemplo 1'], locality: 'Lisboa', postalCode: '1000-001', countryCode: 'PT' },
      ['Rua Exemplo 1', '1000-001 Lisboa'],
    ],
    [
      'DE: postal code before locality',
      { lines: ['Beispielstraße 1'], locality: 'Berlin', postalCode: '10115', countryCode: 'DE' },
      ['Beispielstraße 1', '10115 Berlin'],
    ],
    [
      'JP in Japanese: postal mark, prefecture first, then the lines',
      { lines: ['架空区1-2-3'], region: '大阪府', postalCode: '530-0001', countryCode: 'JP' },
      ['〒530-0001', '大阪府', '架空区1-2-3'],
    ],
    [
      'JP in Latin script: the Latin format',
      { lines: ['1-2-3 Kaku-ku'], region: 'Osaka', postalCode: '530-0001', countryCode: 'JP' },
      ['1-2-3 Kaku-ku, Osaka', '530-0001'],
    ],
    [
      'KE: locality then postal code',
      { lines: ['Example Road 1'], locality: 'Nairobi', postalCode: '00100', countryCode: 'KE' },
      ['Example Road 1', 'Nairobi', '00100'],
    ],
    [
      'NP: locality and postal code',
      { lines: ['Sample Marg 1'], locality: 'Kathmandu', postalCode: '44600', countryCode: 'NP' },
      ['Sample Marg 1', 'Kathmandu 44600'],
    ],
    [
      'KW: postal code then locality',
      { lines: ['Block 1, Street 2'], locality: 'Kuwait City', postalCode: '10001', countryCode: 'KW' },
      ['Block 1, Street 2', '10001 Kuwait City'],
    ],
    [
      'a separator next to an empty field is dropped',
      { lines: ['100 Example Ave'], locality: 'Austin', postalCode: '73301', countryCode: 'US' },
      ['100 Example Ave', 'Austin 73301'],
    ],
    [
      'a country with no format uses the default (lines, then locality)',
      { lines: ['Example Street 1'], locality: 'Doha', countryCode: 'QA' },
      ['Example Street 1', 'Doha'],
    ],
    [
      'blank lines and surrounding spaces are not displayed',
      { lines: ['  ', ' 1 Test Road '], locality: ' Austin ', countryCode: 'US' },
      ['1 Test Road', 'Austin'],
    ],
  ])('%s', (_name, input, expected) => {
    expect(at(input as never)).toEqual(expected);
  }); // prettier-ignore

  it('drops the separator before a field when the field before it is empty', () => {
    // US is "%C, %S %Z": with no locality the line starts at the region, never with ", ".
    expect(
      formatAddress(parseAddress({ lines: ['1 Test Road'], region: 'TX', countryCode: 'US' })),
    ).toEqual(['1 Test Road', 'TX']);
  });

  it('adds the country name in the viewer locale when asked', () => {
    const a = parseAddress({ lines: ['1 Sample Street'], locality: 'London', countryCode: 'GB' });
    expect(formatAddress(a, { countryNameLocale: 'en' }).at(-1)).toBe('United Kingdom');
    expect(formatAddress(a, { countryNameLocale: 'de' }).at(-1)).toBe('Vereinigtes Königreich');
  });

  it('renders every country and shows every filled field, placed or not', () => {
    // Every country (a loop, not sampling), with every field filled, so a field the country's
    // format has no place for (no %C, %S or %Z) must still be shown.
    for (const countryCode of COUNTRY_CODES) {
      const out = formatAddress(
        parseAddress({
          lines: ['Line1x', 'Line2x'],
          locality: 'Localityx',
          region: 'Regionx',
          postalCode: 'Postx',
          countryCode,
        }),
      ).join('\n');
      for (const field of ['Line1x', 'Line2x', 'Localityx', 'Regionx', 'Postx']) {
        expect(out, `${countryCode} ${field}`).toContain(field);
      }
    }
  });

  it.each([
    ['a region where the format has none (GB)', 'GB', { region: 'Exampleshire' }, 'Exampleshire'],
    ['a postal code where the format has none (AE)', 'AE', { postalCode: '00000' }, '00000'],
    ['a locality where the format has none (AE)', 'AE', { locality: 'Sampletown' }, 'Sampletown'],
  ] as const)('shows %s after the rest', (_name, countryCode, extra, shown) => {
    const out = formatAddress(parseAddress({ lines: ['1 Test Road'], countryCode, ...extra }));
    expect(out.at(-1)).toBe(shown);
  });
});
