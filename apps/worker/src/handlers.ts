// Every queue's handler (ARCHITECTURE §11). The map is typed against the registry, so a queue added
// to QUEUES without a handler here does not compile, and the queue-handler census checks the same
// thing in the source. A handler is idempotent: a job may run again after a crash or a timeout.
import { recordHeartbeat, type Handlers } from '@platform/jobs';
import type pg from 'pg';

export interface HandlerDeps {
  /** app_platform. */
  readonly platformDb: Pick<pg.Pool, 'query'>;
}

export function createHandlers(deps: HandlerDeps): Handlers {
  return {
    heartbeat: () => recordHeartbeat(deps.platformDb),
  } satisfies Handlers;
}
