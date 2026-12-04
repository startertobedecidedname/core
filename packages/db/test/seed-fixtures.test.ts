// The seed fixtures (P0-21): the six fictional businesses of the ROADMAP seed table, each edge case
// present and computed from the data (not from its label), and the loader's refusals.
import { currencyExponent, money } from '@platform/money';
import { countryDefaults, isCountryCode } from '@platform/intl-data';
import { isOpenAt, parseOpeningHours, parseTimeZone, Temporal } from '@platform/time';
import { describe, expect, it } from 'vitest';
import { loadSeedBusinesses, SEED_BUSINESSES, SeedDataError } from '../src/seed/fixtures.js';

const byKey = (key: string) => {
  const b = SEED_BUSINESSES.find((x) => x.key === key);
  if (b === undefined) throw new Error(`no seed business "${key}"`);
  return b;
};

/** The zone's UTC offsets at every transition in 2026, plus its offset on 1 January. */
function offsetsIn2026(zone: string): Set<string> {
  const offsets = new Set<string>();
  let at = Temporal.ZonedDateTime.from({ year: 2026, month: 1, day: 1, timeZone: zone });
  const end = Temporal.ZonedDateTime.from({ year: 2027, month: 1, day: 1, timeZone: zone });
  offsets.add(at.offset);
  for (;;) {
    const next = at.getTimeZoneTransition('next');
    if (next === null || Temporal.ZonedDateTime.compare(next, end) >= 0) break;
    offsets.add(next.offset);
    at = next;
  }
  return offsets;
}

