// The seed businesses (P0-21): the six fictional businesses of the ROADMAP seed table, held as data
// in ../../seed/businesses.json and validated here with the shared packages, so a fixture can never
// hold a value the product would refuse (a fixed-offset zone, a price with a fraction, overlapping
// hours, a currency that is not the country's).
//
// Everything is fictional (GUARDRAILS §5.4). The loader refuses unknown fields, so contact details
// cannot be added without changing this file and its review: when users arrive (P0-10) their
// addresses are example.com, and phone numbers are reserved test numbers.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { countryDefaults, isCountryCode, type CountryCode } from '@platform/intl-data';
import { isCurrencyCode, money, type CurrencyCode } from '@platform/money';
import { parseOpeningHours, parseTimeZone, type OpeningHoursRules } from '@platform/time';
import { businessRole } from '../schema/tenancy.js';
import { checkLocale, checkName } from '../tenancy/validate.js';

export const SEED_DATA_FILE = path.resolve(import.meta.dirname, '../../seed/businesses.json');

/** What a business mostly does: the "Type" column of the seed table. */
export type SeedBusinessKind = 'ordering' | 'booking' | 'selling';
export type SeedRole = (typeof businessRole.enumValues)[number];

export interface SeedStaff {
  readonly userId: string;
  readonly role: SeedRole;
}

/** A catalogue entry: the business's own name for it (its language), a price, a duration if booked. */
export interface SeedCatalogueItem {
  readonly name: string;
  readonly priceMinor: number;
  readonly durationMinutes?: number;
}

export interface SeedBusiness {
  /** A stable handle for tests and docs. */
  readonly key: string;
  /** Fixed, so a second run finds the rows the first one wrote. */
  readonly id: string;
  readonly name: string;
  readonly kind: SeedBusinessKind;
  readonly country: CountryCode;
  readonly currency: CurrencyCode;
  /** A geographic IANA zone (ARCHITECTURE §5). */
  readonly timezone: string;
  readonly locale: string;
  readonly hours: OpeningHoursRules;
  readonly staff: readonly SeedStaff[];
  readonly catalogue: readonly SeedCatalogueItem[];
}

/** The seed data breaks a rule. The message names the field (`[2].catalogue[0].priceMinor`). */
export class SeedDataError extends Error {
  constructor(
    readonly field: string,
    reason: string,
  ) {
    super(`seed data ${field}: ${reason}`);
    this.name = 'SeedDataError';
  }
}

const KINDS: ReadonlySet<string> = new Set<SeedBusinessKind>(['ordering', 'booking', 'selling']);
const ROLES: ReadonlySet<string> = new Set(businessRole.enumValues);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const BUSINESS_FIELDS = [
  'key',
  'id',
  'name',
  'kind',
  'country',
  'currency',
  'timezone',
  'locale',
  'hours',
  'staff',
  'catalogue',
] as const;
const STAFF_FIELDS = ['userId', 'role'] as const;
const ITEM_FIELDS = ['name', 'priceMinor', 'durationMinutes'] as const;

type Raw = Record<string, unknown>;

function record(value: unknown, field: string, allowed: readonly string[]): Raw {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SeedDataError(field, 'must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new SeedDataError(`${field}.${key}`, 'is not a known field');
  }
  return value as Raw;
}

function list(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new SeedDataError(field, 'must be an array');
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new SeedDataError(field, 'must be a string');
  return value;
}

function check<T>(field: string, reason: string, fn: () => T): T {
  try {
    return fn();
  } catch {
    throw new SeedDataError(field, reason);
  }
}

function positiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new SeedDataError(field, 'must be a positive whole number');
  }
  return value;
}

function parseStaff(value: unknown, field: string): SeedStaff[] {
  const staff = list(value, field).map((raw, i) => {
    const f = `${field}[${String(i)}]`;
    const s = record(raw, f, STAFF_FIELDS);
    const userId = text(s.userId, `${f}.userId`);
    if (!UUID.test(userId)) throw new SeedDataError(`${f}.userId`, 'must be a lower-case UUID');
    const role = text(s.role, `${f}.role`);
    if (!ROLES.has(role)) throw new SeedDataError(`${f}.role`, 'is not a business role');
    return { userId, role: role as SeedRole };
  });
  if (staff.filter((s) => s.role === 'owner').length !== 1) {
    throw new SeedDataError(field, 'must have exactly one owner');
  }
  return staff;
}

