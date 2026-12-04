// The worker process entry point (same image as the API, a different entrypoint): boots from the
// environment and, on a signal, stops taking jobs, lets running ones finish, and exits.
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

const worker = await startWorker(loadWorkerConfig(process.env), { report });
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
