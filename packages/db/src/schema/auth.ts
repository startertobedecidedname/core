// Identity tables (ARCHITECTURE §1 Auth, ROADMAP P0-10): the accounts and sessions behind sign-in,
// read and written by Better Auth through packages/auth only. They are global: a person's account is
// not owned by any business. One account can be a customer and a member of several businesses
// (PRODUCT "Decision — one app"); the business side lives in `memberships`, under the tenant policy.
//
// The property names are the fields Better Auth expects (its Drizzle adapter maps them); the column
// names follow ours. packages/auth tests that every field Better Auth needs exists here.
//
// Collect the minimum (GUARDRAILS §3.1): sessions keep no IP address, user agent or other device
// data, and accounts keep no provider tokens (packages/auth clears them before every write).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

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
    check('users_email_lower', sql`${t.email} = lower(${t.email}) and length(${t.email}) <= 320`),
    check('users_name_length', sql`length(${t.name}) <= 200`),
  ],
);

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
  ],
);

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
    index('accounts_provider_account_idx').on(t.providerId, t.accountId),
    check(
      'accounts_no_secrets',
      sql`${t.accessToken} is null and ${t.refreshToken} is null and ${t.idToken} is null
          and ${t.password} is null`,
    ),
  ],
);

export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // For a magic link, a hash of the token (packages/auth stores tokens hashed), never the token.
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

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
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    aaguid: text('aaguid'),
  },
  (t) => [index('passkeys_user_id_idx').on(t.userId)],
);
