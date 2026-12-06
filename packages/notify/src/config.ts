// The delivery worker's notification settings, read from env once at boot (ARCHITECTURE §10, §13;
// product-lead ruling: boot-time in the worker, fail closed).
// - NOTIFY_EMAIL_API_KEY: the email provider's API key (Resend).
// - NOTIFY_EMAIL_FROM: the sender address, on a domain verified with the provider.
// The local stub provider, which sends nothing, is used only when NODE_ENV is exactly
// `development` or `test` and neither setting is given. Anywhere else (production, an unset
// NODE_ENV, any other value) both are required, so a missing setting can never turn sending off
// unnoticed (a boot guard: never relaxed silently). One without the other is refused everywhere.
// A problem names the setting and the rule, never the value.
//
// The worker needs no recipient hash key: send() hashes recipients when it plans a notification,
// and the worker reads the stored hashes.
import { stubEmailProvider, resendEmailProvider } from './email.js';
import type { ChannelAdapters } from './deliver.js';
import { normaliseEmail } from './recipient.js';
import { Secret } from './secret.js';

export type NotifyWorkerConfig =
  | {
      readonly email: {
        readonly provider: 'resend';
        readonly apiKey: Secret;
        readonly from: string;
      };
    }
  | { readonly email: { readonly provider: 'stub' } };

export interface NotifyConfigResult {
  readonly config: NotifyWorkerConfig | undefined;
  /** Each names a setting and its rule, never its value. Empty when config is set. */
  readonly problems: readonly string[];
}

/** Where the stub provider may run: nowhere else, whatever else NODE_ENV says. */
const STUB_ENVIRONMENTS = new Set(['development', 'test']);

// A key is printable ASCII with no spaces: it goes into an HTTP header.
const API_KEY = /^[\x21-\x7e]{1,512}$/;

export function readNotifyWorkerConfig(
  env: Readonly<Record<string, string | undefined>>,
): NotifyConfigResult {
  const apiKey = env.NOTIFY_EMAIL_API_KEY ?? '';
  const from = env.NOTIFY_EMAIL_FROM ?? '';
  const stubAllowed = env.NODE_ENV !== undefined && STUB_ENVIRONMENTS.has(env.NODE_ENV);
  const required = !stubAllowed;
  const problems: string[] = [];
  if (stubAllowed && apiKey === '' && from === '') {
    return { config: { email: { provider: 'stub' } }, problems };
  }
  if (!API_KEY.test(apiKey)) {
    problems.push(
      required
        ? 'NOTIFY_EMAIL_API_KEY: required outside development and test, the email provider API key'
        : 'NOTIFY_EMAIL_API_KEY: the email provider API key, required with NOTIFY_EMAIL_FROM',
    );
  }
  let sender: string | undefined;
  try {
    sender = normaliseEmail(from);
  } catch {
    problems.push(
      required
        ? 'NOTIFY_EMAIL_FROM: required outside development and test, the sender email address'
        : 'NOTIFY_EMAIL_FROM: the sender email address, required with NOTIFY_EMAIL_API_KEY',
    );
  }
  if (problems.length > 0 || sender === undefined) return { config: undefined, problems };
  return {
    config: { email: { provider: 'resend', apiKey: new Secret(apiKey), from: sender } },
    problems,
  };
}

/** The channel adapters the configuration gives (email only, for now). */
export function notificationChannels(
  config: NotifyWorkerConfig,
  fetchImpl: typeof fetch,
): ChannelAdapters {
  return {
    email:
      config.email.provider === 'stub'
        ? stubEmailProvider()
        : resendEmailProvider({
            apiKey: config.email.apiKey,
            from: config.email.from,
            fetch: fetchImpl,
          }),
  };
}
