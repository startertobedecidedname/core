// Identity tables (ARCHITECTURE §1 Auth, ROADMAP P0-10): the accounts and sessions behind sign-in,
// read and written by Better Auth through packages/auth, as the app_auth role: the only role with
// grants on them (migration 0006). They are global: a person's account is not owned by any business.
// One account can be a customer and a member of several businesses (PRODUCT "Decision — one app");
// the business side lives in `memberships`, under the tenant policy.
//
// The property names are the fields Better Auth expects (its Drizzle adapter maps them); the column
// names follow ours. P0-10 part 2 (sign-in) must add a test that every field Better Auth needs exists
// here.
//
// Collect the minimum (GUARDRAILS §3.1), enforced by check constraints: sessions keep no IP address
// or user agent, accounts keep no provider tokens or passwords, and users keep no profile image.
// Better Auth writes some of these by default, so P0-10 part 2 must clear them before every write
// (until it does, such a write fails closed). The passkey fields are what WebAuthn needs to verify a
// sign-in (the authenticator's AAGUID, transports and device type come with the credential).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Row-level security on an identity table: one policy, for app_auth only. The grants already keep
 * every other role out; with RLS forced too, a grant made by mistake (or by infrastructure) still
 * shows another role no row.
 */
const appAuthOnly = (table: string) =>
  pgPolicy(`${table}_app_auth`, {
    as: 'permissive',
    for: 'all',
    to: 'app_auth',
    using: sql`true`,
    withCheck: sql`true`,
  });

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Optional for us (a magic-link sign-up has none); Better Auth requires the field.
    name: text('name').notNull().default(''),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    ...timestamps,
  },
  (t) => [
    // Better Auth stores emails lower-cased; anything else would allow two accounts per address.
    // One form per address: trimmed, NFC, lower-case, one `@`. lower() is judged under the ICU root
    // collation, so a capital outside ASCII is refused whatever the database's own collation (under
    // C, lower() would change ASCII only). packages/auth normalises the same way before every write
    // (P0-10 part 2).
    check(
      'users_email_normal',
      sql`${t.email} = lower(normalize(btrim(${t.email}), NFC) collate "und-x-icu") and length(${t.email}) <= 320
          and ${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+$'`,
    ),
    check('users_no_image', sql`${t.image} is null`),
    check('users_name_length', sql`length(${t.name}) <= 200`),
    appAuthOnly('users'),
  ],
).enableRLS();

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // The session token; Better Auth signs it into the session cookie.
    token: text('token').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // Always null: no device data is kept (checked in the database).
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    check('sessions_no_device_data', sql`${t.ipAddress} is null and ${t.userAgent} is null`),
    appAuthOnly('sessions'),
  ],
).enableRLS();

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // The provider's id for the person (`sub` for Google and Apple), or the user id for magic links.
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Always null: provider tokens are not needed after sign-in, so none is kept, and passwords
    // are not a sign-in method (checked in the database).
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    ...timestamps,
  },
  (t) => [
    index('accounts_user_id_idx').on(t.userId),
    // One provider identity signs in to one account only.
    uniqueIndex('accounts_provider_account_key').on(t.providerId, t.accountId),
    check(
      'accounts_no_secrets',
      sql`${t.accessToken} is null and ${t.refreshToken} is null and ${t.idToken} is null
          and ${t.password} is null`,
    ),
    appAuthOnly('accounts'),
  ],
).enableRLS();

export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // For a magic link, P0-10 part 2 must store a hash of the token (Better Auth's default is the
    // token itself), with a test that a raw token is refused; nothing here enforces it yet.
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier), appAuthOnly('verifications')],
).enableRLS();

export const passkeys = pgTable(
  'passkeys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull().unique(),
    // WebAuthn's signature counter: an unsigned 32-bit number.
    counter: bigint('counter', { mode: 'number' }).notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    aaguid: text('aaguid'),
  },
  (t) => [
    index('passkeys_user_id_idx').on(t.userId),
    check('passkeys_counter_check', sql`${t.counter} >= 0 and ${t.counter} <= 4294967295`),
    appAuthOnly('passkeys'),
  ],
).enableRLS();
