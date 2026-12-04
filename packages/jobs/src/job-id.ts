// Job ids derived from the job's key (RFC 9562 UUID version 5), so enqueueing the same job twice
// writes one row: the second insert hits the primary key and pg-boss skips it (ON CONFLICT DO
// NOTHING). That is what makes every enqueue idempotent (ARCHITECTURE §11, "keyed").
import { createHash } from 'node:crypto';

/** This platform's UUIDv5 namespace for job ids (a random UUID, fixed forever). */
const JOB_NAMESPACE = 'f3a9c3e2-5d0b-4c71-9b0e-6a2f7d1c8e45';

// Keys are codes and ids, never personal data: `order:<uuid>:accepted`, `2026-12`.
const KEY = /^[A-Za-z0-9_.:-]{1,200}$/;

export function assertJobKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY.test(key)) {
    throw new TypeError('job key: 1 to 200 of letters, digits, and _ . : -');
  }
  return key;
}

/** RFC 9562 §5.5. Exported for its test vector; use jobId(). */
export function uuidV5(namespace: string, name: string): string {
  const ns = Buffer.from(namespace.replaceAll('-', ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name, 'utf8').digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50; // version 5
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The id of the job `key` in `queue`, for `businessId` (or the platform, `null`). The business is
 * part of the id, so two businesses' jobs never collide, whatever their keys.
 */
export function jobId(queue: string, businessId: string | null, key: string): string {
  return uuidV5(JOB_NAMESPACE, [queue, businessId ?? 'platform', assertJobKey(key)].join('\n'));
}
