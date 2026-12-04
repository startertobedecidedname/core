import { readFileSync } from 'node:fs';
import path from 'node:path';

import examples from 'libphonenumber-js/examples.mobile.json';
import { describe, expect, it } from 'vitest';

import { COUNTRY_CODES } from '../src/index.js';
import * as client from '../src/phone-client.js';
import * as server from '../src/phone.js';

// The client API (small metadata) is for feedback while typing; the server (full metadata)
// decides. The client must never refuse a number the server accepts, and must store the same
// E.164 for it, or a customer could be blocked in the browser with a valid number.

const exampleCountries = COUNTRY_CODES.filter((c) => c in examples);

// Every module specifier that src/<entry> loads at run time, following relative imports. Type-only
// imports and exports are skipped: they are erased and never reach a bundle.
function runtimeImports(entry: string): string[] {
  const src = path.resolve(import.meta.dirname, '../src');
  const seen = new Set<string>();
  const found: string[] = [];
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(path.join(src, file), 'utf8');
    const statement = /^\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
    for (const [, typeOnly, specifier = ''] of text.matchAll(statement)) {
      if (typeOnly !== undefined) continue;
      found.push(specifier);
      if (specifier.startsWith('./')) visit(specifier.slice(2).replace(/\.js$/, '.ts'));
    }
  };
  visit(entry);
  return found;
}

describe('phone-client: the small-metadata API for browser and app bundles', () => {
  it('accepts the example of each country that the server accepts, with the same E.164 and country', () => {
    // One example number per country, for every country (a loop, not sampling).
    let checked = 0;
    for (const country of exampleCountries) {
      const national = (examples as Record<string, string>)[country] ?? '';
      const fromServer = server.parsePhone(national, country);
      if (!fromServer.ok) continue;
      checked += 1;
      expect(client.parsePhone(national, country), country).toEqual(fromServer);
      expect(client.parsePhone(fromServer.e164), country).toEqual(
        server.parsePhone(fromServer.e164),
      );
    }
    expect(checked).toBeGreaterThanOrEqual(240);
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
    // No module the root entry loads at run time imports phone code, even for a side effect.
    expect(runtimeImports('index.ts').filter((m) => /phone|libphonenumber/.test(m))).toEqual([]);
  });

  it('formats the same as the server', () => {
    const e164 = server.parsePhone('020 7946 0018', 'GB');
    if (!e164.ok) throw new Error('fixture');
    for (const style of ['international', 'national', 'e164', 'uri'] as const) {
      expect(client.formatPhone(e164.e164, style)).toBe(server.formatPhone(e164.e164, style));
    }
  });
});
