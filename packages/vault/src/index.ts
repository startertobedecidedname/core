// The credentials vault (ARCHITECTURE §8): envelope encryption (AES-256-GCM, a fresh data key per
// secret, AAD `business_id|provider|purpose|version`), the KeyProvider interface with its AWS KMS
// and development implementations, the caller allow-list, audited decrypts and KEK rotation.
//
// Decryption is not exported: a secret is opened only inside Vault.use(), for one adapter call.
// The vault-boundary census keeps every other module out of this package's internals.
export {
  AwsKmsKeyProvider,
  createAwsKmsKeyProvider,
  type AwsKmsKeyProviderOptions,
  type CreateAwsKmsKeyProviderOptions,
  type KmsClient,
} from './aws-kms-key-provider.js';
export { DevKeyProvider, type DevKeyProviderOptions } from './dev-key-provider.js';
export { VaultError, type VaultErrorCode } from './errors.js';
export type { KeyContext, KeyProvider, WrappedKey } from './key-provider.js';
export {
  createVault,
  SHOW_LAST4_FROM,
  type RotateOptions,
  type RotateResult,
  type SecretInfo,
  type SecretRequest,
  type Vault,
  type VaultAccess,
  type VaultActor,
  type VaultOptions,
} from './vault.js';
