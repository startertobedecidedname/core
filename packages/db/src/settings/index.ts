// Platform settings and feature flags (ROADMAP P0-20). Typed by the registry (registry.ts),
// versioned and append-only (migration 0005), and audited.
//
// - Reads resolve in order: the business's own value (only for an overridable setting), then the
//   platform value, then the registry default. A stored value that does not fit the setting's type
//   is an error, never a silent fallback.
// - Writes take an explicit actor (platform staff) and add the change's audit entry in the same
//   transaction: a platform value in the platform chain (platformAudit), a business's value in that
//   business's chain (audit). The entry names the version row (subject `setting`, its id) and the
//   setting (`field`: its audit code); the value itself stays in the version row.
// - Every old value stays retrievable: list...History returns each version.
//
// Code reads a value only through readSetting() or readPlatformSetting() with the key written out,
// so the dead-settings census can prove every registered setting is read.
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { audit, platformAudit, type AuditEntry } from '../audit/index.js';
import { businessSettings, platformSettings } from '../schema/settings.js';
import { assertUuid, type Database, type TenantContext } from '../tenancy/context.js';
import { checkValue, settingCode, type SettingDefinition, type ValueOf } from './definitions.js';
import { SETTING_RULES, SETTINGS, type SettingKey, type Settings } from './registry.js';

export { SettingValueError } from './definitions.js';
export type { SettingKey } from './registry.js';

/** The value type of setting `K`. */
export type SettingValue<K extends SettingKey> = ValueOf<Settings[K]>;

/** Who changes a setting: platform staff, by id. P0-10 decides who may act as one. */
export interface SettingActor {
  readonly type: 'platform';
  readonly id: string;
}

export interface SettingChange<K extends SettingKey> {
  readonly key: K;
  /** The new value, or null to clear this scope's value (reads fall through to the next scope). */
  readonly value: SettingValue<K> | null;
  readonly actor: SettingActor;
}

/** One version of a setting at one scope. `value` is as stored: null means cleared. */
export interface SettingVersion {
  readonly id: string;
  readonly key: string;
  readonly version: number;
  readonly value: unknown;
  readonly createdAt: Date;
}

export class UnknownSettingError extends Error {
  readonly code = 'unknown_setting';
  constructor() {
    super('not a registered setting');
    this.name = 'UnknownSettingError';
  }
}

export class SettingNotOverridableError extends Error {
  readonly code = 'setting_not_overridable';
  constructor(readonly key: string) {
    super(`setting ${key} has no per-business value`);
    this.name = 'SettingNotOverridableError';
  }
}

/** The change would break a rule over several settings (registry.ts, SETTING_RULES). */
export class SettingRuleError extends Error {
  readonly code = 'setting_rule';
  constructor(readonly rule: string) {
    super(`settings rule broken: ${rule}`);
    this.name = 'SettingRuleError';
  }
}

/** Another change to the same setting committed first. Retry the transaction. */
export class SettingConflictError extends Error {
  readonly code = 'setting_conflict';
  constructor(readonly key: string) {
    super(`setting ${key} was changed at the same time; retry`);
    this.name = 'SettingConflictError';
  }
}

type Reader = Pick<Database, 'select'>;

/** A database, or a transaction on one (the write then runs in a savepoint of it). */
export type PlatformWriter = Pick<Database, 'transaction'>;

function definitionOf(key: unknown): SettingDefinition {
  if (typeof key !== 'string' || !Object.hasOwn(SETTINGS, key)) throw new UnknownSettingError();
  return SETTINGS[key as SettingKey];
}

function checkActor(actor: SettingActor): void {
  if ((actor as { type: unknown }).type !== 'platform') {
    throw new TypeError('settings: only platform staff change a setting');
  }
  assertUuid(actor.id, 'settings: actor id');
}

