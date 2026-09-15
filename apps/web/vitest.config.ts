import { defineConfig } from 'vitest/config'
import path from 'path'

/**
 * Pin the host timezone.
 *
 * Several helpers under test format timestamps in the viewer's local zone. Left
 * unpinned, those tests can only assert shapes ("is it HH:MM?") rather than
 * values, which is barely an assertion at all. Pinning a zone lets them assert
 * the actual output, including the date-rollback cases.
 *
 * Set on the parent process so forked test workers inherit it, and declared in
 * `test.env` so it survives pool configurations that build a fresh env.
 */
const TZ = 'America/Chicago'
process.env.TZ = TZ

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    env: { TZ },
  },

  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },

  /**
   * Resolve packages the way a React Server Component build does.
   *
   * A module marked `import 'server-only'` resolves, under the default export
   * condition, to a file whose only job is to throw: "This module cannot be
   * imported from a Client Component module." Vitest is neither a client nor a
   * server component, so it gets the default condition and therefore the
   * throwing file -- meaning marking any module server-only silently takes its
   * whole test file offline with an import error rather than a test failure.
   *
   * The `react-server` condition points `server-only` at its no-op entry, the
   * same file a server build resolves to, so server modules are exercised as
   * the server sees them.
   *
   * This belongs under `ssr`, not `resolve`: Vitest loads modules through
   * Vite's SSR pipeline, which keeps its own condition list, so setting
   * `resolve.conditions` alone has no effect. `module` and `node` are repeated
   * here because naming any condition replaces the default list.
   */
  ssr: {
    resolve: {
      conditions: ['react-server', 'module', 'node'],
    },
  },
})
