// zod request and response schemas shared by the API and its clients. The generated OpenAPI
// document is committed as openapi.json in this package (written by `pnpm --filter @platform/api
// openapi:write`, checked in CI).
export * from './errors.js';
export * from './health.js';

/**
 * The API contract version (`info.version` in openapi.json). A breaking change to the contract needs
 * a new major version (docs/CI.md, API contract).
 */
export const API_VERSION = '0.1.0';
