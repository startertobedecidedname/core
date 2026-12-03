// The API error model (ROADMAP P0-09): every error response is `{ code, message, details? }`.
// - `code` is stable and machine-readable.
// - `message` is an i18n message key (`error.<code>`), never prose: clients translate it.
// - `details` is optional, structured and never echoes request values (they may be personal data).
import { z } from 'zod';

export const ERROR_CODES = [
  'invalid_request',
  'not_found',
  'method_not_allowed',
  'payload_too_large',
  'unsupported_media_type',
  'rate_limited',
  'not_ready',
  'internal',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** The i18n message key for an error code. */
export function errorMessageKey(code: ErrorCode): `error.${ErrorCode}` {
  return `error.${code}`;
}

/** One invalid field: where it is and which rule it broke. Never the value itself. */
export const ValidationIssue = z.object({
  in: z.enum(['body', 'querystring', 'params', 'headers']),
  path: z.string(),
  rule: z.string(),
});

export const ErrorBody = z
  .object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
  })
  .meta({ id: 'Error' });

export type ErrorBody = z.infer<typeof ErrorBody>;
export type ValidationIssue = z.infer<typeof ValidationIssue>;
