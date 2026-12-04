import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  CURRENCY_CODES,
  CurrencyMismatchError,
  InvalidAmountError,
  MoneyOverflowError,
  UnknownCurrencyError,
  add,
  allocate,
  compare,
  equals,
  isMoney,
  isNegative,
  isPositive,
  isZero,
  money,
  multiplyBps,
  multiplyRatio,
  negate,
  subtract,
  sum,
  times,
  zero,
  type Money,
} from '../src/index.js';

const MAX = Number.MAX_SAFE_INTEGER;

describe('money()', () => {
  it('builds a frozen value from an integer amount and an ISO code', () => {
    const m = money(1234, 'USD');
    expect(m).toEqual({ amountMinor: 1234, currency: 'USD' });
    expect(Object.isFrozen(m)).toBe(true);
  });

  it('accepts a bigint in the safe range (a bigint column read from the database)', () => {
    expect(money(BigInt(MAX), 'JPY')).toEqual({ amountMinor: MAX, currency: 'JPY' });
    expect(money(-12n, 'KWD')).toEqual({ amountMinor: -12, currency: 'KWD' });
  });

  it('normalises negative zero to zero', () => {
    expect(Object.is(money(-0, 'USD').amountMinor, 0)).toBe(true);
  });

  it.each([1.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY, MAX + 1, -MAX - 1, 2 ** 60])(
    'refuses the amount %s (not a safe integer)',
    (amount) => {
      expect(() => money(amount, 'USD')).toThrow(InvalidAmountError);
    },
  );

  it('refuses a bigint outside the safe range', () => {
    expect(() => money(BigInt(MAX) + 1n, 'USD')).toThrow(InvalidAmountError);
  });

  it('refuses a non-number amount cast past the type system', () => {
    expect(() => money('12' as never, 'USD')).toThrow(InvalidAmountError);
  });

  it.each(['usd', 'XTS', 'ABC', ''])('refuses the currency %j', (currency) => {
    expect(() => money(1, currency)).toThrow(UnknownCurrencyError);
  });

  it('zero() is zero in the currency', () => {
    expect(zero('KWD')).toEqual({ amountMinor: 0, currency: 'KWD' });
  });
});

describe('isMoney()', () => {
  it('accepts a valid value and refuses malformed ones', () => {
    expect(isMoney(money(5, 'EUR'))).toBe(true);
    expect(isMoney({ amountMinor: 5, currency: 'EUR' })).toBe(true);
    expect(isMoney({ amountMinor: 5.5, currency: 'EUR' })).toBe(false);
    expect(isMoney({ amountMinor: 5, currency: 'eur' })).toBe(false);
    expect(isMoney({ amountMinor: '5', currency: 'EUR' })).toBe(false);
    expect(isMoney(null)).toBe(false);
    expect(isMoney(5)).toBe(false);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts in the same currency', () => {
    expect(add(money(150, 'USD'), money(275, 'USD'))).toEqual(money(425, 'USD'));
    expect(subtract(money(150, 'USD'), money(275, 'USD'))).toEqual(money(-125, 'USD'));
    expect(negate(money(150, 'USD'))).toEqual(money(-150, 'USD'));
    expect(Object.is(negate(zero('USD')).amountMinor, 0)).toBe(true);
  });

  it('sums a list, and an empty list is zero in the given currency', () => {
    expect(sum('JPY', [money(100, 'JPY'), money(250, 'JPY'), money(-50, 'JPY')])).toEqual(
      money(300, 'JPY'),
    );
    expect(sum('JPY', [])).toEqual(zero('JPY'));
  });

  it('multiplies by an integer quantity', () => {
    expect(times(money(1234, 'KWD'), 3)).toEqual(money(3702, 'KWD'));
    expect(times(money(1234, 'KWD'), 0)).toEqual(zero('KWD'));
    expect(() => times(money(1, 'USD'), 1.5)).toThrow(InvalidAmountError);
  });

  describe('mixing currencies throws', () => {
    const usd = money(100, 'USD');
    const eur = money(100, 'EUR');
    it.each([
      ['add', () => add(usd, eur)],
      ['subtract', () => subtract(usd, eur)],
      ['compare', () => compare(usd, eur)],
      ['equals', () => equals(usd, eur)],
      ['sum (item)', () => sum('USD', [usd, eur])],
      ['sum (declared currency)', () => sum('EUR', [usd])],
    ])('%s', (_name, fn) => {
      expect(fn).toThrow(CurrencyMismatchError);
    });
  });

  it('refuses a malformed operand cast past the type system', () => {
    const bad = { amountMinor: 1.5, currency: 'USD' } as unknown as Money;
    expect(() => add(bad, money(1, 'USD'))).toThrow(InvalidAmountError);
    const badCurrency = { amountMinor: 1, currency: 'XXX' } as unknown as Money;
    expect(() => add(money(1, 'USD'), badCurrency)).toThrow(UnknownCurrencyError);
  });

  it('throws instead of losing precision past the safe-integer range', () => {
    expect(() => add(money(MAX, 'USD'), money(1, 'USD'))).toThrow(MoneyOverflowError);
    expect(() => subtract(money(-MAX, 'USD'), money(1, 'USD'))).toThrow(MoneyOverflowError);
    expect(() => times(money(MAX, 'USD'), 2)).toThrow(MoneyOverflowError);
    expect(() => sum('USD', [money(MAX, 'USD'), money(1, 'USD')])).toThrow(MoneyOverflowError);
  });

  it('sum() is exact even when an intermediate total leaves the safe range', () => {
    expect(sum('USD', [money(MAX, 'USD'), money(MAX, 'USD'), money(-MAX, 'USD')])).toEqual(
      money(MAX, 'USD'),
    );
  });

  it('add is commutative and subtract undoes add (property)', () => {
    const amount = fc.integer({ min: -(2 ** 50), max: 2 ** 50 });
    const currency = fc.constantFrom(...CURRENCY_CODES);
    fc.assert(
      fc.property(amount, amount, currency, (a, b, c) => {
        const x = money(a, c);
        const y = money(b, c);
        expect(add(x, y)).toEqual(add(y, x));
        expect(subtract(add(x, y), y)).toEqual(x);
      }),
    );
  });
});

