import { inspect } from 'node:util';

const REDACTED = '[redacted]';

/** A secret setting (an API key). It never prints: not in JSON, not as a string, not inspected. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    if (value === '') throw new RangeError('a secret cannot be empty');
    this.#value = value;
  }

  /** The value, for the one call that sends it. Never log or return it. */
  reveal(): string {
    return this.#value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return `Secret ${REDACTED}`;
  }
}
