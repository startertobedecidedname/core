import { describe, expect, it } from 'vitest';

import { InvalidTimeZoneError, isTimeZone, parseTimeZone } from '../src/index.js';

describe('parseTimeZone', () => {
  it.each([
    ['America/New_York', 'America/New_York'],
    ['Europe/London', 'Europe/London'],
    ['Asia/Kathmandu', 'Asia/Kathmandu'],
    ['Pacific/Chatham', 'Pacific/Chatham'],
    ['UTC', 'UTC'],
    // Case is normalised to the IANA spelling.
    ['america/new_york', 'America/New_York'],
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

  it.each([undefined, null, 42, {}])('refuses the non-string %j', (input) => {
    expect(() => parseTimeZone(input)).toThrow(InvalidTimeZoneError);
    expect(isTimeZone(input)).toBe(false);
  });
});
