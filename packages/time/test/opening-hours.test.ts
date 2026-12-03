import { describe, expect, it } from 'vitest';

import {
  OpeningHoursError,
  Temporal,
  isOpenAt,
  parseOpeningHours,
  slotsForDate,
  toInstant,
  type OpeningHoursInput,
  type TimeZoneId,
} from '../src/index.js';

const weekdays = (opens: string, closes: string, days = [1, 2, 3, 4, 5, 6, 7]) =>
  days.map((day) => ({ day, opens, closes }));

const at = (iso: string, zone: string) =>
  toInstant(Temporal.PlainDateTime.from(iso), zone as TimeZoneId);

function errorOf(input: unknown): OpeningHoursError {
  try {
    parseOpeningHours(input);
  } catch (error) {
    if (error instanceof OpeningHoursError) return error;
    throw error;
  }
  throw new Error('expected parseOpeningHours to throw');
}

describe('parseOpeningHours: validation', () => {
  const valid: OpeningHoursInput = {
    timeZone: 'Africa/Nairobi',
    weekly: weekdays('09:00', '17:00', [1, 2, 3, 4, 5]),
  };

  it('accepts a valid model and normalises the zone', () => {
    const hours = parseOpeningHours({ ...valid, timeZone: 'africa/nairobi' });
    expect(hours.timeZone).toBe('Africa/Nairobi');
  });

  it.each([
    ['an unknown zone', { ...valid, timeZone: 'Mars/Olympus' }, 'invalid_time_zone', 'timeZone'],
    ['an offset zone', { ...valid, timeZone: '+03:00' }, 'invalid_time_zone', 'timeZone'],
    ['a non-object', 'open 9-5', 'invalid_shape', ''],
    ['missing weekly', { timeZone: 'Africa/Nairobi' }, 'invalid_shape', 'weekly'],
    [
      'a weekday of 0',
      { ...valid, weekly: [{ day: 0, opens: '09:00', closes: '17:00' }] },
      'invalid_weekday',
      'weekly[0].day',
    ],
    [
      'a weekday of 8',
      { ...valid, weekly: [{ day: 8, opens: '09:00', closes: '17:00' }] },
      'invalid_weekday',
      'weekly[0].day',
    ],
    [
      'a malformed time',
      { ...valid, weekly: [{ day: 1, opens: '9:00', closes: '17:00' }] },
      'invalid_time',
      'weekly[0].opens',
    ],
    [
      'an opening time of 24:00',
      { ...valid, weekly: [{ day: 1, opens: '24:00', closes: '02:00' }] },
      'invalid_time',
      'weekly[0].opens',
    ],
    [
      'a closing time of 24:30',
      { ...valid, weekly: [{ day: 1, opens: '09:00', closes: '24:30' }] },
      'invalid_time',
      'weekly[0].closes',
    ],
    [
      'opens equal to closes',
      { ...valid, weekly: [{ day: 1, opens: '09:00', closes: '09:00' }] },
      'empty_interval',
      'weekly[0]',
    ],
    [
      'overlapping intervals on one day',
      {
        ...valid,
        weekly: [
          { day: 1, opens: '09:00', closes: '13:00' },
          { day: 1, opens: '12:00', closes: '17:00' },
        ],
      },
      'overlapping_intervals',
      'weekly[1]',
    ],
    [
      'an overnight interval running into the next day’s first interval',
      {
        ...valid,
        weekly: [
          { day: 5, opens: '20:00', closes: '03:00' },
          { day: 6, opens: '02:00', closes: '10:00' },
        ],
      },
      'overlapping_intervals',
      'weekly[1]',
    ],
    [
      'a Sunday overnight interval running into Monday',
      {
        ...valid,
        weekly: [
          { day: 1, opens: '01:00', closes: '10:00' },
          { day: 7, opens: '20:00', closes: '03:00' },
        ],
      },
      'overlapping_intervals',
      'weekly[1]',
    ],
    [
      'an invalid exception date',
      { ...valid, exceptions: [{ date: '2026-02-30', closed: true }] },
      'invalid_date',
      'exceptions[0].date',
    ],
    [
      'a duplicate exception date',
      {
        ...valid,
        exceptions: [
          { date: '2026-12-25', closed: true },
          { date: '2026-12-25', closed: true },
        ],
      },
      'duplicate_exception',
      'exceptions[1].date',
    ],
    [
      'an exception with no intervals and no closed flag',
      { ...valid, exceptions: [{ date: '2026-12-24', intervals: [] }] },
      'invalid_exception',
      'exceptions[0]',
    ],
    [
      'an exception with closed: false',
      { ...valid, exceptions: [{ date: '2026-12-24', closed: false }] },
      'invalid_exception',
      'exceptions[0]',
    ],
    [
      'overlapping exception intervals',
      {
        ...valid,
        exceptions: [
          {
            date: '2026-12-24',
            intervals: [
              { opens: '09:00', closes: '12:00' },
              { opens: '11:00', closes: '14:00' },
            ],
          },
        ],
      },
      'overlapping_intervals',
      'exceptions[0].intervals[1]',
    ],
  ])('refuses %s', (_name, input, code, path) => {
    const error = errorOf(input);
    expect(error.code).toBe(code);
    expect(error.path).toBe(path);
  });

  it('accepts touching intervals (closes at 13:00, next opens at 13:00)', () => {
    expect(() =>
      parseOpeningHours({
        ...valid,
        weekly: [
          { day: 1, opens: '09:00', closes: '13:00' },
          { day: 1, opens: '13:00', closes: '17:00' },
        ],
      }),
    ).not.toThrow();
  });

  it('accepts 00:00 to 24:00 on every day (always open)', () => {
    const hours = parseOpeningHours({ ...valid, weekly: weekdays('00:00', '24:00') });
    expect(isOpenAt(hours, at('2026-06-01T00:00', 'Africa/Nairobi'))).toBe(true);
    expect(isOpenAt(hours, at('2026-06-01T23:59', 'Africa/Nairobi'))).toBe(true);
  });
});

