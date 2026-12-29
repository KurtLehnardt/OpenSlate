import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vitest/config'

// Journeys format dates in the household zone and the process zone alike; pin both. Set before the
// workers start, so every worker inherits it.
process.env.TZ = 'America/New_York'

const mobile = resolve(import.meta.dirname, '..')

/**
 * The app loads its development-only demo household with require() behind __DEV__, so that Metro leaves it out of a
 * release. Node's own require() cannot load a .tsx file, so these calls become imports here, in the app's module graph.
 */
const demoRequires: Plugin = {
  name: 'demo-requires',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(mobile) || id.includes('/node_modules/') || !/\brequire\('\.[^']*\/demo\//.test(code)) return
    const imports: string[] = []
    const body = code.replace(/\brequire\(('\.[^']*\/demo\/[^']+')\)/g, (_call, path: string) => `__demo${imports.push(`import * as __demo${imports.length + 1} from ${path}`)}`)
    // On the first line, so that no line number changes.
    return { code: `${imports.join(';')};${body}`, map: null }
  },
}

/**
 * The integration project: the real app (app/_layout.tsx, the routes, repositories, the change
 * bus, hooks and the QueryClient) on a real SQLite database under jsdom. Run it with
 * `pnpm --filter @skylite/mobile test:integration`; integration/README.md explains how to write a journey.
 *
 * Kept apart from vitest.config.ts so the unit suite is unchanged and CI can run both in parallel.
 */
export default defineConfig({
  root: mobile,
  plugins: [demoRequires],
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
