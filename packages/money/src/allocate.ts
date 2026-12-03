import { InvalidAmountError } from './errors.js';
import { money, type Money } from './money.js';

/**
 * Splits `whole` in proportion to integer `weights` without losing or inventing a minor unit:
 * the parts always sum exactly to the whole (ARCHITECTURE §4, used for refunds across lines and
 * proportional fee reversals).
 *
 * Method (largest remainder): each part first gets the floor of its exact share; the units left
 * over go one each to the parts with the largest fractional remainders, ties to the earlier
 * position. So the result is deterministic, each part is within one unit of its exact share, and
 * a zero weight gets zero. A negative whole is allocated as the mirror image of the positive one.
 */
export function allocate(whole: Money, weights: readonly number[]): Money[] {
  const { amountMinor, currency } = money(whole.amountMinor, whole.currency); // validates
  if (weights.length === 0) throw new InvalidAmountError('allocate needs at least one weight');
  let total = 0n;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw new InvalidAmountError('weights must be non-negative safe integers');
    }
    total += BigInt(w);
  }
  if (total === 0n) throw new InvalidAmountError('at least one weight must be positive');

  const negative = amountMinor < 0;
  const amount = BigInt(negative ? -amountMinor : amountMinor);
  const shares = weights.map((w, index) => {
    const exact = amount * BigInt(w);
    return { index, base: exact / total, remainder: exact % total };
  });

  let left = amount - shares.reduce((acc, s) => acc + s.base, 0n);
  const byRemainder = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const share of byRemainder) {
    if (left === 0n) break;
    share.base += 1n;
    left -= 1n;
  }

  return shares.map((s) => money(negative ? -s.base : s.base, currency));
}

/** The most parts `split` makes: far above any real split, and a bound on memory. */
export const MAX_SPLIT_PARTS = 10_000;

/** Splits `whole` into `parts` equal shares; earlier shares take the leftover units. */
export function split(whole: Money, parts: number): Money[] {
  if (!Number.isSafeInteger(parts) || parts < 1 || parts > MAX_SPLIT_PARTS) {
    throw new InvalidAmountError(`parts must be an integer from 1 to ${String(MAX_SPLIT_PARTS)}`);
  }
  return allocate(whole, new Array<number>(parts).fill(1));
}