describe('isOpenAt', () => {
  const nairobi = parseOpeningHours({
    timeZone: 'Africa/Nairobi',
    weekly: [
      ...weekdays('09:00', '17:00', [1, 2, 3, 4]),
      { day: 5, opens: '09:00', closes: '12:00' },
      { day: 5, opens: '22:00', closes: '02:00' },
      { day: 7, opens: '20:00', closes: '01:00' },
    ],
    exceptions: [
      { date: '2026-06-01', closed: true },
      { date: '2026-06-02', intervals: [{ opens: '10:00', closes: '11:00' }] },
      { date: '2026-06-06', closed: true },
    ],
  });
  const open = (iso: string) => isOpenAt(nairobi, at(iso, 'Africa/Nairobi'));

  it('opening is inclusive and closing is exclusive', () => {
    expect(open('2026-06-04T08:59')).toBe(false);
    expect(open('2026-06-04T09:00')).toBe(true);
    expect(open('2026-06-04T16:59')).toBe(true);
    expect(open('2026-06-04T17:00')).toBe(false);
  });

  it('a day with no rule is closed', () => {
    expect(open('2026-06-13T12:00')).toBe(false); // a Saturday
  });

  it('an interval that crosses midnight is open into the next day', () => {
    expect(open('2026-06-12T23:00')).toBe(true); // Friday
    expect(open('2026-06-13T01:59')).toBe(true); // Saturday morning
    expect(open('2026-06-13T02:00')).toBe(false);
  });

  it('a Sunday overnight interval spills into Monday', () => {
    expect(open('2026-06-14T21:00')).toBe(true);
    expect(open('2026-06-15T00:30')).toBe(true);
    expect(open('2026-06-15T01:00')).toBe(false);
  });

  it('a closed exception replaces the weekly rule for that date', () => {
    expect(open('2026-06-01T10:00')).toBe(false); // a Monday, exceptionally closed
    expect(open('2026-06-08T10:00')).toBe(true); // the next Monday
  });

  it('a replacement exception replaces the weekly intervals for that date', () => {
    expect(open('2026-06-02T09:30')).toBe(false);
    expect(open('2026-06-02T10:30')).toBe(true);
    expect(open('2026-06-02T11:00')).toBe(false);
  });

  it('an overnight interval from the previous day still runs into an exceptionally closed date', () => {
    // Friday 5 June 22:00 to Saturday 6 June 02:00; 6 June is exceptionally closed. The spill
    // follows the day the interval starts on.
    expect(open('2026-06-06T01:00')).toBe(true);
    expect(open('2026-06-06T12:00')).toBe(false);
  });
});