/** A whole afterVersion of 0 or more and a whole limit of 1 to 1000. */
function pageOptions(options: { afterVersion?: number; limit?: number }) {
  const afterVersion = options.afterVersion ?? 0;
  const limit = options.limit ?? 100;
  if (!Number.isSafeInteger(afterVersion) || afterVersion < 0) {
    throw new TypeError('settings: afterVersion must be a whole number, 0 or more');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new TypeError('settings: limit must be a whole number from 1 to 1000');
  }
  return { afterVersion, limit };
}

/** The SQLSTATE and constraint of a database error, looking through Drizzle's wrapper. */
function pgError(e: unknown): { code?: string; constraint?: string } {
  for (let x: unknown = e; x instanceof Error; x = x.cause) {
    if ('code' in x && typeof x.code === 'string') {
      const constraint =
        'constraint' in x && typeof x.constraint === 'string' ? x.constraint : undefined;
      return { code: x.code, constraint };
    }
  }
  return {};
}

const VERSION_KEYS = new Set([
  'platform_settings_key_version_key',
  'business_settings_business_key_version_key',
]);

/** Runs an insert, turning a lost race for the next version into a SettingConflictError. */
async function inserting<T>(key: string, insert: () => Promise<T>): Promise<T> {
  try {
    return await insert();
  } catch (e) {
    const { code, constraint } = pgError(e);
    if (code === '23505' && constraint !== undefined && VERSION_KEYS.has(constraint)) {
      throw new SettingConflictError(key);
    }
    throw e;
  }
}

// A value is selected as its JSON text and parsed here once. Drizzle's jsonb column parses a string
// the driver has already parsed a second time, so a stored JSON string "800" would come back as the
// number 800 and pass a type check it should fail.
type Table = typeof platformSettings | typeof businessSettings;
const storedText = (t: Table) => sql<string | null>`${t.value}::text`;
const parsed = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

const versionColumns = (t: Table) => ({
  id: t.id,
  key: t.key,
  version: t.version,
  value: storedText(t),
  createdAt: t.createdAt,
});

const asVersion = (row: {
  id: string;
  key: string;
  version: number;
  value: string | null;
  createdAt: Date;
}): SettingVersion => ({ ...row, value: parsed(row.value) });

/** The platform value of `key` if one is set, else its default. */
async function platformValue(db: Reader, key: string, d: SettingDefinition): Promise<unknown> {
  const [row] = await db
    .select({ value: storedText(platformSettings) })
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .orderBy(desc(platformSettings.version))
    .limit(1);
  return row === undefined || row.value === null
    ? d.default
    : checkValue(key, d, parsed(row.value));
}

/**
 * The value of `key` for the context's business: its own value if the setting is overridable and
 * one is set, else the platform value, else the default.
 */
export async function readSetting<K extends SettingKey>(
  ctx: TenantContext,
  key: K,
): Promise<SettingValue<K>> {
  const d = definitionOf(key);
  if (d.overridable) {
    const [row] = await ctx.tx
      .select({ value: storedText(businessSettings) })
      .from(businessSettings)
      .where(and(eq(businessSettings.businessId, ctx.businessId), eq(businessSettings.key, key)))
      .orderBy(desc(businessSettings.version))
      .limit(1);
    if (row !== undefined && row.value !== null) {
      return checkValue(key, d, parsed(row.value)) as SettingValue<K>;
    }
  }
  return (await platformValue(ctx.tx, key, d)) as SettingValue<K>;
}

/** The platform value of `key` (no business: platform jobs), else its default. */
export async function readPlatformSetting<K extends SettingKey>(
  db: Reader,
  key: K,
): Promise<SettingValue<K>> {
  return (await platformValue(db, key, definitionOf(key))) as SettingValue<K>;
}

// All platform setting writes take this transaction-level advisory lock (the two-key form, so it
// cannot meet a one-key lock), so they run one at a time: no two writers take the same version, and
// a rule over several settings is checked against values no concurrent write can change.
const PLATFORM_WRITE_LOCK = sql`select pg_catalog.pg_advisory_xact_lock(20, 1)`;