describe('comparison', () => {
  it('compares, tests equality and sign', () => {
    expect(compare(money(1, 'USD'), money(2, 'USD'))).toBe(-1);
    expect(compare(money(2, 'USD'), money(2, 'USD'))).toBe(0);
    expect(compare(money(3, 'USD'), money(2, 'USD'))).toBe(1);
    expect(equals(money(2, 'USD'), money(2, 'USD'))).toBe(true);
    expect(equals(money(2, 'USD'), money(3, 'USD'))).toBe(false);
    expect(isZero(zero('USD'))).toBe(true);
    expect(isNegative(money(-1, 'USD'))).toBe(true);
    expect(isPositive(money(1, 'USD'))).toBe(true);
    expect(isPositive(zero('USD'))).toBe(false);
    expect(isNegative(zero('USD'))).toBe(false);
  });
});

describe('multiplyBps(): fees at integer basis points (ARCHITECTURE §4)', () => {
  // fee = roundHalfUp(baseMinor * bps / 10000). 8% = 800 bps.
  it.each([
    // [currency, base, bps, fee]
    ['USD', 1000, 800, 80], // $10.00 at 8% = $0.80
    ['USD', 1999, 800, 160], // 159.92 cents -> 160
    ['USD', 6, 800, 0], // 0.48 cents -> 0
    ['USD', 7, 800, 1], // 0.56 cents -> 1
    ['JPY', 1000, 800, 80], // ¥1000 at 8% = ¥80
    ['JPY', 1234, 800, 99], // ¥98.72 -> ¥99
    ['JPY', 6, 800, 0], // ¥0.48 -> ¥0
    ['JPY', 9, 800, 1], // ¥0.72 -> ¥1
    ['KWD', 1000, 800, 80], // 1.000 KWD at 8% = 0.080 KWD
    ['KWD', 1234, 800, 99], // 98.72 fils -> 99 fils
    ['KWD', 123456789, 800, 9876543], // 9876543.12 fils -> 9876543
  ] as const)('%s %i at %i bps is %i', (currency, base, bps, fee) => {
    expect(multiplyBps(money(base, currency), bps)).toEqual(money(fee, currency));
  });

  // 0.5 minor-unit boundaries need bps whose product lands on exactly half a unit.
  it.each([
    // [base, bps, halfUp, halfEven, halfDown]
    [100, 50, 1, 0, 0], // 0.5
    [300, 50, 2, 2, 1], // 1.5
    [500, 50, 3, 2, 2], // 2.5
    [-100, 50, -1, 0, 0], // -0.5
    [-300, 50, -2, -2, -1], // -1.5
    [4, 1250, 1, 0, 0], // 12.5% of 4 = 0.5
    [12, 1250, 2, 2, 1], // 12.5% of 12 = 1.5
  ] as const)('%i at %i bps: halfUp %i, halfEven %i, halfDown %i', (base, bps, up, even, down) => {
    for (const currency of ['USD', 'JPY', 'KWD'] as const) {
      expect(multiplyBps(money(base, currency), bps).amountMinor).toBe(up);
      expect(multiplyBps(money(base, currency), bps, 'halfUp').amountMinor).toBe(up);
      expect(multiplyBps(money(base, currency), bps, 'halfEven').amountMinor).toBe(even);
      expect(multiplyBps(money(base, currency), bps, 'halfDown').amountMinor).toBe(down);
    }
  });

  it('is exact for bases far past 2^53 / 10000 (no float intermediate)', () => {
    // 900719925474099 * 800 overflows 2^53 as a float product; the bigint path stays exact.
    expect(multiplyBps(money(900719925474099, 'USD'), 800)).toEqual(
      money(72057594037928, 'USD'), // 72057594037927.92 -> ...928
    );
  });

  it('refuses a non-integer bps', () => {
    expect(() => multiplyBps(money(100, 'USD'), 8.5)).toThrow(InvalidAmountError);
  });

  it('matches the exact rational result within half a unit (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(2 ** 52), max: 2 ** 52 }),
        fc.integer({ min: 0, max: 10_000 }), // up to 100%, so the result stays in range
        fc.constantFrom('USD', 'JPY', 'KWD'),
        (base, bps, currency) => {
          const fee = BigInt(multiplyBps(money(base, currency), bps).amountMinor);
          const twiceError = 2n * (fee * 10000n - BigInt(base) * BigInt(bps));
          const abs = twiceError < 0n ? -twiceError : twiceError;
          expect(abs <= 10000n).toBe(true);
        },
      ),
    );
  });
});

