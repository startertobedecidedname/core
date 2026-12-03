import { describe, expect, it } from 'vitest';

import {
  Temporal,
  addLocalDays,
  dayRange,
  localDate,
  parseTimeZone,
  startOfDay,
  toInstant,
  wallClockKind,
} from '../src/index.js';

const NEW_YORK = parseTimeZone('America/New_York');
const LONDON = parseTimeZone('Europe/London');
const LORD_HOWE = parseTimeZone('Australia/Lord_Howe');
const KATHMANDU = parseTimeZone('Asia/Kathmandu');
const CHATHAM = parseTimeZone('Pacific/Chatham');
const NAIROBI = parseTimeZone('Africa/Nairobi');
const SANTIAGO = parseTimeZone('America/Santiago');

const wall = (iso: string) => Temporal.PlainDateTime.from(iso);
const date = (iso: string) => Temporal.PlainDate.from(iso);
const instant = (iso: string) => Temporal.Instant.from(iso);

function hours(range: { start: Temporal.Instant; end: Temporal.Instant }): number {
  return range.start.until(range.end, { largestUnit: 'hours' }).total('hours');
}

describe('wall-clock to instant', () => {
  it('a wall time in a spring-forward gap moves forward (compatible)', () => {
    expect(wallClockKind(wall('2026-03-08T02:30'), NEW_YORK)).toBe('gap');
    expect(toInstant(wall('2026-03-08T02:30'), NEW_YORK).toString()).toBe('2026-03-08T07:30:00Z');
  });

  it('a wall time in a fall-back overlap takes the earlier instant', () => {
    expect(wallClockKind(wall('2026-11-01T01:30'), NEW_YORK)).toBe('overlap');
    expect(toInstant(wall('2026-11-01T01:30'), NEW_YORK).toString()).toBe('2026-11-01T05:30:00Z');
  });

  it('an ordinary wall time is unique', () => {
    expect(wallClockKind(wall('2026-11-01T03:00'), NEW_YORK)).toBe('unique');
    expect(toInstant(wall('2026-11-01T03:00'), NEW_YORK).toString()).toBe('2026-11-01T08:00:00Z');
  });

  it('London: 01:30 on 29 Mar 2026 does not exist, 01:30 on 25 Oct 2026 happens twice', () => {
    expect(wallClockKind(wall('2026-03-29T01:30'), LONDON)).toBe('gap');
    expect(wallClockKind(wall('2026-10-25T01:30'), LONDON)).toBe('overlap');
    expect(toInstant(wall('2026-10-25T01:30'), LONDON).toString()).toBe('2026-10-25T00:30:00Z');
  });

  it('Lord Howe: a 30-minute gap and a 30-minute overlap', () => {
    expect(wallClockKind(wall('2026-10-04T01:59'), LORD_HOWE)).toBe('unique');
    expect(wallClockKind(wall('2026-10-04T02:00'), LORD_HOWE)).toBe('gap');
    expect(wallClockKind(wall('2026-10-04T02:29'), LORD_HOWE)).toBe('gap');
    expect(wallClockKind(wall('2026-10-04T02:30'), LORD_HOWE)).toBe('unique');
    expect(wallClockKind(wall('2026-04-05T01:29'), LORD_HOWE)).toBe('unique');
    expect(wallClockKind(wall('2026-04-05T01:30'), LORD_HOWE)).toBe('overlap');
    expect(wallClockKind(wall('2026-04-05T01:59'), LORD_HOWE)).toBe('overlap');
    expect(wallClockKind(wall('2026-04-05T02:00'), LORD_HOWE)).toBe('unique');
  });

  it('Kathmandu is +05:45 all year', () => {
    expect(toInstant(wall('2026-01-15T09:00'), KATHMANDU).toString()).toBe('2026-01-15T03:15:00Z');
    expect(toInstant(wall('2026-07-15T09:00'), KATHMANDU).toString()).toBe('2026-07-15T03:15:00Z');
  });

  it('Chatham is +13:45 in its summer and +12:45 in its winter', () => {
    expect(toInstant(wall('2026-01-15T09:00'), CHATHAM).toString()).toBe('2026-01-14T19:15:00Z');
    expect(toInstant(wall('2026-07-15T09:00'), CHATHAM).toString()).toBe('2026-07-14T20:15:00Z');
    expect(wallClockKind(wall('2026-09-27T03:00'), CHATHAM)).toBe('gap');
    expect(wallClockKind(wall('2026-04-05T03:00'), CHATHAM)).toBe('overlap');
  });

  it('Nairobi has no DST: every wall time is unique', () => {
    expect(wallClockKind(wall('2026-03-29T01:30'), NAIROBI)).toBe('unique');
    expect(toInstant(wall('2026-07-15T09:00'), NAIROBI).toString()).toBe('2026-07-15T06:00:00Z');
  });
});

