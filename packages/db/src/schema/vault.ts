// The credentials vault's table (ARCHITECTURE §8, GUARDRAILS §2.2). Each row is one business
// secret (a pasted provider key, an OAuth token, a webhook signing secret), sealed by
// packages/vault with envelope encryption: AES-256-GCM under a fresh data key, and the data key
// wrapped by a key-encryption key (KEK) held by the key provider (a cloud KMS). Nothing here can be
// read without the key provider; only packages/vault seals and opens these columns.
//
// The migration adds what replay cannot see: FORCE RLS and the grants (app_user may read, add,
// replace a secret in place and re-wrap it; it may not delete a row, change its business,
// provider or purpose, or write its id or times), and the trigger that moves a row forward only
// (a replacement takes the next version, a re-wrap keeps it; the database sets the times).
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses, tenantPolicy } from './tenancy.js';

/** Raw bytes (Postgres `bytea`, a Node Buffer in the app). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const vaultSecrets = pgTable(
  'vault_secrets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    /** Whose secret it is: a provider code, such as `stripe`. Part of the AAD. */
    provider: text('provider').notNull(),
    /** What it is for: a purpose code, such as `api_key` or `webhook_secret`. Part of the AAD. */
    purpose: text('purpose').notNull(),
    /** The AES-256-GCM ciphertext of the secret, followed by the 16-byte authentication tag. */
    ciphertext: bytea('ciphertext').notNull(),
    /** The 96-bit GCM nonce, random for every encryption. */
    nonce: bytea('nonce').notNull(),
    /** The data key, wrapped (encrypted) by the key provider under the KEK `kek_id`. */
    wrappedKey: bytea('wrapped_key').notNull(),
    /** The KEK that wrapped `wrapped_key` (a KMS key ARN, or a `dev:` key in development). */
    kekId: text('kek_id').notNull(),
    /** 1 for the first secret stored for this provider and purpose, +1 at each replacement. */
    version: integer('version').notNull(),
    /** The secret's last 4 characters, for display (PRODUCT: "only the last 4 are visible"). */
    last4: text('last4'),
    /** When this version of the secret was stored. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the data key was last re-wrapped under a new KEK (rotation); null until then. */
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  },
  (t) => [
    // One live secret per business, provider and purpose. Also the tenant index (business_id first).
    unique('vault_secrets_business_provider_purpose_key').on(t.businessId, t.provider, t.purpose),
    check('vault_secrets_provider_check', sql`${t.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    check('vault_secrets_purpose_check', sql`${t.purpose} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    // At least one byte of secret plus the 16-byte tag; at most 16 KiB of secret.
    check(
      'vault_secrets_ciphertext_check',
      sql`octet_length(${t.ciphertext}) between 17 and 16400`,
    ),
    check('vault_secrets_nonce_check', sql`octet_length(${t.nonce}) = 12`),
    check('vault_secrets_wrapped_key_check', sql`octet_length(${t.wrappedKey}) between 1 and 6144`),
    check('vault_secrets_kek_id_check', sql`char_length(${t.kekId}) between 1 and 2048`),
    check('vault_secrets_version_check', sql`${t.version} >= 1`),
    check(
      'vault_secrets_last4_check',
      sql`${t.last4} is null or char_length(${t.last4}) between 1 and 4`,
    ),
    tenantPolicy('business_id'),
  ],
).enableRLS();
