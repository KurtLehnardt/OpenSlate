import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { perfBudget } from './lib/testing/perf-budget'

// Tests live under lib/, hooks/, components/, modules/ and theme/ (never app/: expo-router treats every file there as a route).
// integration/ (the whole app on node:sqlite under jsdom) is a separate project: integration/vitest.config.ts.
export default defineConfig({
  resolve: {
    // Repos import lib/utils (generateId), which imports the RN polyfill.
    alias: {
      'react-native-get-random-values': resolve(import.meta.dirname, 'lib/db/testing/rn-random-values-stub.ts'),
    },
  },
  test: {
    environment: 'node',
    // Fails a test that leaves a real timer pending (a leaked timer is what crashed `main` once with every test green).
    setupFiles: ['./lib/testing/leak-guard.ts'],
    // Vitest's own 5 s default is written for a laptop. The heaviest single tests take 1.5 to 3 s there and a shared CI runner
    // is about 4x slower (a test timed out at 5 s in CI run 51376945408), so the default follows PERF_BUDGET_SCALE and a test
    // known to be heavy also names its own limit (`{ timeout }` or a third argument).
    testTimeout: perfBudget(10_000),
    hookTimeout: perfBudget(10_000),
    include: [
      'lib/**/*.test.{ts,tsx}',
      'hooks/**/*.test.{ts,tsx}',
      'components/**/*.test.{ts,tsx}',
      'theme/**/*.test.{ts,tsx}',
      'modules/**/*.test.{ts,tsx}',
    ],
  },
})