describe('business-local day boundaries', () => {
  it.each([
    [NEW_YORK, '2026-03-08', 23],
    [NEW_YORK, '2026-11-01', 25],
    [LONDON, '2026-03-29', 23],
    [LONDON, '2026-10-25', 25],
    [LORD_HOWE, '2026-10-04', 23.5],
    [LORD_HOWE, '2026-04-05', 24.5],
    [CHATHAM, '2026-09-27', 23],
    [CHATHAM, '2026-04-05', 25],
    [KATHMANDU, '2026-03-29', 24],
    [NAIROBI, '2026-03-29', 24],
  ])('%s %s lasts %d hours', (zone, day, expected) => {
    expect(hours(dayRange(date(day), zone))).toBe(expected);
  });

  it('the day range is half-open and back to back', () => {
    const today = dayRange(date('2026-10-25'), LONDON);
    const tomorrow = dayRange(date('2026-10-26'), LONDON);
    expect(today.start.toString()).toBe('2026-10-24T23:00:00Z');
    expect(today.end.equals(tomorrow.start)).toBe(true);
    expect(startOfDay(date('2026-10-26'), LONDON).equals(today.end)).toBe(true);
  });

  it('a day that starts at 01:00 because midnight is skipped (Santiago)', () => {
    const start = startOfDay(date('2026-09-06'), SANTIAGO);
    expect(start.toZonedDateTimeISO(SANTIAGO).toPlainTime().toString()).toBe('01:00:00');
    expect(hours(dayRange(date('2026-09-06'), SANTIAGO))).toBe(23);
  });

  it('localDate is the business-local calendar date', () => {
    expect(localDate(instant('2026-03-29T23:30:00Z'), LONDON).toString()).toBe('2026-03-30');
    expect(localDate(instant('2026-01-29T23:30:00Z'), LONDON).toString()).toBe('2026-01-29');
    expect(localDate(instant('2026-01-01T18:14:59Z'), KATHMANDU).toString()).toBe('2026-01-01');
    expect(localDate(instant('2026-01-01T18:15:00Z'), KATHMANDU).toString()).toBe('2026-01-02');
    expect(localDate(instant('2026-01-01T10:14:59Z'), CHATHAM).toString()).toBe('2026-01-01');
    expect(localDate(instant('2026-01-01T10:15:00Z'), CHATHAM).toString()).toBe('2026-01-02');
    expect(localDate(instant('2026-07-01T11:15:00Z'), CHATHAM).toString()).toBe('2026-07-02');
  });
});

describe('DST-safe arithmetic', () => {
  it('adding a local day keeps the wall-clock time across spring forward', () => {
    const noon = toInstant(wall('2026-03-28T12:00'), LONDON);
    const next = addLocalDays(noon, 1, LONDON);
    expect(next.toString()).toBe('2026-03-29T11:00:00Z');
    expect(next.toZonedDateTimeISO(LONDON).toPlainTime().toString()).toBe('12:00:00');
    // 24 exact hours is a different instant: 13:00 local.
    expect(noon.add({ hours: 24 }).toZonedDateTimeISO(LONDON).toPlainTime().toString()).toBe(
      '13:00:00',
    );
  });

  it('adding local days keeps the wall-clock time across fall back, and back again', () => {
    const start = toInstant(wall('2026-10-31T09:00'), NEW_YORK);
    const later = addLocalDays(start, 2, NEW_YORK);
    expect(later.toZonedDateTimeISO(NEW_YORK).toPlainDateTime().toString()).toBe(
      '2026-11-02T09:00:00',
    );
    expect(start.until(later, { largestUnit: 'hours' }).total('hours')).toBe(49);
    expect(addLocalDays(later, -2, NEW_YORK).equals(start)).toBe(true);
  });

  it('adding a local day onto a time that lands in a gap moves forward', () => {
    const before = toInstant(wall('2026-03-07T02:30'), NEW_YORK);
    expect(addLocalDays(before, 1, NEW_YORK).toString()).toBe('2026-03-08T07:30:00Z');
  });

  it('refuses a non-integer day count', () => {
    expect(() => addLocalDays(instant('2026-01-01T00:00:00Z'), 1.5, NEW_YORK)).toThrow(RangeError);
  });
});
