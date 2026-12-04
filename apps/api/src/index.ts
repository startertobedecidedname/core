// Fastify HTTP API, which also serves webhooks.
export { buildApp, BODY_LIMIT, type AppOptions, type ReadinessCheck } from './app.js';
export {
  assertBootable,
  bootGuardViolations,
  ConfigError,
  loadConfig,
  type Config,
} from './config.js';
export { contractBreaks, contractProblems, generateOpenApi } from './openapi.js';
export { startServer, type RunningServer } from './server.js';
