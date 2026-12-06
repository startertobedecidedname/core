// The email channel. EmailProvider is the interface; the first provider is Resend, over HTTPS,
// built only from Resend's own API documentation:
// - https://resend.com/docs/api-reference/introduction: base URL https://api.resend.com (HTTPS
//   only), `Authorization: Bearer <key>`, a `User-Agent` header on every request (a request
//   without one is refused), 2xx success, 4xx the caller's failure, 429 rate limit, 5xx Resend's.
// - https://resend.com/docs/api-reference/emails/send-email: POST /emails with `from`, `to`
//   (a string or a list), `subject` and `text`; the success body is `{ "id": ... }`; the
//   `Idempotency-Key` header, 1 to 256 characters, kept 24 hours.
// - https://resend.com/docs/dashboard/emails/idempotency-keys: the same key with the same payload
//   returns the first response without sending again; with another payload a 409
//   (invalid_idempotent_request); while the first request runs a 409
//   (concurrent_idempotent_requests, "safe to retry"). Suggested form `<event-type>/<entity-id>`.
// - https://resend.com/docs/api-reference/errors and .../rate-limit: 401/403 key or domain
//   problems, 422 invalid fields, 429 rate limit or quota (the daily quota resets at midnight
//   UTC), 500 application_error and 503 service_unavailable ("retry later").
// The documentation names no field of an error body, so errors are mapped by HTTP status only,
// and an error body is never read (it could quote the address).
import { isRenderedFor, type ChannelAdapter, type DeliveryOutcome } from './deliver.js';
import { normaliseEmail } from './recipient.js';
import type { Secret } from './secret.js';

/** The email channel's adapter: it takes only a RenderedMessage for email. */
export type EmailProvider = ChannelAdapter;

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

/** Every request carries one (Resend refuses a request without a User-Agent). */
export const USER_AGENT = 'platform-notify/1';

export interface ResendOptions {
  readonly apiKey: Secret;
  /** The sender address, on a domain verified with Resend. */
  readonly from: string;
  /** Injected: the real fetch in the worker, a fake in tests. */
  readonly fetch: typeof fetch;
  /** A request that takes longer is aborted and retried. Default 15 s. */
  readonly timeoutMs?: number;
}

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Maps a refused request's HTTP status (Resend's documented codes) to a delivery outcome. */
export function resendFailure(status: number): DeliveryOutcome {
  if (status === 429) return { ok: false, retryable: true, code: 'rate_limited' };
  // Another request with the same idempotency key is still running (retry), or this key went with
  // another payload, which cannot be told apart by status; our payload for a key is the same on
  // every attempt, so a retry is right, and the attempt limit bounds it.
  if (status === 409) return { ok: false, retryable: true, code: 'conflict' };
  if (status >= 500) return { ok: false, retryable: true, code: 'provider_unavailable' };
  if (status === 401 || status === 403) return { ok: false, retryable: false, code: 'auth' };
  return { ok: false, retryable: false, code: 'rejected' };
}

export function resendEmailProvider(options: ResendOptions): EmailProvider {
  const from = normaliseEmail(options.from);
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    async deliver(message, address, { idempotencyKey, signal }) {
      if (!isRenderedFor(message, 'email') || message.subject === undefined) {
        return { ok: false, retryable: false, code: 'wrong_channel' };
      }
      if (idempotencyKey.length < 1 || idempotencyKey.length > 256) {
        return { ok: false, retryable: false, code: 'rejected' };
      }
      let response: Response;
      try {
        response = await options.fetch(RESEND_EMAILS_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.apiKey.reveal()}`,
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({
            from,
            to: [address],
            subject: message.subject,
            text: message.text,
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          redirect: 'error',
        });
      } catch {
        // Nothing from the error is kept: a network error's message can name the host and more.
        return {
          ok: false,
          retryable: true,
          code: signal.aborted ? 'timeout' : 'network',
        };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return resendFailure(response.status);
      }
      let id: unknown;
      try {
        id = ((await response.json()) as { id?: unknown } | null)?.id;
      } catch {
        id = undefined;
      }
      // Sent: Resend accepted it. An id in an unexpected form is not kept, but the send stands.
      return typeof id === 'string' && ID.test(id) ? { ok: true, providerRef: id } : { ok: true };
    },
  };
}

/**
 * Development and tests only: accepts every message and sends nothing. The worker uses it when no
 * provider is configured outside production (production refuses to boot without one).
 */
export function stubEmailProvider(): EmailProvider {
  return {
    deliver(message) {
      return Promise.resolve(
        isRenderedFor(message, 'email')
          ? { ok: true, providerRef: 'stub' }
          : { ok: false, retryable: false, code: 'wrong_channel' },
      );
    },
  };
}
