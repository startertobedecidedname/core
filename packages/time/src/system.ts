// @platform/time/system: the real clock. Only an app entrypoint imports this and injects it; lint
// refuses the import in packages (ARCHITECTURE §5).
import type { Clock } from './clock.js';
import { Temporal } from './temporal.js';

export const systemClock: Clock = {
  now: () => Temporal.Now.instant(),
};