describe('the seed businesses', () => {
  it('are the six businesses of the ROADMAP seed table', () => {
    expect(SEED_BUSINESSES.map((b) => [b.key, b.name, b.kind, b.currency])).toEqual([
      ['lumen-cafe', 'Lumen Café', 'ordering', 'EUR'],
      ['kumo-noodle-bar', 'Kumo Noodle Bar', 'ordering', 'JPY'],
      ['bloom-studio', 'Bloom Studio', 'booking', 'KES'],
      ['harbor-tools', 'Harbor Tools', 'selling', 'USD'],
      ['al-noor-auto', 'Al-Noor Auto', 'booking', 'KWD'],
      ['ridge-tutors', 'Ridge Tutors', 'booking', 'NPR'],
    ]);
  });

  it('have unique ids, and staff with unique user ids', () => {
    const ids = SEED_BUSINESSES.map((b) => b.id);
    const users = SEED_BUSINESSES.flatMap((b) => b.staff.map((s) => s.userId));
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(users).size).toBe(users.length);
    expect(ids.filter((id) => users.includes(id))).toEqual([]);
  });

  it.each(SEED_BUSINESSES.map((b) => [b.key, b] as const))(
    '%s: country, currency and locale agree with the country defaults',
    (_key, b) => {
      expect(isCountryCode(b.country)).toBe(true);
      expect(countryDefaults(b.country).currency).toBe(b.currency);
      expect(Intl.getCanonicalLocales(b.locale)[0]).toBe(b.locale);
      expect(new Intl.Locale(b.locale).region).toBe(b.country);
    },
  );

  it.each(SEED_BUSINESSES.map((b) => [b.key, b] as const))(
    '%s: a geographic zone, hours valid in it, prices valid in the currency, an owner',
    (_key, b) => {
      expect(parseTimeZone(b.timezone)).toBe(b.timezone);
      expect(() => parseOpeningHours(b.hours, parseTimeZone(b.timezone))).not.toThrow();
      expect(b.catalogue.length).toBeGreaterThan(0);
      for (const item of b.catalogue) {
        expect(money(item.priceMinor, b.currency).amountMinor).toBeGreaterThan(0);
      }
      expect(b.staff.filter((s) => s.role === 'owner')).toHaveLength(1);
    },
  );

  // The edge-case column of the ROADMAP seed table, each computed from the data.
  it('Lumen Café (Lisbon): a DST zone', () => {
    const b = byKey('lumen-cafe');
    expect(b.timezone).toBe('Europe/Lisbon');
    expect(offsetsIn2026(b.timezone)).toEqual(new Set(['+00:00', '+01:00']));
  });

  it('Kumo Noodle Bar (Osaka): a zero-decimal currency', () => {
    const b = byKey('kumo-noodle-bar');
    expect(b.timezone).toBe('Asia/Tokyo');
    expect(currencyExponent(b.currency)).toBe(0);
  });

  it('Bloom Studio (Nairobi): a zone with no DST', () => {
    const b = byKey('bloom-studio');
    expect(b.timezone).toBe('Africa/Nairobi');
    expect(offsetsIn2026(b.timezone)).toEqual(new Set(['+03:00']));
  });

  it('Harbor Tools (Austin): US DST', () => {
    const b = byKey('harbor-tools');
    expect([b.country, b.timezone]).toEqual(['US', 'America/Chicago']);
    expect(offsetsIn2026(b.timezone)).toEqual(new Set(['-06:00', '-05:00']));
  });

  it('Al-Noor Auto (Kuwait City): a three-decimal currency', () => {
    const b = byKey('al-noor-auto');
    expect(b.timezone).toBe('Asia/Kuwait');
    expect(currencyExponent(b.currency)).toBe(3);
  });

  it('Ridge Tutors (Kathmandu): a +05:45 offset', () => {
    const b = byKey('ridge-tutors');
    expect(b.timezone).toBe('Asia/Kathmandu');
    expect(offsetsIn2026(b.timezone)).toEqual(new Set(['+05:45']));
  });

  it('Kumo Noodle Bar has an interval past midnight: open at 00:30 on Saturday, shut at 01:00', () => {
    const b = byKey('kumo-noodle-bar');
    const hours = parseOpeningHours(b.hours, parseTimeZone(b.timezone));
    const at = (local: string) =>
      Temporal.ZonedDateTime.from(`${local}[${b.timezone}]`).toInstant();
    // Saturday 2026-03-07: inside, then just after, Friday's interval that runs to 01:00.
    expect(isOpenAt(hours, at('2026-03-07T00:30'))).toBe(true);
    expect(isOpenAt(hours, at('2026-03-07T01:00'))).toBe(false);
  });

  it('hold no contact details: only the fields the loader knows', () => {
    const keys = new Set(SEED_BUSINESSES.flatMap((b) => Object.keys(b)));
    expect([...keys].sort()).toEqual(
      [
        'catalogue',
        'country',
        'currency',
        'hours',
        'id',
        'key',
        'kind',
        'locale',
        'name',
        'staff',
        'timezone',
      ].sort(),
    );
  });
});

