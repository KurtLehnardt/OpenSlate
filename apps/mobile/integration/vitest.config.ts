import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Journeys format dates in the household zone and the process zone alike; pin both. Set before the
// workers start, so every worker inherits it.
process.env.TZ = 'America/New_York'

const mobile = resolve(import.meta.dirname, '..')

/**
 * The integration project: the real app (app/_layout.tsx, the routes, repositories, the change
 * bus, hooks and the QueryClient) on a real SQLite database under jsdom. Run it with
 * `pnpm --filter @skylite/mobile test:integration`; integration/README.md explains how to write a journey.
 *
 * Kept apart from vitest.config.ts so the unit suite is unchanged and CI can run both in parallel.
 */
export default defineConfig({
  root: mobile,
  resolve: {
    alias: {
      // Repos import lib/utils (generateId), which imports the RN polyfill (as in vitest.config.ts).
      'react-native-get-random-values': resolve(mobile, 'lib/db/testing/rn-random-values-stub.ts'),
    },
    // One React: react-query has its own nested copy under pnpm's hoisted layout.
    dedupe: ['react', 'react-dom'],
  },
  test: {
    // jsdom globals, but Vite's server (ssr) module graph, so node:sqlite and other Node built-ins load.
    environment: resolve(mobile, 'integration/env/jsdom-ssr.ts'),
    include: ['integration/**/*.test.{ts,tsx}'],
    setupFiles: [resolve(mobile, 'integration/setup.ts')],
    server: { deps: { inline: ['@tanstack/react-query'] } },
    // A journey mounts the whole app; its first import transforms the app's module graph.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
