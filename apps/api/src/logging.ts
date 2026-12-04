// Log serializers (ARCHITECTURE §12): an allow-list. A request is logged by its method and route
// pattern only (a URL can carry tokens and personal data in its path or query), a response by its
// status, and an error by its type, code and stack frames, never its message, which can quote data.
import type { FastifyError, FastifyRequest } from 'fastify';

/**
 * The stack's frames only. A stack starts with the error's message, and a message can span lines
 * that look like frames, so the stack is cut after the message's exact text first. If the message
 * cannot be found in the stack, no frames are logged (fail closed).
 */
function stackFrames(stack: unknown, message: unknown): string[] | undefined {
  if (typeof stack !== 'string') return undefined;
  const text = typeof message === 'string' ? message : '';
  const at = stack.indexOf(text);
  if (at === -1) return undefined;
  return stack
    .slice(at + text.length)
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
      stack: stackFrames(error.stack, e.message),
    };
  },
};
