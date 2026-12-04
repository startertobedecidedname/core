// The API's configuration: read from env through one zod schema at boot (ARCHITECTURE §13), then
// checked by the production boot guards (GUARDRAILS §2.6). A boot guard is never relaxed silently.
//
// Later items add their own guards here: the dev key provider and test provider keys (P0-13 and
// the payment items), and missing webhook secrets (with each webhook route). The database role
// guard needs a connection, so it runs in startServer().
import { BlockList, isIP } from 'node:net';
import { parse as parseConnectionString } from 'pg-connection-string';
import type pg from 'pg';
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const EnvSchema = z.object({
  // Required: an unset NODE_ENV must never quietly mean "not production" (the guards would be off).
  NODE_ENV: z.enum(['development', 'test', 'production']),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z
    .string()
    .default('3000')
    .refine((s) => /^(0|[1-9][0-9]{0,4})$/.test(s) && Number(s) <= 65535, {
      error: 'must be a whole number from 0 to 65535, in decimal',
    })
    .transform(Number),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  DATABASE_URL: z
    .string()
    .refine((s) => URL.canParse(s) && /^postgres(ql)?:$/.test(new URL(s).protocol), {
      error: 'must be a postgres:// URL',
    }),
  // The proxies in front of the API whose X-Forwarded-For is trusted: a comma-separated list of
  // addresses, CIDR ranges, or loopback / linklocal / uniquelocal; or `none` (req.ip is the socket
  // address). Never `true` or a hop count: neither checks who sent the header. Production requires
  // it to be set explicitly (product-lead ruling): behind a load balancer, a missing list would put
  // every client in one rate-limit bucket.
  // An empty entry (`,`, or `a,,b`, as a template with an unset variable gives) is refused, so a
  // list that names nothing can never count as set.
  TRUST_PROXY: z
    .string()
    .default('')
    .transform((s) => (s.trim() === '' ? [] : s.split(',').map((p) => p.trim())))
    .refine(
      (list) =>
        (list.length === 1 && list[0] === 'none') ||
        list.every((p) => p !== 'none' && isProxyAddress(p)),
      {
        error:
          'must be none, or list proxy addresses, CIDR ranges, loopback, linklocal, uniquelocal',
      },
    )
    .transform((list) => ({ set: list.length > 0, list: list[0] === 'none' ? [] : list })),
  // Required in production (ARCHITECTURE §14); dev and test use the placeholder.
  BRAND_NAME: z.string().trim().min(1).optional(),
  // Read only to refuse them in production: Node's switch that turns TLS certificate checks off
  // for the whole process, and libpq-style connection options that pg sends at connect (they can
  // switch the session's role or settings, out of sight of the DATABASE_URL guard).
  NODE_TLS_REJECT_UNAUTHORIZED: z.string().optional(),
  PGOPTIONS: z.string().optional(),
});

const PROXY_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);

// The widest range a proxy entry may name. A wider one (0.0.0.0/0 at the extreme) would trust
// clients' own X-Forwarded-For headers.
const MIN_PREFIX = { 4: 8, 6: 16 } as const;

function isProxyAddress(entry: string): boolean {
  if (PROXY_NAMES.has(entry)) return true;
  const [address = '', bits, extra] = entry.split('/');
  const family = isIP(address);
  if ((family !== 4 && family !== 6) || extra !== undefined || address.includes('%')) return false;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d): proxy-addr applies such a range to IPv4 clients, so
  // ::ffff:0:0/96 would trust every IPv4 address. Write IPv4 proxies as IPv4.
  if (family === 6 && new URL(`http://[${address}]`).hostname.startsWith('[::ffff:')) return false;
  if (bits === undefined) return true;
  if (!/^(0|[1-9][0-9]{0,2})$/.test(bits)) return false;
  const n = Number(bits);
  return n >= MIN_PREFIX[family] && n <= (family === 4 ? 32 : 128);
}

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface Config {
  readonly env: 'development' | 'test' | 'production';
  readonly host: string;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly databaseUrl: string;
  readonly trustProxy: readonly string[];
  /** Whether TRUST_PROXY was given (a list, or `none`). Production requires it. */
  readonly trustProxySet: boolean;
  readonly brandName?: string | undefined;
  /** Environment settings that production refuses, by name (never their values). */
  readonly unsafeEnv: readonly string[];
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
    trustProxy: e.TRUST_PROXY.list,
    trustProxySet: e.TRUST_PROXY.set,
    unsafeEnv: [
      ...(e.NODE_TLS_REJECT_UNAUTHORIZED !== undefined && e.NODE_TLS_REJECT_UNAUTHORIZED !== '1'
        ? ['NODE_TLS_REJECT_UNAUTHORIZED']
        : []),
      ...(e.PGOPTIONS !== undefined && e.PGOPTIONS !== '' ? ['PGOPTIONS'] : []),
    ],
  };
  return e.BRAND_NAME === undefined ? config : { ...config, brandName: e.BRAND_NAME };
}

