// The API process entry point: boots the server from the environment and closes it on a signal.
import { startServer } from './server.js';

const server = await startServer(process.env);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}
