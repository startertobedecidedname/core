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

/** Where each invalid field is and which rule it broke. The value and the message are dropped. */
export function issuesFrom(
  validation: readonly FastifySchemaValidationError[],
  context: string | undefined,
): ValidationIssue[] {
  const where = CONTEXTS.has(context as ValidationIssue['in'])
    ? (context as ValidationIssue['in'])
    : 'body';
  return validation.map((v) => ({ in: where, path: v.instancePath || '/', rule: v.keyword }));
}

/** The error code for a 4xx status that Fastify or a plugin raised. */
export function statusToCode(status: number): ErrorCode {
  switch (status) {
    case 404:
      return 'not_found';
    case 405:
      return 'method_not_allowed';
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
