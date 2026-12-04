// The API process entry point: boots the server from the environment and closes it on a signal,
// within a deadline.
import { startServer } from './server.js';
import { closeWithin, SHUTDOWN_DEADLINE_MS } from './shutdown.js';

const server = await startServer(process.env);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void closeWithin(() => server.close(), SHUTDOWN_DEADLINE_MS).then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
