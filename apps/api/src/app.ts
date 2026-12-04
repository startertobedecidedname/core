// The Fastify app (ROADMAP P0-09): zod validation and serialisation, OpenAPI generation, request ids,
// the error model, rate-limit wiring, /health and /ready, and a webhook scope that hands handlers the
// raw body. buildApp() does no I/O of its own: startServer() wires the database and listens.
import { randomUUID } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import { API_VERSION, ErrorBody, HealthResponse, ReadyResponse } from '@platform/contracts';
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyLoggerOptions,
  type FastifyReply,
} from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import { clientErrorStatus, codeFor, errorBody, issuesFrom, RATE_LIMIT_ERROR } from './errors.js';
import { logSerializers } from './logging.js';

export type ReadinessCheck = () => Promise<void>;

export interface AppOptions {
  readonly config: Pick<Config, 'logLevel' | 'trustProxy'>;
  /** Named checks behind GET /ready. Each must settle within `readinessTimeoutMs`. */
  readonly readiness?: Readonly<Record<string, ReadinessCheck>>;
  readonly readinessTimeoutMs?: number;
  /** Registers webhook routes under /webhooks, where the body is the raw bytes (a Buffer). */
  readonly webhooks?: (scope: FastifyInstance) => void;
  /** The default limit for every webhook route, per client address. */
  readonly webhookRateLimit?: { readonly max: number; readonly timeWindow: number };
  /** Where log lines go (stdout by default). Tests capture them. */
  readonly logStream?: { write(line: string): void };
}

/** The default webhook limit: generous for a provider's retries, finite for anyone else. */
export const WEBHOOK_RATE_LIMIT = { max: 600, timeWindow: 60_000 } as const;

/** The largest request body accepted, in bytes. */
export const BODY_LIMIT = 1024 * 1024;

/**
 * How long a request may take to arrive in full, in ms. Without it, a client that sends its
 * headers or body slowly holds a connection open for ever.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

// Request ids are always the server's own: a caller-chosen id could forge or collide with another
// request's log lines. Tracing across services uses the trace context headers (P0-18).
function requestId(): string {
  return randomUUID();
}

function withTimeout(check: ReadinessCheck, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('readiness check timed out'));
    }, ms);
  });
  // Promise.resolve().then(): a check that throws synchronously fails like one that rejects.
  return Promise.race([Promise.resolve().then(check), timeout]).finally(() => {
    clearTimeout(timer);
  });
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: options.config.logLevel,
      // Fastify types the serializers for its default shapes; ours log less (see logging.ts).
      serializers: logSerializers as unknown as FastifyLoggerOptions['serializers'],
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
    trustProxy: options.config.trustProxy.length > 0 ? [...options.config.trustProxy] : false,
    bodyLimit: BODY_LIMIT,
    requestTimeout: REQUEST_TIMEOUT_MS,
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: requestId,
    // Errors raised before routing (a URL that cannot be decoded) use the error model too, and
    // never echo the URL.
    frameworkErrors: (_error, request, reply) => {
      void (reply as FastifyReply)
        .header('x-request-id', request.id)
        .status(400)
        .send(errorBody('invalid_request'));
    },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  // Typed unknown: a handler can throw anything, `undefined` and `null` included.
  app.setErrorHandler((error: unknown, request, reply) => {
    if (typeof error !== 'object' || error === null) {
      request.log.error({ thrown: error === null ? 'null' : typeof error }, 'request failed');
      return reply.status(500).send(errorBody('internal'));
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.status(400).send(
        errorBody('invalid_request', {
          issues: issuesFrom(error.validation, error.validationContext),
        }),
      );
    }
    // A client error status is trusted only from the framework, the rate limiter and the app's own
    // ApiError. Any other error (a provider SDK's, say, with its own statusCode) is a server fault.
    const status = clientErrorStatus(error);
    if (status === undefined) {
      request.log.error({ err: error }, 'request failed');
      return reply.status(500).send(errorBody('internal'));
    }
    return reply.status(status).send(errorBody(codeFor(error, status)));
  });

  app.setNotFoundHandler((_request, reply) => reply.status(404).send(errorBody('not_found')));

  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: { title: 'API', version: API_VERSION },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });

  // Routes opt in with `config: { rateLimit: { max, timeWindow } }` (GUARDRAILS §2.7: auth,
  // checkout, OTP and webhook routes). The count is per client address (req.ip, see TRUST_PROXY).
  await app.register(rateLimit, {
    global: false,
    // An IPv6 client is counted by its /64 (one host usually holds a whole /64), so it cannot
    // escape its limit by rotating addresses. Set explicitly so a change of the default shows.
    ipv6Subnet: 64,
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      ...errorBody('rate_limited'),
      [RATE_LIMIT_ERROR]: true,
    }),
  });

  const typed = app.withTypeProvider<ZodTypeProvider>();
  const checks = options.readiness ?? {};
  const timeoutMs = options.readinessTimeoutMs ?? 2000;

  typed.get(
    '/health',
    { schema: { summary: 'Liveness', response: { 200: HealthResponse } } },
    () => ({ status: 'ok' as const }),
  );

  typed.get(
    '/ready',
    { schema: { summary: 'Readiness', response: { 200: ReadyResponse, 503: ErrorBody } } },
    async (request, reply) => {
      const names = Object.keys(checks);
      const results = await Promise.allSettled(
        names.map((name) => withTimeout(checks[name] as ReadinessCheck, timeoutMs)),
      );
      const status: Record<string, 'ok' | 'failed'> = {};
      names.forEach((name, i) => {
        const r = results[i];
        status[name] = r?.status === 'fulfilled' ? 'ok' : 'failed';
        if (r?.status === 'rejected') request.log.warn({ check: name }, 'readiness check failed');
      });
      if (Object.values(status).every((s) => s === 'ok')) {
        return reply.status(200).send({ status: 'ready', checks: status as Record<string, 'ok'> });
      }
      return reply.status(503).send(errorBody('not_ready', { checks: status }));
    },
  );

  await app.register(
    (scope, _opts, done) => {
      // Signatures are verified on the exact bytes received (GUARDRAILS §2.5), so nothing here is
      // parsed: every content type arrives as a Buffer.
      // GUARDRAILS §2.7: webhook routes are rate-limited by default, per client address.
      scope.addHook('onRequest', scope.rateLimit(options.webhookRateLimit ?? WEBHOOK_RATE_LIMIT));
      // The scope's limiter runs first and marks the request as counted, so a route's own
      // `config.rateLimit` would be skipped in silence. Refuse it instead (webhookRateLimit sets the
      // limit for every webhook route).
      scope.addHook('onRoute', (route) => {
        if (route.config && 'rateLimit' in route.config) {
          throw new Error(
            `webhook route ${route.url}: set the limit with webhookRateLimit, not config.rateLimit`,
          );
        }
      });
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, next) => {
        next(null, body);
      });
      // A request with no body and no content type skips the parsers: hand over empty bytes, so a
      // handler always gets a Buffer.
      scope.addHook('preValidation', (request, _reply, next) => {
        request.body ??= Buffer.alloc(0);
        next();
      });
      try {
        options.webhooks?.(scope);
        done();
      } catch (error) {
        done(error as Error); // a route refused at registration fails the boot
      }
    },
    { prefix: '/webhooks' },
  );

  return app;
}
