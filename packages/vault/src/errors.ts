// Every error the vault throws. Messages are fixed text per code: they never carry a secret, a data
// key, a KEK, a ciphertext or a wrapped key (vault.db.test.ts, "puts no secret material in any
// error it throws"), and a cause is attached only where it cannot hold any of these (a database
// error from the audit write).

export type VaultErrorCode =
  /** An argument is malformed (a code, an id, a secret that is empty or too long). */
  | 'invalid_input'
  /** The (caller, provider, purpose) triple is not on the vault's allow-list. */
  | 'forbidden'
  /** No secret is stored for this business, provider and purpose. */
  | 'not_found'
  /** Another writer stored the same secret at the same time; retry. */
  | 'conflict'
  /** The secret could not be opened: wrong AAD, a tampered byte, or the wrong data key. */
  | 'decrypt_failed'
  /** The key provider refused or failed (KMS error, unknown KEK, wrong key in the answer). */
  | 'key_provider_failed'
  /** The audit entry for a decrypt could not be written, so nothing was decrypted. */
  | 'audit_failed'
  /** The adapter's result or error contained the secret, so it was withheld. */
  | 'secret_leak'
  /** A development key provider was asked to run outside development and test. */
  | 'dev_provider_refused';

const MESSAGES: Readonly<Record<VaultErrorCode, string>> = {
  invalid_input: 'vault: invalid input',
  forbidden: 'vault: this caller may not use this secret (not on the allow-list)',
  not_found: 'vault: no such secret',
  conflict: 'vault: the secret was changed at the same time; retry',
  decrypt_failed: 'vault: the secret could not be decrypted',
  key_provider_failed: 'vault: the key provider failed',
  audit_failed: 'vault: the decrypt could not be audited, so nothing was decrypted',
  secret_leak: 'vault: the adapter returned or threw the secret; withheld',
  dev_provider_refused:
    'vault: the development key provider runs only when NODE_ENV is development or test',
};

export class VaultError extends Error {
  /**
   * @param detail A fixed, non-secret word that narrows the code (a field name, a KMS error name).
   * @param cause Only an error that cannot hold secret material.
   */
  constructor(
    readonly code: VaultErrorCode,
    readonly detail?: string,
    cause?: unknown,
  ) {
    super(
      detail === undefined ? MESSAGES[code] : `${MESSAGES[code]} (${detail})`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'VaultError';
  }
}
