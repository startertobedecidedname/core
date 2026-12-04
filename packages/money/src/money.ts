import { isCurrencyCode, type CurrencyCode } from './currencies.js';
import {
  CurrencyMismatchError,
  InvalidAmountError,
  MoneyOverflowError,
  UnknownCurrencyError,
} from './errors.js';
import { divideAndRound, type RoundingMode } from './rounding.js';

/**
 * An amount of money (ARCHITECTURE §4): an integer number of the currency's minor units (USD
 * cents, JPY yen, KWD fils) and its ISO 4217 code. Values are frozen; every operation returns a
 * new one. Amounts are safe integers; every intermediate result is computed with bigint, and a
 * result outside the safe range throws instead of losing precision.
 */
export interface Money {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

/** A bigint result back to a safe integer, or MoneyOverflowError. */
function toSafe(value: bigint): number {
  if (value > MAX || value < -MAX) throw new MoneyOverflowError();
  return Number(value);
}

function assertInteger(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new InvalidAmountError(`${what} must be a safe integer`);
  }
}

function make(amountMinor: number, currency: CurrencyCode): Money {
  // `+ 0` turns -0 into 0, so a negated zero is still plain zero.
  return Object.freeze({ amountMinor: amountMinor + 0, currency });
}

/**
 * Builds a Money from an integer amount of minor units and an ISO 4217 code. A bigint (such as a
 * `bigint` column read from the database) is accepted inside the safe-integer range.
 */
export function money(amountMinor: number | bigint, currency: string): Money {
  if (!isCurrencyCode(currency)) throw new UnknownCurrencyError(currency);
  if (typeof amountMinor === 'bigint') {
    if (amountMinor > MAX || amountMinor < -MAX) {
      throw new InvalidAmountError('amountMinor must be a safe integer');
    }
    return make(Number(amountMinor), currency);
  }
  if (typeof amountMinor !== 'number') {
    throw new InvalidAmountError('amountMinor must be a number or a bigint');
  }
  assertInteger(amountMinor, 'amountMinor');
  return make(amountMinor, currency);
}

/** Zero in the currency. */
export function zero(currency: CurrencyCode): Money {
  return money(0, currency);
}

/** True when `value` is a well-formed Money: a safe-integer amount and a known currency. */
export function isMoney(value: unknown): value is Money {
  if (typeof value !== 'object' || value === null) return false;
  const { amountMinor, currency } = value as { amountMinor?: unknown; currency?: unknown };
  return (
    typeof amountMinor === 'number' && Number.isSafeInteger(amountMinor) && isCurrencyCode(currency)
  );
}

/** Asserts that a value typed as Money really is one (it may have been cast or deserialised). */
function check(value: Money): void {
  if (!isCurrencyCode(value.currency)) throw new UnknownCurrencyError(value.currency);
  assertInteger(value.amountMinor, 'amountMinor');
}

function sameCurrency(a: Money, b: Money): void {
  check(a);
  check(b);
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return make(toSafe(BigInt(a.amountMinor) + BigInt(b.amountMinor)), a.currency);
}

export function subtract(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return make(toSafe(BigInt(a.amountMinor) - BigInt(b.amountMinor)), a.currency);
}

export function negate(a: Money): Money {
  check(a);
  return make(-a.amountMinor, a.currency);
}

/**
 * The sum of `items`, all in `currency`. An empty list is zero. Exact: only the final total must
 * be a safe integer, not each running total.
 */
export function sum(currency: CurrencyCode, items: readonly Money[]): Money {
  if (!isCurrencyCode(currency)) throw new UnknownCurrencyError(currency);
  let total = 0n;
  for (const item of items) {
    check(item);
    if (item.currency !== currency) throw new CurrencyMismatchError(currency, item.currency);
    total += BigInt(item.amountMinor);
  }
  return make(toSafe(total), currency);
}

/** `a` times an integer quantity (a line of 3 items). */
export function times(a: Money, quantity: number): Money {
  check(a);
  assertInteger(quantity, 'quantity');
  return make(toSafe(BigInt(a.amountMinor) * BigInt(quantity)), a.currency);
}

/**
 * `a * numerator / denominator`, rounded with `mode` (default half up). Used for proportional
 * amounts: a fee reversed in proportion to a partial refund, or tax at a rate in parts per million
 * (8.875% = 88750): exclusive `base * ppm / 1000000`, included in a gross price
 * `gross * ppm / (1000000 + ppm)` (ARCHITECTURE §4).
 *
 * Repeated partial refunds must be computed cumulatively, never one by one:
 * `multiplyRatio(fee, refundedSoFar, base) - alreadyReversed`. Rounding each refund separately
 * can reverse more than the whole fee (a fee of 1 on a base of 100, refunded 50 + 50, reverses
 * 1 + 1 = 2); the cumulative form always ends at exactly the fee.
 */
export function multiplyRatio(
  a: Money,
  numerator: number,
  denominator: number,
  mode: RoundingMode = 'halfUp',
): Money {
  check(a);
  assertInteger(numerator, 'numerator');
  assertInteger(denominator, 'denominator');
  if (denominator === 0) throw new InvalidAmountError('denominator must not be zero');
  const exact = BigInt(a.amountMinor) * BigInt(numerator);
  return make(toSafe(divideAndRound(exact, BigInt(denominator), mode)), a.currency);
}

/**
 * `a` times a rate in integer basis points (8% = 800), rounded with `mode` (default half up):
 * `roundHalfUp(baseMinor * bps / 10000)`, the fee formula of ARCHITECTURE §4. Tax rates are in
 * parts per million and use `multiplyRatio()`.
 */
export function multiplyBps(a: Money, bps: number, mode: RoundingMode = 'halfUp'): Money {
  assertInteger(bps, 'bps');
  return multiplyRatio(a, bps, 10_000, mode);
}

/** -1, 0 or 1. Throws on different currencies. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  sameCurrency(a, b);
  if (a.amountMinor < b.amountMinor) return -1;
  return a.amountMinor > b.amountMinor ? 1 : 0;
}

/** Equal amounts. Throws on different currencies, which are never comparable. */
export function equals(a: Money, b: Money): boolean {
  return compare(a, b) === 0;
}

export function isZero(a: Money): boolean {
  check(a);
  return a.amountMinor === 0;
}

export function isNegative(a: Money): boolean {
  check(a);
  return a.amountMinor < 0;
}

export function isPositive(a: Money): boolean {
  check(a);
  return a.amountMinor > 0;
}