const auditEntry = (
  actor: SettingActor,
  key: string,
  versionId: string,
  cleared: boolean,
): AuditEntry => ({
  actor: { type: actor.type, id: actor.id },
  action: cleared ? 'setting.clear' : 'setting.set',
  subject: { type: 'setting', id: versionId },
  meta: { field: settingCode(key) },
});

/**
 * Sets (or, with null, clears) the platform value of a setting: a new version, and its entry in
 * the platform audit log, in one transaction (the caller's, when `db` is one). Needs app_platform.
 */
export async function writePlatformSetting<K extends SettingKey>(
  db: PlatformWriter,
  change: SettingChange<K>,
): Promise<SettingVersion> {
  checkActor(change.actor);
  const key: string = change.key;
  const d = definitionOf(key);
  const value = change.value === null ? null : checkValue(key, d, change.value);
  return db.transaction(async (tx) => {
    await tx.execute(PLATFORM_WRITE_LOCK);
    for (const rule of SETTING_RULES) {
      if (!(rule.keys as readonly string[]).includes(key)) continue;
      const values = new Map<string, unknown>();
      for (const k of rule.keys) {
        values.set(
          k,
          k === key ? (value ?? d.default) : await platformValue(tx, k, definitionOf(k)),
        );
      }
      if (!rule.holds((k) => values.get(k))) throw new SettingRuleError(rule.description);
    }
    const [row] = await inserting(key, () =>
      tx
        .insert(platformSettings)
        .values({ key, value })
        .returning(versionColumns(platformSettings)),
    );
    if (row === undefined) throw new Error('writePlatformSetting: no row returned');
    await platformAudit(tx, auditEntry(change.actor, key, row.id, value === null));
    return asVersion(row);
  });
}

/**
 * Sets (or, with null, clears) the context business's own value of an overridable setting: a new
 * version, and its entry in the business's audit log as the last statement (ARCHITECTURE §12), in
 * the context's transaction.
 */
export async function writeBusinessSetting<K extends SettingKey>(
  ctx: TenantContext,
  change: SettingChange<K>,
): Promise<SettingVersion> {
  checkActor(change.actor);
  const key: string = change.key;
  const d = definitionOf(key);
  if (!d.overridable) throw new SettingNotOverridableError(key);
  const value = change.value === null ? null : checkValue(key, d, change.value);
  const [row] = await inserting(key, () =>
    ctx.tx
      .insert(businessSettings)
      .values({ businessId: ctx.businessId, key, value })
      .returning(versionColumns(businessSettings)),
  );
  if (row === undefined) throw new Error('writeBusinessSetting: no row returned');
  await audit(ctx, auditEntry(change.actor, key, row.id, value === null));
  return asVersion(row);
}

/** Every platform version of `key`, oldest first, `limit` (1 to 1000) at a time. */
export async function listPlatformSettingHistory(
  db: Reader,
  key: SettingKey,
  options: { afterVersion?: number; limit?: number } = {},
): Promise<SettingVersion[]> {
  definitionOf(key);
  const { afterVersion, limit } = pageOptions(options);
  const rows = await db
    .select(versionColumns(platformSettings))
    .from(platformSettings)
    .where(and(eq(platformSettings.key, key), gt(platformSettings.version, afterVersion)))
    .orderBy(asc(platformSettings.version))
    .limit(limit);
  return rows.map(asVersion);
}

/** Every version of the context business's own value of `key`, oldest first. */
export async function listBusinessSettingHistory(
  ctx: TenantContext,
  key: SettingKey,
  options: { afterVersion?: number; limit?: number } = {},
): Promise<SettingVersion[]> {
  definitionOf(key);
  const { afterVersion, limit } = pageOptions(options);
  const rows = await ctx.tx
    .select(versionColumns(businessSettings))
    .from(businessSettings)
    .where(
      and(
        eq(businessSettings.businessId, ctx.businessId),
        eq(businessSettings.key, key),
        gt(businessSettings.version, afterVersion),
      ),
    )
    .orderBy(asc(businessSettings.version))
    .limit(limit);
  return rows.map(asVersion);
}
