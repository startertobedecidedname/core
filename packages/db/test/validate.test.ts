// Business record checks (format only; the database repeats them as CHECK constraints).
import { describe, expect, it } from 'vitest';
import {
  checkCountry,
  checkCurrency,
  checkLocale,
  checkName,
  checkTimezone,
  InvalidInputError,
} from '../src/tenancy/validate.js';

const refuses = (fn: () => unknown, field: string) => {
  expect(fn).toThrow(InvalidInputError);
  expect(fn).toThrow(`invalid ${field}`);
};

describe('business record checks', () => {
  it('trims names and refuses blank or over-long ones', () => {
    expect(checkName('  Fixture Café  ')).toBe('Fixture Café');
    refuses(() => checkName('   '), 'name');
    refuses(() => checkName('x'.repeat(201)), 'name');
  });

  it('accepts ISO 3166-1 alpha-2 country codes in upper case only', () => {
    expect(checkCountry('KE')).toBe('KE');
    for (const bad of ['ke', 'KEN', 'K', '', '1A']) refuses(() => checkCountry(bad), 'country');
  });

  it('accepts ISO 4217 currency codes in upper case only', () => {
    expect(checkCurrency('KWD')).toBe('KWD');
    for (const bad of ['kwd', 'KW', 'KWDD', '', '12A']) {
      refuses(() => checkCurrency(bad), 'currency');
    }
  });

  it('accepts IANA zones and refuses unknown zones and fixed offsets', () => {
    for (const zone of ['Asia/Kathmandu', 'Pacific/Chatham', 'America/Argentina/Buenos_Aires']) {
      expect(checkTimezone(zone)).toBe(zone);
    }
    expect(checkTimezone('europe/lisbon')).toBe('Europe/Lisbon');
    // Never replaced by the runtime's older alias.
    expect(checkTimezone('Asia/Kathmandu')).toBe('Asia/Kathmandu');
    expect(checkTimezone('Europe/Kyiv')).toBe('Europe/Kyiv');
    for (const bad of ['Mars/Olympus_Mons', '+05:45', 'UTC+1', '', 'Europe/Lisbon; drop']) {
      refuses(() => checkTimezone(bad), 'timezone');
    }
  });

  it('stores locales in canonical BCP 47 form and refuses invalid tags', () => {
    expect(checkLocale('pt-pt')).toBe('pt-PT');
    expect(checkLocale('ne')).toBe('ne');
    for (const bad of ['', 'not a locale', 'x', 'en_US']) refuses(() => checkLocale(bad), 'locale');
  });
});
