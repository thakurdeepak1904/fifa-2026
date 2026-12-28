import { defineConfig } from 'vitest/config';

// Long-running stress suite: `npm run test:stress`. Not part of `npm test`.
// Scale with env vars, e.g. STRESS_MATCHES=400 STRESS_TOURNAMENTS=1000 npm run test:stress
export default defineConfig({
  test: {
    include: ['tests/stress/**/*.stress.{ts,tsx}'],
    testTimeout: 30 * 60 * 1000,
    hookTimeout: 60 * 1000,
    pool: 'forks',
    // --expose-gc lets the memory checks force a collection before measuring the heap.
    execArgv: ['--expose-gc'],
    // Print the STRESS result lines even when every test passes.
    silent: false,
  },
});
