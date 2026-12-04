// The worker process entry point (same image as the API, a different entrypoint): boots from the
// environment and, on a signal, stops taking jobs, lets running ones finish, and exits.
import type { WorkerSignals } from '@platform/jobs';
import { loadWorkerConfig } from './config.js';
import { startWorker } from './worker.js';

/** How long running jobs may take to finish on shutdown before the process exits anyway. */
const SHUTDOWN_DEADLINE_MS = 30_000;

// One JSON line per failure on stderr: the error's name and message, never job data.
function report(error: Error): void {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', source: 'worker', name: error.name, message: error.message })}\n`,
  );
}

// One JSON line per signals report: counts and ages only, for alerts to read.
function signals(s: WorkerSignals): void {
  process.stdout.write(
    `${JSON.stringify({
      level: 'info',
      source: 'worker',
      event: 'signals',
      outboxPending: s.outbox.pending,
      outboxOldestAgeSeconds: s.outbox.oldestAgeSeconds,
      outboxHeld: s.heldSinceLastReport,
      deadLetters: s.deadLetters,
    })}\n`,
  );
}

const worker = await startWorker(loadWorkerConfig(process.env), { report, signals });
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    const deadline = setTimeout(() => process.exit(1), SHUTDOWN_DEADLINE_MS + 5_000);
    void worker.stop(SHUTDOWN_DEADLINE_MS).then(
      () => {
        clearTimeout(deadline);
        process.exit(0);
      },
      (error: unknown) => {
        report(error instanceof Error ? error : new Error(String(error)));
        process.exit(1);
      },
    );
  });
}
