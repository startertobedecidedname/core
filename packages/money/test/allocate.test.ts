import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  CURRENCY_CODES,
  InvalidAmountError,
  MAX_SPLIT_PARTS,
  allocate,
  money,
  split,
  sum,
  type Money,
} from '../src/index.js';

const amounts = (parts: readonly Money[]) => parts.map((p) => p.amountMinor);

describe('allocate()', () => {
  it('splits by weights and gives leftover units to the largest remainders', () => {
    expect(amounts(allocate(money(100, 'USD'), [1, 1, 1]))).toEqual([34, 33, 33]);
    expect(amounts(allocate(money(100, 'USD'), [70, 30]))).toEqual([70, 30]);
    expect(amounts(allocate(money(5, 'JPY'), [3, 7]))).toEqual([2, 3]); // 1.5, 3.5: tie -> first
    expect(amounts(allocate(money(10, 'KWD'), [1, 2, 3]))).toEqual([2, 3, 5]); // 1.67 3.33 5
    expect(amounts(allocate(money(1, 'USD'), [1, 1, 1]))).toEqual([1, 0, 0]);
  });

  it('breaks ties by position, so the result is deterministic', () => {
    expect(amounts(allocate(money(2, 'USD'), [1, 1, 1, 1]))).toEqual([1, 1, 0, 0]);
    expect(amounts(allocate(money(2, 'USD'), [1, 1, 1, 1]))).toEqual([1, 1, 0, 0]);
  });

  it('gives nothing to a zero weight', () => {
    expect(amounts(allocate(money(101, 'USD'), [0, 1, 0, 1]))).toEqual([0, 51, 0, 50]);
  });

  it('allocates a negative amount as the mirror of the positive one', () => {
    expect(amounts(allocate(money(-100, 'USD'), [1, 1, 1]))).toEqual([-34, -33, -33]);
  });

  it('allocates zero as zeros', () => {
    expect(amounts(allocate(money(0, 'USD'), [1, 2]))).toEqual([0, 0]);
  });

  it('keeps the currency on every part', () => {
    for (const part of allocate(money(1001, 'KWD'), [1, 2, 3])) {
      expect(part.currency).toBe('KWD');
    }
  });

  it('is exact with the largest safe amount and large weights', () => {
    const whole = money(Number.MAX_SAFE_INTEGER, 'USD');
    const parts = allocate(whole, [Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER]);
    expect(sum('USD', parts)).toEqual(whole);
  });

  it.each([
    ['no weights', []],
    ['a negative weight', [1, -1]],
    ['all weights zero', [0, 0]],
    ['a fractional weight', [0.5, 0.5]],
    ['an unsafe weight', [2 ** 60, 1]],
    ['NaN', [Number.NaN]],
  ])('refuses %s', (_name, weights) => {
    expect(() => allocate(money(100, 'USD'), weights)).toThrow(InvalidAmountError);
  });

  const currency = fc.constantFrom(...CURRENCY_CODES);
  const whole = fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
  const weights = fc
    .array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 30 })
    .filter((ws) => ws.some((w) => w > 0));

  it('parts always sum exactly to the whole (property)', () => {
    fc.assert(
      fc.property(whole, weights, currency, (amount, ws, c) => {
        const parts = allocate(money(amount, c), ws);
        expect(parts).toHaveLength(ws.length);
        expect(sum(c, parts)).toEqual(money(amount, c));
      }),
      { numRuns: 500 },
    );
  });

  it('each part is within one minor unit of its exact share (property)', () => {
    fc.assert(
      fc.property(whole, weights, currency, (amount, ws, c) => {
        const parts = allocate(money(amount, c), ws);
        const total = ws.reduce((acc, w) => acc + BigInt(w), 0n);
        parts.forEach((part, i) => {
          // |part - amount * w / total| < 1  <=>  |part * total - amount * w| < total
          const diff = BigInt(part.amountMinor) * total - BigInt(amount) * BigInt(ws[i] ?? 0);
          expect((diff < 0n ? -diff : diff) < total).toBe(true);
        });
      }),
      { numRuns: 500 },
    );
  });

  it('every part has the sign of the whole, and zero weights get zero (property)', () => {
    fc.assert(
      fc.property(whole, weights, currency, (amount, ws, c) => {
        const parts = allocate(money(amount, c), ws);
        parts.forEach((part, i) => {
          if (ws[i] === 0) expect(part.amountMinor).toBe(0);
          if (amount >= 0) expect(part.amountMinor).toBeGreaterThanOrEqual(0);
          if (amount <= 0) expect(part.amountMinor).toBeLessThanOrEqual(0);
        });
      }),
    );
  });
});

describe('split()', () => {
  it('splits into equal parts, earlier parts taking the leftover units', () => {
    expect(amounts(split(money(1000, 'USD'), 3))).toEqual([334, 333, 333]);
    expect(amounts(split(money(7, 'JPY'), 7))).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(amounts(split(money(-5, 'KWD'), 2))).toEqual([-3, -2]);
  });

  it.each([0, -1, 1.5, Number.NaN, MAX_SPLIT_PARTS + 1, 2 ** 32])('refuses %s parts', (n) => {
    expect(() => split(money(1, 'USD'), n)).toThrow(InvalidAmountError);
  });

  it('parts sum to the whole and differ by at most one unit (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        fc.integer({ min: 1, max: 50 }),
        fc.constantFrom(...CURRENCY_CODES),
        (amount, n, c) => {
          const parts = split(money(amount, c), n);
          expect(sum(c, parts)).toEqual(money(amount, c));
          const values = amounts(parts);
          expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});