describe('multiplyRatio(): proportional amounts', () => {
  it('reverses a fee in proportion to a partial refund', () => {
    // A fee of 80 on a base of 1000; 250 of the base is refunded -> reverse 20.
    expect(multiplyRatio(money(80, 'USD'), 250, 1000)).toEqual(money(20, 'USD'));
    // A fee of 99 on a base of 1234 JPY; 617 refunded -> 49.5 -> 50 (half up).
    expect(multiplyRatio(money(99, 'JPY'), 617, 1234)).toEqual(money(50, 'JPY'));
    expect(multiplyRatio(money(99, 'JPY'), 617, 1234, 'halfEven')).toEqual(money(50, 'JPY'));
    expect(multiplyRatio(money(99, 'JPY'), 617, 1234, 'down')).toEqual(money(49, 'JPY'));
  });

  it('reverses exactly the whole fee over repeated partial refunds, when computed cumulatively', () => {
    // Per-refund rounding over-reverses: fee 1 on base 100, refunds 50 + 50 -> 1 + 1 = 2.
    const fee = money(1, 'USD');
    expect(multiplyRatio(fee, 50, 100).amountMinor * 2).toBe(2);
    // The documented cumulative form ends at exactly the fee, for any sequence of refunds.
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 1, maxLength: 20 }),
        (base, feeMinor, weights) => {
          const parts = allocate(money(base, 'JPY'), weights); // refunds that add up to the base
          let refunded = 0;
          let reversed = zero('JPY');
          for (const part of parts) {
            refunded += part.amountMinor;
            const target = multiplyRatio(money(feeMinor, 'JPY'), refunded, base);
            const step = subtract(target, reversed);
            expect(step.amountMinor).toBeGreaterThanOrEqual(0);
            reversed = add(reversed, step);
          }
          expect(reversed).toEqual(money(feeMinor, 'JPY'));
        },
      ),
    );
  });

  it('extracts inclusive tax at a ppm rate: gross * ppm / (1000000 + ppm)', () => {
    // 20% VAT (200000 ppm) included in EUR 12.00 -> 2.00.
    expect(multiplyRatio(money(1200, 'EUR'), 200_000, 1_200_000)).toEqual(money(200, 'EUR'));
  });

  it('computes exclusive tax at a ppm rate: base * ppm / 1000000', () => {
    // 8.875% (88750 ppm) on USD 10.00 is 88.75 cents -> 89 half up; on JPY 1000 it is 88.75 -> 89;
    // on KWD 10.000 it is 887.5 fils -> 888.
    expect(multiplyRatio(money(1000, 'USD'), 88_750, 1_000_000)).toEqual(money(89, 'USD'));
    expect(multiplyRatio(money(1000, 'JPY'), 88_750, 1_000_000)).toEqual(money(89, 'JPY'));
    expect(multiplyRatio(money(10_000, 'KWD'), 88_750, 1_000_000)).toEqual(money(888, 'KWD'));
  });

  it('refuses a zero or non-integer denominator and a non-integer numerator', () => {
    expect(() => multiplyRatio(money(1, 'USD'), 1, 0)).toThrow(InvalidAmountError);
    expect(() => multiplyRatio(money(1, 'USD'), 1, 1.5)).toThrow(InvalidAmountError);
    expect(() => multiplyRatio(money(1, 'USD'), 0.5, 1)).toThrow(InvalidAmountError);
  });

  it('throws when the result leaves the safe range', () => {
    expect(() => multiplyRatio(money(MAX, 'USD'), 3, 2)).toThrow(MoneyOverflowError);
  });
});
