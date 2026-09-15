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
})