describe('isOpenAt across DST', () => {
  it('New York: an overnight interval through the spring-forward gap is 5 hours long', () => {
    const hours = parseOpeningHours({
      timeZone: 'America/New_York',
      weekly: [{ day: 6, opens: '22:00', closes: '04:00' }],
    });
    // Saturday 7 March 2026 22:00 EST (03:00Z) to Sunday 8 March 04:00 EDT (08:00Z).
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T02:59:59Z'))).toBe(false);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T03:00:00Z'))).toBe(true);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T07:59:59Z'))).toBe(true);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T08:00:00Z'))).toBe(false);
  });

  it('London: an overnight interval through the fall-back overlap is open in both 01:30s', () => {
    const hours = parseOpeningHours({
      timeZone: 'Europe/London',
      weekly: [{ day: 6, opens: '22:00', closes: '03:00' }],
    });
    expect(isOpenAt(hours, Temporal.Instant.from('2026-10-25T00:30:00Z'))).toBe(true); // 01:30 BST
    expect(isOpenAt(hours, Temporal.Instant.from('2026-10-25T01:30:00Z'))).toBe(true); // 01:30 GMT
    expect(isOpenAt(hours, Temporal.Instant.from('2026-10-25T02:59:59Z'))).toBe(true);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-10-25T03:00:00Z'))).toBe(false);
  });

  it('an opening time inside the gap opens at the first instant that exists', () => {
    const hours = parseOpeningHours({
      timeZone: 'America/New_York',
      weekly: [{ day: 7, opens: '02:30', closes: '10:00' }],
    });
    // 8 March 2026: 02:00 EST jumps to 03:00 EDT (07:00Z). Open from 03:00, not from 03:30.
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T06:59:59Z'))).toBe(false);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-03-08T07:00:00Z'))).toBe(true);
  });

  it('an interval wholly inside the gap never opens', () => {
    const hours = parseOpeningHours({
      timeZone: 'America/New_York',
      weekly: [{ day: 7, opens: '02:00', closes: '02:30' }],
    });
    for (const iso of ['2026-03-08T06:59:59Z', '2026-03-08T07:00:00Z', '2026-03-08T07:29:59Z']) {
      expect(isOpenAt(hours, Temporal.Instant.from(iso))).toBe(false);
    }
    expect(slotsForDate(hours, Temporal.PlainDate.from('2026-03-08'), { stepMinutes: 15 })).toEqual(
      [],
    );
  });

  it('a closing time of 24:00 on a day whose next midnight is skipped (Santiago)', () => {
    const hours = parseOpeningHours({
      timeZone: 'America/Santiago',
      weekly: [{ day: 6, opens: '20:00', closes: '24:00' }],
    });
    // Saturday 5 Sep 2026 20:00 -04 (Sun 00:00Z); midnight is skipped to 01:00 -03 (04:00Z).
    expect(isOpenAt(hours, Temporal.Instant.from('2026-09-06T03:59:59Z'))).toBe(true);
    expect(isOpenAt(hours, Temporal.Instant.from('2026-09-06T04:00:00Z'))).toBe(false);
  });
});

describe('slotsForDate: options', () => {
  const hours = parseOpeningHours({
    timeZone: 'Africa/Nairobi',
    weekly: [{ day: 5, opens: '22:00', closes: '02:00' }],
  });
  const friday = Temporal.PlainDate.from('2026-06-12');

  it('slots for an overnight interval belong to the day it starts on', () => {
    const slots = slotsForDate(hours, friday, { stepMinutes: 30 });
    expect(
      slots.map((s) => s.toZonedDateTimeISO('Africa/Nairobi').toPlainDateTime().toString()),
    ).toEqual([
      '2026-06-12T22:00:00',
      '2026-06-12T22:30:00',
      '2026-06-12T23:00:00',
      '2026-06-12T23:30:00',
      '2026-06-13T00:00:00',
      '2026-06-13T00:30:00',
      '2026-06-13T01:00:00',
      '2026-06-13T01:30:00',
    ]);
    expect(slotsForDate(hours, friday.add({ days: 1 }), { stepMinutes: 30 })).toEqual([]);
  });

  it('a slot must fit before closing', () => {
    const slots = slotsForDate(hours, friday, { stepMinutes: 30, durationMinutes: 90 });
    expect(slots).toHaveLength(6);
    expect(slots.at(-1)?.toZonedDateTimeISO('Africa/Nairobi').toPlainTime().toString()).toBe(
      '00:30:00',
    );
  });

  it.each([
    [{ stepMinutes: 0 }],
    [{ stepMinutes: -15 }],
    [{ stepMinutes: 7.5 }],
    [{ stepMinutes: 1441 }],
    [{ stepMinutes: 15, durationMinutes: 0 }],
    [{ stepMinutes: 15, durationMinutes: 2.5 }],
  ])('refuses the options %j', (options) => {
    expect(() => slotsForDate(hours, friday, options)).toThrow(RangeError);
  });
});
