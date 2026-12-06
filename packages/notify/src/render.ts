// The renderer: the only code that makes a RenderedMessage, and it makes one only from catalogue
// messages (the event registry's keys, formatted by the strict translator of @platform/i18n).
// Channel adapters accept nothing else, so no literal text can reach a recipient:
// - RenderedMessage is nominal (private fields), so no object literal is one;
// - its constructor needs a token that never leaves this module, so no other code can call it;
// - adapters check `instanceof` at run time too, so even a cast object is refused;
// - the notify-templates census fails on any cast to RenderedMessage, on `new RenderedMessage`
//   outside this file, and on a string literal among its arguments here.
import { getTranslator, type Locale } from '@platform/i18n';
import type { Channel } from './channels.js';
import { templatesFor, type EventName, type NotifyKey } from './events.js';

const MINT: unique symbol = Symbol('RenderedMessage');

/** A message rendered from the catalogue for one channel. Never printed whole. */
export class RenderedMessage {
  readonly #channel: Channel;
  readonly #subject: string | undefined;
  readonly #text: string;

  constructor(mint: typeof MINT, channel: Channel, subject: string | undefined, text: string) {
    if (mint !== MINT) throw new TypeError('only the renderer makes a RenderedMessage');
    this.#channel = channel;
    this.#subject = subject;
    this.#text = text;
  }

  get channel(): Channel {
    return this.#channel;
  }

  /** The subject line (email only). */
  get subject(): string | undefined {
    return this.#subject;
  }

  get text(): string {
    return this.#text;
  }

  /** The text may quote personal values: a log or an error never gets it. */
  toJSON(): { channel: Channel } {
    return { channel: this.#channel };
  }
}

/** Rendering failed: no template on the channel, a value missing, or a subject with a line break. */
export class RenderError extends Error {
  override readonly name = 'RenderError';
  readonly code = 'render_failed';
}

/**
 * Renders `event` for `channel` in `locale` with `values` (already checked by send()). Throws a
 * RenderError, never quoting a value.
 */
export async function render(
  event: EventName,
  channel: Channel,
  locale: Locale,
  values: Readonly<Record<string, string>>,
): Promise<RenderedMessage> {
  const templates = templatesFor(event, channel);
  if (templates === undefined) throw new RenderError(`${event} has no ${channel} template`);
  const t = await getTranslator(locale, 'notify');
  const format = (key: NotifyKey): string => {
    try {
      return t(key, values);
    } catch {
      throw new RenderError(`${event}: ${key} could not be formatted`);
    }
  };
  const subject = templates.subject === undefined ? undefined : format(templates.subject);
  if (subject !== undefined && /[\r\n]/.test(subject)) {
    throw new RenderError(`${event}: a subject is one line`);
  }
  return new RenderedMessage(MINT, channel, subject, format(templates.text));
}
