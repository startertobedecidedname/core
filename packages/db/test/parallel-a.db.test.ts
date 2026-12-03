import { describe } from 'vitest';
import { useTestDatabase } from '../src/testing/index.js';
import { parallelProbe } from './parallel-probe.js';

const testDb = useTestDatabase();

describe('parallel isolation (a)', () => {
  parallelProbe(testDb, 'a');
});
