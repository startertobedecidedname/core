// Channels and their order (ARCHITECTURE §10). Only email has an adapter today; the others are
// planned (WhatsApp Business Platform, a global SMS provider) and are skipped when no adapter for
// them is configured, so a notification falls through to the next channel in its order.

export const CHANNELS = ['whatsapp', 'email', 'sms'] as const;
export type Channel = (typeof CHANNELS)[number];

/** ARCHITECTURE §10: WhatsApp (opted in, with a template), else email, else SMS. */
export const DEFAULT_CHANNEL_ORDER: readonly Channel[] = Object.freeze([
  'whatsapp',
  'email',
  'sms',
]);

/**
 * Attempts on one channel before the next channel is tried: the first, and two retries with the
 * queue's back-off. The notify.deliver queue's retry limit covers every channel's attempts (a test
 * keeps the two in step).
 */
export const ATTEMPTS_PER_CHANNEL = 3;

/** The two kinds of address. A recipient's hash is per kind, so SMS and WhatsApp share one. */
export type AddressKind = 'email' | 'phone';

export const ADDRESS_KIND: Readonly<Record<Channel, AddressKind>> = Object.freeze({
  whatsapp: 'phone',
  email: 'email',
  sms: 'phone',
});

/**
 * Channels that need the recipient's opt-in for every message, transactional ones included: the
 * WhatsApp Business Platform's opt-in rule (GUARDRAILS §3.6).
 */
export const OPT_IN_CHANNELS: ReadonlySet<Channel> = new Set<Channel>(['whatsapp']);

/** Transactional and marketing messages have separate consent (GUARDRAILS §3.6). */
export type Purpose = 'transactional' | 'marketing';

export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value);
}
