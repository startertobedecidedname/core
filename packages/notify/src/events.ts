// The event registry: every notification the platform sends is an event here. An event names its
// purpose (transactional or marketing: separate consent), the values its templates take, and its
// template keys per channel. The templates are i18n messages in the `notify` namespace of
// @platform/i18n (messages/en/notify.json); a key that is not in `en` does not compile, and a test
// checks every key against the catalogue too. No literal text lives here or in the renderer.
//
// A channel with no template for an event is not used for it (ARCHITECTURE §10: WhatsApp needs a
// pre-approved template per locale, which no event has yet).
import type { getTranslator } from '@platform/i18n';
import type { Channel, Purpose } from './channels.js';

type NotifyTranslator = Awaited<ReturnType<typeof getTranslator<'notify'>>>;

/** A message key of the `notify` namespace (type-checked against `en`). */
export type NotifyKey = Parameters<NotifyTranslator>[0];

export interface ValueRule {
  /** Longest value accepted, in UTF-16 code units. */
  readonly maxLength: number;
  /** Line breaks allowed (never in a value a subject uses). */
  readonly multiline: boolean;
}

export interface ChannelTemplates {
  readonly email?: { readonly subject: NotifyKey; readonly text: NotifyKey };
  readonly sms?: { readonly text: NotifyKey };
}

export interface EventDefinition {
  readonly purpose: Purpose;
  readonly values: Readonly<Record<string, ValueRule>>;
  readonly templates: ChannelTemplates;
}

const SINGLE_LINE = (maxLength: number): ValueRule => ({ maxLength, multiline: false });

export const EVENTS = {
  /** A business checks that its customers can reach it on a channel: transactional. */
  channel_test: {
    purpose: 'transactional',
    values: { business: SINGLE_LINE(200) },
    templates: {
      email: { subject: 'channel_test.email.subject', text: 'channel_test.email.text' },
      sms: { text: 'channel_test.sms.text' },
    },
  },
  /** A business's news to customers who agreed to receive it: marketing. */
  business_news: {
    purpose: 'marketing',
    values: { business: SINGLE_LINE(200), message: { maxLength: 2000, multiline: true } },
    templates: {
      email: { subject: 'business_news.email.subject', text: 'business_news.email.text' },
      sms: { text: 'business_news.sms.text' },
    },
  },
} as const satisfies Record<string, EventDefinition>;

export type EventName = keyof typeof EVENTS;

/** The values an event's templates take: one string for each name the event declares. */
export type ValuesOf<E extends EventName> = {
  readonly [K in keyof (typeof EVENTS)[E]['values']]: string;
};

export function isEventName(value: unknown): value is EventName {
  return typeof value === 'string' && Object.hasOwn(EVENTS, value);
}

/** One channel's templates: a subject (email only) and the text. */
export interface Templates {
  readonly subject?: NotifyKey;
  readonly text: NotifyKey;
}

/** The event's templates for `channel`, or undefined when it has none there. */
export function templatesFor(event: EventName, channel: Channel): Templates | undefined {
  const templates: ChannelTemplates = EVENTS[event].templates;
  return channel === 'whatsapp' ? undefined : templates[channel];
}

/** Every template key the registry names (for the catalogue and census tests). */
export function registryKeys(): NotifyKey[] {
  return Object.values(EVENTS as Record<string, EventDefinition>).flatMap((event) =>
    Object.values(event.templates).flatMap((t: Record<string, NotifyKey>) => Object.values(t)),
  );
}
