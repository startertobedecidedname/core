// Scheduled jobs (ARCHITECTURE §11). Each entry is a producer of its queue: the scheduler sends one
// job per occurrence, once across every worker. Cron expressions are read in UTC (pg-boss's
// default). Business-zone schedules (billing close at each business's anchor) are per business
// and come with their items; they never use a zone literal here.
import { QUEUES, type QueueDefinition } from './queues.js';

export interface Schedule {
  readonly queue: QueueDefinition<string, unknown, 'platform'>;
  /** Five fields (minute precision), or six with seconds when `secondPrecision` is set. */
  readonly cron: string;
  readonly secondPrecision?: boolean;
}

export const SCHEDULES: readonly Schedule[] = Object.freeze([
  // Every minute: the heartbeat /ready reads (heartbeat.ts).
  { queue: QUEUES.heartbeat, cron: '* * * * *' },
]);

/** A schedule to remove: one a past release registered and no release lists any more. */
export interface RetiredSchedule {
  readonly queue: string;
  /** pg-boss's schedule key; '' (the default) for every schedule in SCHEDULES. */
  readonly key?: string;
}

/**
 * Schedules removed at every worker start. A schedule leaves SCHEDULES first; once no running
 * release lists it, it is added here. Workers never remove a schedule they merely do not list.
 */
export const RETIRED_SCHEDULES: readonly RetiredSchedule[] = Object.freeze([]);
