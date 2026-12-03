// The API's configuration: read from env through one zod schema at boot (ARCHITECTURE §13), then
// checked by the production boot guards (GUARDRAILS §2.6). A boot guard is never relaxed silently.
//
// Later items add their own guards here: the dev key provider and test provider keys (P0-13 and
// the payment items), and missing webhook secrets (with each webhook route). The database role
// guard needs a connection, so it runs in startServer().
import { isIP } from 'node:net';
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  DATABASE_URL: z
    .string()
    .refine((s) => URL.canParse(s) && /^postgres(ql)?:$/.test(new URL(s).protocol), {
      error: 'must be a postgres:// URL',
    }),
  // The proxies in front of the API whose X-Forwarded-For is trusted: a comma-separated list of
  // addresses, CIDR ranges, or loopback / linklocal / uniquelocal. Empty trusts none, so req.ip is
  // the socket address. Never `true` or a hop count: neither checks who sent the header.
  TRUST_PROXY: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p !== ''),
    )
    .refine((list) => list.every(isProxyAddress), {
      error: 'must list proxy addresses, CIDR ranges, or loopback, linklocal, uniquelocal',
    }),
  // Required in production (ARCHITECTURE §14); dev and test use the placeholder.
  BRAND_NAME: z.string().trim().min(1).optional(),
});

const PROXY_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isProxyAddress(entry: string): boolean {
  if (PROXY_NAMES.has(entry)) return true;
  const [address, bits, extra] = entry.split('/');
  const family = isIP(address ?? '');
  if (family === 0 || extra !== undefined) return false;
  if (bits === undefined) return true;
  const n = Number(bits);
  return /^\d{1,3}$/.test(bits) && n <= (family === 4 ? 32 : 128);
}

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface Config {
  readonly env: 'development' | 'test' | 'production';
  readonly host: string;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly databaseUrl: string;
  readonly trustProxy: readonly string[];
  readonly brandName?: string | undefined;
}

/** An invalid setting. The message names each setting and the rule broken, never its value. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Reads and validates the config from `env` (process.env in production). */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (i) =>
        `- ${i.path.join('.') || '(env)'}: ${i.code === 'invalid_type' ? 'required' : i.message}`,
    );
    throw new ConfigError(`invalid configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const config: Config = {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    trustProxy: e.TRUST_PROXY,
  };
  return e.BRAND_NAME === undefined ? config : { ...config, brandName: e.BRAND_NAME };
}

const LOCAL_HOSTS = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;

/** Every production boot guard that `config` breaks. Development and test break none. */
export function bootGuardViolations(config: Config): string[] {
  if (config.env !== 'production') return [];
  const violations: string[] = [];
  const db = new URL(config.databaseUrl);
  const sslmode = db.searchParams.get('sslmode');
  if (sslmode !== 'verify-full' && sslmode !== 'verify-ca') {
    violations.push(
      'DATABASE_URL must verify the server certificate (sslmode=verify-full or verify-ca)',
    );
  }
  if (LOCAL_HOSTS.test(db.hostname)) {
    violations.push('DATABASE_URL points at a local development database');
  }
  if (config.logLevel === 'debug' || config.logLevel === 'trace') {
    violations.push('LOG_LEVEL debug and trace are for development only');
  }
  if (config.brandName === undefined) {
    violations.push('BRAND_NAME is required in production');
  }
  return violations;
}

/** Throws, naming every violation, if `config` must not boot. */
export function assertBootable(config: Config): void {
  const violations = bootGuardViolations(config);
  if (violations.length > 0) {
    throw new Error(
      `production boot guard refused to start:\n${violations.map((v) => `- ${v}`).join('\n')}`,
    );
  }
}
