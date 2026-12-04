// Errors thrown by the money package. Each has a stable `code` that callers map to an i18n
// message key; the English `message` is for developers and logs, never shown to users.

/** Base class of every money error. */
export abstract class MoneyError extends Error {
  abstract readonly code: string;
}

/** A currency code that is not in the ISO 4217 table (src/currencies.ts). */
export class UnknownCurrencyError extends MoneyError {
  override readonly name = 'UnknownCurrencyError';
  readonly code = 'unknown_currency';

  constructor(readonly currency: unknown) {
    super(`Unknown ISO 4217 currency code: ${String(currency)}`);
  }
}

/** Arithmetic or comparison on two different currencies (ARCHITECTURE §4: it always throws). */
export class CurrencyMismatchError extends MoneyError {
  override readonly name = 'CurrencyMismatchError';
  readonly code = 'currency_mismatch';

  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`Currency mismatch: ${expected} and ${actual}`);
  }
}

/** An amount, quantity, weight or rate that is not a safe integer, or is out of its range. */
export class InvalidAmountError extends MoneyError {
  override readonly name = 'InvalidAmountError';
  readonly code = 'invalid_amount';
}

/** A result that does not fit in a safe integer number of minor units. */
export class MoneyOverflowError extends MoneyError {
  override readonly name = 'MoneyOverflowError';
  readonly code = 'overflow';

  constructor() {
    super('Money result is outside the safe-integer range of minor units');
  }
}

/** A locale that Intl does not accept. Locales come from viewers, so this must not be a 500. */
export class InvalidLocaleError extends MoneyError {
  override readonly name = 'InvalidLocaleError';
  readonly code = 'invalid_locale';

  constructor() {
    super('Invalid locale');
  }
}

export type MoneyParseErrorCode = 'empty' | 'invalid' | 'too_many_decimals' | 'overflow';

/** Typed text that is not an amount in the currency and locale. The text itself is not kept. */
export class MoneyParseError extends MoneyError {
  override readonly name = 'MoneyParseError';

  constructor(readonly code: MoneyParseErrorCode) {
    super(`Cannot parse the amount: ${code}`);
  }
}
