import fc from 'fast-check';
import examples from 'libphonenumber-js/examples.mobile.json';
import { describe, expect, it } from 'vitest';

import { COUNTRY_CODES, type CountryCode } from '../src/index.js';
import * as client from '../src/phone-client.js';
import * as server from '../src/phone.js';

// The client API (small metadata) is for feedback while typing; the server (full metadata)
// decides. The client must never refuse a number the server accepts, and must store the same
// E.164 for it, or a customer could be blocked in the browser with a valid number.

const exampleCountries = COUNTRY_CODES.filter((c) => c in examples);

describe('phone-client: the small-metadata API for browser and app bundles', () => {
  it('accepts every number the server accepts, with the same E.164 and country (property)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...exampleCountries), (country: CountryCode) => {
        const national = (examples as Record<string, string>)[country] ?? '';
        const fromServer = server.parsePhone(national, country);
        if (!fromServer.ok) return;
        expect(client.parsePhone(national, country)).toEqual(fromServer);
        expect(client.parsePhone(fromServer.e164)).toEqual(server.parsePhone(fromServer.e164));
      }),
      { numRuns: 500 },
    );
  });

  it('keeps the same refusals for input that is not a number', () => {
    for (const input of ['', '   ', 'call me', '+1 201 555 0123 ext. 4', '>> +1 201 555 0123 <<']) {
      expect(client.parsePhone(input, 'US')).toEqual(server.parsePhone(input, 'US'));
    }
  });

  it('is looser than the server: a number in an unassigned range passes only on the client', () => {
    // Outside Japan's assigned ranges: the full metadata refuses it, the small one checks length.
    expect(server.parsePhone('+81 3 0000 0000')).toEqual({ ok: false, error: 'invalid' });
    expect(client.parsePhone('+81 3 0000 0000').ok).toBe(true);
  });

  it('keeps phone code off the root entry, so a client bundle never pulls the full metadata', async () => {
    const root = await import('../src/index.js');
    expect(Object.keys(root).filter((name) => /phone|e164/i.test(name))).toEqual([]);
  });

  it('formats the same as the server', () => {
    const e164 = server.parsePhone('020 7946 0018', 'GB');
    if (!e164.ok) throw new Error('fixture');
    for (const style of ['international', 'national', 'e164', 'uri'] as const) {
      expect(client.formatPhone(e164.e164, style)).toBe(server.formatPhone(e164.e164, style));
    }
  });
});