// Loopback and "this host" addresses, in both families. BlockList matches an IPv4-mapped IPv6
// address (::ffff:127.0.0.1) against the IPv4 rules.
const LOCAL_ADDRESSES = new BlockList();
LOCAL_ADDRESSES.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('0.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addAddress('::1', 'ipv6');
LOCAL_ADDRESSES.addAddress('::', 'ipv6');

/** True if `host` (as the driver will use it) is this machine: a socket, loopback or localhost. */
function isLocalHost(host: string | null | undefined): boolean {
  if (!host || host.startsWith('/')) return true; // no host, or a Unix socket folder
  let name = host
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[(.*)\]$/, '$1');
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  if (isIP(name) === 0 && URL.canParse(`http://${name}`)) {
    name = new URL(`http://${name}`).hostname; // shorthand such as 127.1 becomes 127.0.0.1
  }
  const family = isIP(name);
  if (family === 4) return LOCAL_ADDRESSES.check(name, 'ipv4');
  if (family === 6) return LOCAL_ADDRESSES.check(name, 'ipv6');
  return false;
}

/** The development placeholder brand (ARCHITECTURE §14): never shipped to production. */
export const PLACEHOLDER_BRAND = 'Platform';

// The only settings a production DATABASE_URL may carry as parameters. Any other would be passed to
// pg over the pool's own options: `statement_timeout=0` or `idle_in_transaction_session_timeout=0`
// would lift the bounded waits, `options=-c role=...` would switch the session's role.
const DATABASE_URL_PARAMS = new Set([
  'host',
  'sslmode',
  'sslrootcert',
  'sslcert',
  'sslkey',
  'application_name',
]);

/**
 * Every production boot guard that `config` breaks. Development and test break none. The database
 * URL is judged as the driver reads it (pg-connection-string): its host, which a `host=` parameter
 * can override, and its TLS settings, where a repeated key means the last one wins.
 */
export function bootGuardViolations(config: Config): string[] {
  if (config.env !== 'production') return [];
  const violations: string[] = [];
  const keys = [...new URL(config.databaseUrl).searchParams.keys()];
  if (new Set(keys).size !== keys.length || keys.includes('ssl')) {
    violations.push('DATABASE_URL must give each setting once and must not set ssl directly');
  }
  if (keys.some((k) => k !== 'ssl' && !DATABASE_URL_PARAMS.has(k))) {
    violations.push(
      'DATABASE_URL may set only host, sslmode, sslrootcert, sslcert, sslkey and application_name',
    );
  }
  for (const name of config.unsafeEnv) {
    violations.push(
      name === 'NODE_TLS_REJECT_UNAUTHORIZED'
        ? 'NODE_TLS_REJECT_UNAUTHORIZED must be unset or 1: it turns off certificate checks'
        : `${name} must not be set in production`,
    );
  }
  const db = parseConnectionString(config.databaseUrl);
  const ssl = db.ssl;
  const verified =
    (db.sslmode === 'verify-full' || db.sslmode === 'verify-ca') &&
    typeof ssl === 'object' &&
    ssl.rejectUnauthorized !== false;
  if (!verified) {
    violations.push(
      'DATABASE_URL must verify the server certificate (sslmode=verify-full or verify-ca)',
    );
  }
  if (isLocalHost(db.host)) {
    violations.push('DATABASE_URL points at a local development database');
  }
  if (!config.trustProxySet) {
    violations.push('TRUST_PROXY must be set in production: the proxy list, or none');
  }
  if (config.port === 0) {
    violations.push('PORT 0 (a random port) is for tests only');
  }
  if (config.logLevel === 'debug' || config.logLevel === 'trace') {
    violations.push('LOG_LEVEL debug and trace are for development only');
  }
  if (config.logLevel === 'silent' || config.logLevel === 'fatal') {
    violations.push(`LOG_LEVEL ${config.logLevel} would hide every request error in production`);
  }
  if (config.brandName === undefined) {
    violations.push('BRAND_NAME is required in production');
  } else if (config.brandName.toLowerCase() === PLACEHOLDER_BRAND.toLowerCase()) {
    violations.push('BRAND_NAME is the development placeholder');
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

/**
 * The API's database pool. Every wait is bounded, so a stuck database or a leaked transaction cannot
 * hold a request, or a connection, for ever: connecting (5 s), each statement (30 s, enforced by
 * the server), and a transaction left idle while open (60 s; the server ends the session).
 */
export function databasePoolOptions(config: Pick<Config, 'databaseUrl'>): pg.PoolConfig {
  return {
    connectionString: config.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 60_000,
  };
}
