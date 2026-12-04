// The scheduler heartbeat (ARCHITECTURE §11, "Health"). A schedule enqueues `platform.heartbeat`
// every minute, and its handler records the database's time in `worker_heartbeats`. So a fresh
// beat proves the whole chain: the scheduler sent the job, a worker fetched it, and the handler ran.
// `/ready` fails when there is no beat yet (never started) or the last one is too old (stalled).
//
// Both sides use the database's clock (`now()`), never the app's, so clock drift between the API
// and worker hosts cannot make a fresh beat look stale (ARCHITECTURE §5).
import type pg from 'pg';

export const SCHEDULER_HEARTBEAT = 'scheduler';

/**
 * How old the last beat may be: three missed one-minute beats. A deploy that restarts the worker
 * stays within it; a worker or scheduler down for longer takes the API out of readiness.
 */
export const DEFAULT_MAX_HEARTBEAT_AGE_SECONDS = 180;

type Queryable = Pick<pg.Pool, 'query'>;

/** Records a beat now (the database's time). The worker's heartbeat handler calls this. */
export async function recordHeartbeat(db: Queryable, name = SCHEDULER_HEARTBEAT): Promise<void> {
  await db.query(
    `insert into worker_heartbeats (name, beat_at) values ($1, now())
     on conflict (name) do update set beat_at = excluded.beat_at`,
    [name],
  );
}

export type SchedulerState =
  | { readonly status: 'ok'; readonly ageSeconds: number }
  | { readonly status: 'never' }
  | { readonly status: 'stalled'; readonly ageSeconds: number };

/** The scheduler's state from its last beat. */
export async function schedulerState(
  db: Queryable,
  maxAgeSeconds = DEFAULT_MAX_HEARTBEAT_AGE_SECONDS,
): Promise<SchedulerState> {
  const { rows } = await db.query<{ age: number }>(
    `select extract(epoch from now() - beat_at)::float8 as age
     from worker_heartbeats where name = $1`,
    [SCHEDULER_HEARTBEAT],
  );
  const age = rows[0]?.age;
  if (age === undefined) return { status: 'never' };
  const ageSeconds = Math.max(0, Math.floor(age));
  return ageSeconds <= maxAgeSeconds
    ? { status: 'ok', ageSeconds }
    : { status: 'stalled', ageSeconds };
}

export class SchedulerNotReadyError extends Error {
  constructor(readonly state: Exclude<SchedulerState, { status: 'ok' }>) {
    super(
      state.status === 'never'
        ? 'the job scheduler has never reported a heartbeat'
        : `the job scheduler's last heartbeat is ${String(state.ageSeconds)} s old`,
    );
    this.name = 'SchedulerNotReadyError';
  }
}

/** A readiness check for `/ready`: resolves when the scheduler is beating, throws otherwise. */
export function schedulerReadiness(
  db: Queryable,
  maxAgeSeconds = DEFAULT_MAX_HEARTBEAT_AGE_SECONDS,
): () => Promise<void> {
  return async () => {
    const state = await schedulerState(db, maxAgeSeconds);
    if (state.status !== 'ok') throw new SchedulerNotReadyError(state);
  };
}
