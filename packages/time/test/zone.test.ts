import { describe, expect, it } from 'vitest';

import { InvalidTimeZoneError, isTimeZone, parseTimeZone } from '../src/index.js';

describe('parseTimeZone', () => {
  it.each([
    ['America/New_York', 'America/New_York'],
    ['Europe/London', 'Europe/London'],
    ['Asia/Kathmandu', 'Asia/Kathmandu'],
    ['Pacific/Chatham', 'Pacific/Chatham'],
    ['America/Argentina/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
    // Case is normalised to the IANA spelling.
    ['america/new_york', 'America/New_York'],
    // Geographic aliases are kept as given: no runtime source gives the IANA canonical name (ICU
    // reports the older CLDR names), and Temporal computes both spellings identically.
    ['Asia/Calcutta', 'Asia/Calcutta'],
    ['Asia/Kolkata', 'Asia/Kolkata'],
  ])('accepts the IANA zone %s', (input, expected) => {
    expect(parseTimeZone(input)).toBe(expected);
    expect(isTimeZone(input)).toBe(true);
  });

  it.each(['+05:00', '-03:30', '+0545', 'Z', 'Foo/Bar', '', ' Europe/London', 'GMT+5'])(
    'refuses %j: business zones are IANA names, never offsets',
    (input) => {
      expect(() => parseTimeZone(input)).toThrow(InvalidTimeZoneError);
      expect(isTimeZone(input)).toBe(false);
    },
  );

  it.each([
    'UTC',
    'Etc/UTC',
    'GMT',
    'Etc/GMT+5',
    'Etc/GMT-14',
    'EST',
    'MST',
    'HST',
    'EST5EDT',
    'US/Eastern',
    'Canada/Newfoundland',
  ])(
    'refuses %j: not a geographic zone (fixed offset, legacy or backward-compatibility name)',
    (input) => {
      expect(() => parseTimeZone(input)).toThrow(InvalidTimeZoneError);
      expect(isTimeZone(input)).toBe(false);
    },
  );

  it.each([
    '2026-01-01T00:00Z',
    '2026-01-01T00:00:00+05:45',
    '2026-01-01T00:00[Europe/London]',
    '[Europe/London]',
    'Europe/London[u-ca=iso8601]',
    'Europe//London',
    'Europe/London/',
  ])('refuses %j: only a plain zone identifier, never a date-time string', (input) => {
    expect(() => parseTimeZone(input)).toThrow(InvalidTimeZoneError);
  });

  it('the error has a code and does not echo the input', () => {
    const input = `Europe/${'x'.repeat(500)}`;
    let error: unknown;
    try {
      parseTimeZone(input);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidTimeZoneError);
    expect((error as InvalidTimeZoneError).code).toBe('invalid_time_zone');
    expect((error as InvalidTimeZoneError).message).not.toContain('xxxx');
    expect(JSON.stringify(error)).not.toContain('xxxx');
  });

  it.each([undefined, null, 42, {}])('refuses the non-string %j', (input) => {
    expect(() => parseTimeZone(input)).toThrow(InvalidTimeZoneError);
    expect(isTimeZone(input)).toBe(false);
  });
});
