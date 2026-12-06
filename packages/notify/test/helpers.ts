// Shared fixtures for the notify tests. Addresses are example.com and reserved fictional numbers
// (GUARDRAILS §5.4); the hash key is random per run.
import { randomBytes } from 'node:crypto';
import type { ChannelAdapter, DeliveryOptions, DeliveryOutcome } from '../src/deliver.js';
import { RenderedMessage } from '../src/render.js';
import { RecipientHashKey } from '../src/recipient.js';

export const EMAIL = 'ada.example@example.com';
export const OTHER_EMAIL = 'grace.example@example.com';
/** A fictional UK drama number (Ofcom), valid E.164. */
export const PHONE = '+442079460018';

export function hashKey(): RecipientHashKey {
  return new RecipientHashKey(randomBytes(32));
}

export interface Delivery {
  readonly channel: string;
  readonly subject: string | undefined;
  readonly text: string;
  readonly address: string;
  readonly idempotencyKey: string;
}

/**
 * A channel adapter that records what it is given and answers from `script` (one outcome per call,
 * the last one repeated); `throws` makes a call throw instead.
 */
export function fakeAdapter(
  script: readonly (DeliveryOutcome | 'throws')[] = [{ ok: true, providerRef: 'msg_1' }],
): ChannelAdapter & { readonly calls: Delivery[] } {
  const calls: Delivery[] = [];
  return {
    calls,
    deliver(message: RenderedMessage, address: string, options: DeliveryOptions) {
      if (!(message instanceof RenderedMessage)) throw new TypeError('not a RenderedMessage');
      calls.push({
        channel: message.channel,
        subject: message.subject,
        text: message.text,
        address,
        idempotencyKey: options.idempotencyKey,
      });
      const step = script[Math.min(calls.length - 1, script.length - 1)];
      if (step === undefined || step === 'throws') {
        return Promise.reject(new Error('adapter bug'));
      }
      return Promise.resolve(step);
    },
  };
}

export const RETRYABLE: DeliveryOutcome = { ok: false, retryable: true, code: 'rate_limited' };
export const PERMANENT: DeliveryOutcome = { ok: false, retryable: false, code: 'rejected' };