function parseCatalogue(value: unknown, field: string, currency: CurrencyCode) {
  const items = list(value, field).map((raw, i) => {
    const f = `${field}[${String(i)}]`;
    const item = record(raw, f, ITEM_FIELDS);
    const name = check(`${f}.name`, 'must be 1 to 200 characters', () =>
      checkName(text(item.name, `${f}.name`)),
    );
    const priceMinor = positiveInteger(item.priceMinor, `${f}.priceMinor`);
    check(`${f}.priceMinor`, `is not an amount in ${currency}`, () => money(priceMinor, currency));
    if (item.durationMinutes === undefined) return { name, priceMinor };
    return {
      name,
      priceMinor,
      durationMinutes: positiveInteger(item.durationMinutes, `${f}.durationMinutes`),
    };
  });
  if (items.length === 0) throw new SeedDataError(field, 'must not be empty');
  return items;
}

function parseBusiness(raw: unknown, field: string): SeedBusiness {
  const b = record(raw, field, BUSINESS_FIELDS);
  const key = text(b.key, `${field}.key`);
  if (!KEY.test(key)) throw new SeedDataError(`${field}.key`, 'must be lower-case kebab-case');
  const id = text(b.id, `${field}.id`);
  if (!UUID.test(id)) throw new SeedDataError(`${field}.id`, 'must be a lower-case UUID');
  const name = check(`${field}.name`, 'must be 1 to 200 characters', () =>
    checkName(text(b.name, `${field}.name`)),
  );
  const kind = text(b.kind, `${field}.kind`);
  if (!KINDS.has(kind))
    throw new SeedDataError(`${field}.kind`, 'must be ordering, booking or selling');

  const country = text(b.country, `${field}.country`);
  if (!isCountryCode(country)) throw new SeedDataError(`${field}.country`, 'is not ISO 3166-1');
  const currency = text(b.currency, `${field}.currency`);
  if (!isCurrencyCode(currency) || countryDefaults(country).currency !== currency) {
    throw new SeedDataError(`${field}.currency`, `must be the currency of ${country}`);
  }
  const zone = check(`${field}.timezone`, 'must be a geographic IANA zone', () =>
    parseTimeZone(b.timezone),
  );
  if (zone !== b.timezone) {
    throw new SeedDataError(`${field}.timezone`, 'must be written in its IANA letter case');
  }
  const locale = text(b.locale, `${field}.locale`);
  check(`${field}.locale`, 'must be a canonical BCP 47 tag', () => {
    if (checkLocale(locale) !== locale) throw new Error('not canonical');
  });
  check(`${field}.hours`, 'are not valid opening hours', () => parseOpeningHours(b.hours, zone));

  return {
    key,
    id,
    name,
    kind: kind as SeedBusinessKind,
    country,
    currency,
    timezone: zone,
    locale,
    hours: b.hours as OpeningHoursRules,
    staff: parseStaff(b.staff, `${field}.staff`),
    catalogue: parseCatalogue(b.catalogue, `${field}.catalogue`, currency),
  };
}

/** Validates seed data (the parsed JSON) and returns it typed. */
export function loadSeedBusinesses(data: unknown): SeedBusiness[] {
  const businesses = list(data, '').map((raw, i) => parseBusiness(raw, `[${String(i)}]`));
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const [i, b] of businesses.entries()) {
    if (ids.has(b.id)) throw new SeedDataError(`[${String(i)}].id`, 'is used twice');
    if (keys.has(b.key)) throw new SeedDataError(`[${String(i)}].key`, 'is used twice');
    ids.add(b.id);
    keys.add(b.key);
  }
  const users = businesses.flatMap((b) => b.staff.map((s) => s.userId));
  if (new Set(users).size !== users.length) {
    throw new SeedDataError('staff', 'a user id is used twice');
  }
  return businesses;
}

/** The committed seed businesses, validated at load. */
export const SEED_BUSINESSES: readonly SeedBusiness[] = Object.freeze(
  loadSeedBusinesses(JSON.parse(readFileSync(SEED_DATA_FILE, 'utf8'))),
);
