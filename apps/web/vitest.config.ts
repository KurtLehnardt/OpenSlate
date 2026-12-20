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

const alias = { '@': path.resolve(__dirname, 'src') }

/**
 * Two projects. Almost everything is a plain node test. The few tests that
 * mount React components or hooks need a DOM and the CLIENT build of React, so
 * they live in `*.dom.test.ts(x)` files and run under jsdom WITHOUT the
 * `react-server` resolve condition (under it, `react` resolves to the server
 * build, which has no hooks and does not match the react-dom that Node loads).
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          exclude: ['src/**/*.dom.test.ts', 'src/**/*.dom.test.tsx', '**/node_modules/**'],
          env: { TZ },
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
      },
      {
        resolve: { alias },
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/**/*.dom.test.ts', 'src/**/*.dom.test.tsx'],
          env: { TZ },
        },
      },
    ],
  },
})