describe('loadSeedBusinesses()', () => {
  const valid = () => structuredClone(SEED_BUSINESSES) as unknown as Record<string, unknown>[];
  const nth = <T>(items: T[], i = 0): T => {
    const item = items[i];
    if (item === undefined) throw new Error(`no item ${String(i)}`);
    return item;
  };
  const first = (data: Record<string, unknown>[]) => nth(data);
  const refuses = (data: unknown, path: string) => {
    expect(() => loadSeedBusinesses(data)).toThrow(SeedDataError);
    expect(() => loadSeedBusinesses(data)).toThrow(path);
  };

  it('accepts the committed data unchanged', () => {
    expect(loadSeedBusinesses(valid())).toEqual(SEED_BUSINESSES);
  });

  it.each(['+05:45', 'UTC', 'Etc/GMT-5', 'US/Eastern', 'EST', 'Mars/Olympus'])(
    'refuses the zone %s: geographic IANA zones only',
    (zone) => {
      const data = valid();
      first(data).timezone = zone;
      refuses(data, '[0].timezone');
    },
  );

  it('refuses a currency that is not the country default', () => {
    const data = valid();
    first(data).currency = 'USD';
    refuses(data, '[0].currency');
  });

  it('refuses a price with a fraction, and a price of zero', () => {
    const fraction = valid();
    nth(first(fraction).catalogue as { priceMinor: number }[]).priceMinor = 1.5;
    refuses(fraction, '[0].catalogue[0].priceMinor');
    const zeroPrice = valid();
    nth(first(zeroPrice).catalogue as { priceMinor: number }[]).priceMinor = 0;
    refuses(zeroPrice, '[0].catalogue[0].priceMinor');
  });

  it('refuses hours that overlap', () => {
    const data = valid();
    first(data).hours = {
      weekly: [
        { day: 1, opens: '08:00', closes: '12:00' },
        { day: 1, opens: '11:00', closes: '14:00' },
      ],
    };
    refuses(data, '[0].hours');
  });

  it('refuses an unknown field, so contact details cannot slip in unreviewed', () => {
    const data = valid();
    first(data).email = 'owner@example.com';
    refuses(data, '[0].email');
    const staff = valid();
    nth(first(staff).staff as Record<string, unknown>[]).phone = '+15550100';
    refuses(staff, '[0].staff[0].phone');
  });

  it('refuses an unknown field inside the hours, at every level', () => {
    const top = valid();
    first(top).hours = { ...(first(top).hours as object), contact: 'x' };
    refuses(top, '[0].hours.contact');
    const weekly = valid();
    const rules = first(weekly).hours as { weekly: Record<string, unknown>[] };
    nth(rules.weekly).manager = 'x';
    refuses(weekly, '[0].hours.weekly[0].manager');
    const exception = valid();
    const ex = first(exception).hours as { exceptions: Record<string, unknown>[] };
    nth(ex.exceptions).note = 'x';
    refuses(exception, '[0].hours.exceptions[0].note');
  });

  it('returns only the fields it checked', () => {
    const data = valid();
    const loaded = loadSeedBusinesses(data);
    expect(loaded).toEqual(SEED_BUSINESSES);
    expect(nth(loaded).hours).not.toBe(first(data).hours);
  });

  it('requires a duration on booking items and refuses one elsewhere', () => {
    const booking = valid();
    const bloom = nth(booking, 2);
    expect(bloom.kind).toBe('booking');
    delete (bloom.catalogue as Record<string, unknown>[])[0]?.durationMinutes;
    refuses(booking, '[2].catalogue[0].durationMinutes');
    const ordering = valid();
    nth(first(ordering).catalogue as Record<string, unknown>[]).durationMinutes = 30;
    refuses(ordering, '[0].catalogue[0].durationMinutes');
  });

  it('refuses a locale for another region than the country', () => {
    const data = valid();
    first(data).locale = 'pt-BR';
    refuses(data, '[0].locale');
  });

  it('names the cause when the hours are invalid', () => {
    const data = valid();
    first(data).hours = { weekly: [{ day: 9, opens: '08:00', closes: '12:00' }] };
    expect(() => loadSeedBusinesses(data)).toThrow(
      /\[0\]\.hours: are not valid opening hours \(.+\)/,
    );
  });

  it('refuses a business with no owner, or two', () => {
    const none = valid();
    first(none).staff = [];
    refuses(none, '[0].staff');
    const two = valid();
    const staff = first(two).staff as { role: string }[];
    for (const s of staff) s.role = 'owner';
    refuses(two, '[0].staff');
  });

  it('refuses a duplicate id or key', () => {
    const data = valid();
    nth(data, 1).id = first(data).id;
    refuses(data, '[1].id');
    const keys = valid();
    nth(keys, 1).key = first(keys).key;
    refuses(keys, '[1].key');
  });

  it('refuses an id that is not a UUID, a bad role and a bad kind', () => {
    const id = valid();
    first(id).id = 'lumen';
    refuses(id, '[0].id');
    const role = valid();
    nth(first(role).staff as { role: string }[]).role = 'admin';
    refuses(role, '[0].staff[0].role');
    const kind = valid();
    first(kind).kind = 'delivery';
    refuses(kind, '[0].kind');
  });
});
