// Log serializers (ARCHITECTURE §12): an allow-list. A request is logged by its method and route
// pattern only (a URL can carry tokens and personal data in its path or query), a response by its
// status, and an error by its type, code and stack frames, never its message, which can quote data.
import type { FastifyError, FastifyRequest } from 'fastify';

function stackFrames(stack: unknown): string[] | undefined {
  if (typeof stack !== 'string') return undefined;
  return stack
    .split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .map((line) => line.trim());
}

export const logSerializers = {
  req(request: FastifyRequest) {
    return { method: request.method, route: request.routeOptions.url ?? '(unmatched)' };
  },
  res(reply: { statusCode: number }) {
    return { statusCode: reply.statusCode };
  },
  err(error: FastifyError) {
    const e = error as Partial<FastifyError>;
    return {
      type: typeof e.name === 'string' ? e.name : 'Error',
      code: typeof e.code === 'string' ? e.code : undefined,
      statusCode: typeof e.statusCode === 'number' ? e.statusCode : undefined,
      stack: stackFrames(error.stack),
    };
  },
};
