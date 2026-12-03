// Liveness and readiness (ROADMAP P0-09).
import { z } from 'zod';

/** `GET /health`: the process is up. Never touches dependencies. */
export const HealthResponse = z.object({ status: z.literal('ok') }).meta({ id: 'Health' });

/** `GET /ready`: every readiness check passed. A failed check answers 503 with the error model. */
export const ReadyResponse = z
  .object({
    status: z.literal('ready'),
    checks: z.record(z.string(), z.literal('ok')),
  })
  .meta({ id: 'Ready' });

export type HealthResponse = z.infer<typeof HealthResponse>;
export type ReadyResponse = z.infer<typeof ReadyResponse>;
