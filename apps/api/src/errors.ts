// The error model (packages/contracts/src/errors.ts): every error response is
// `{ code, message: 'error.<code>', details? }`, and details never carry request values.
import {
  errorMessageKey,
  type ErrorBody,
  type ErrorCode,
  type ValidationIssue,
} from '@platform/contracts';
import type { FastifySchemaValidationError } from 'fastify';

export function errorBody(code: ErrorCode, details?: unknown): ErrorBody {
  const body: ErrorBody = { code, message: errorMessageKey(code) };
  return details === undefined ? body : { ...body, details };
}

const CONTEXTS = new Set<ValidationIssue['in']>(['body', 'querystring', 'params', 'headers']);

// A path segment is shown only if it is a schema-like field name or an array index. Anything else
// is a key the client chose (a record key, which could be an email address) and shows as `*`.
const SAFE_SEGMENT = /^([A-Za-z_][A-Za-z0-9_]{0,63}|[0-9]{1,9})$/;

function safePath(instancePath: string): string {
  const segments = instancePath.split('/').slice(1);
  if (segments.length === 0) return '/';
  return `/${segments.map((s) => (SAFE_SEGMENT.test(s) ? s : '*')).join('/')}`;
}

/** Where each invalid field is and which rule it broke. The value and the message are dropped. */
export function issuesFrom(
  validation: readonly FastifySchemaValidationError[],
  context: string | undefined,
): ValidationIssue[] {
  const where = CONTEXTS.has(context as ValidationIssue['in'])
    ? (context as ValidationIssue['in'])
    : 'body';
  return validation.map((v) => ({ in: where, path: safePath(v.instancePath), rule: v.keyword }));
}

/**
 * An error the app raises on purpose, with its code and a 4xx status. Route code throws this (or
 * replies with errorBody) instead of setting statusCode on an arbitrary error.
 */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly code: ErrorCode,
    readonly statusCode: number,
  ) {
    super(code);
  }
}

/** Marks the rate limiter's own error (app.ts), so no other error can claim to be it. */
export const RATE_LIMIT_ERROR: unique symbol = Symbol('rate limit error');

/**
 * The 4xx status to answer with, if `error` may set one: Fastify's own errors (codes FST_*), the
 * rate limiter's (marked with RATE_LIMIT_ERROR) and ApiError. Undefined means a server fault (500),
 * as does anything thrown that is not an object (`throw undefined`, a bare `Promise.reject()`).
 */
export function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { statusCode: status, code } = error as { statusCode?: unknown; code?: unknown };
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 499) {
    return undefined;
  }
  const trusted =
    error instanceof ApiError ||
    (RATE_LIMIT_ERROR in error && error[RATE_LIMIT_ERROR] === true) ||
    (typeof code === 'string' && code.startsWith('FST_'));
  return trusted ? status : undefined;
}

/** The error code to send with a trusted client error. */
export function codeFor(error: unknown, status: number): ErrorCode {
  return error instanceof ApiError ? error.code : statusToCode(status);
}

/** The error code for a 4xx status that Fastify or a plugin raised. */
export function statusToCode(status: number): ErrorCode {
  switch (status) {
    case 404:
      return 'not_found';
    case 413:
      return 'payload_too_large';
    case 415:
      return 'unsupported_media_type';
    case 429:
      return 'rate_limited';
    default:
      return 'invalid_request';
  }
}
