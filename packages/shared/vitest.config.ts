import { defineConfig } from 'vitest/config'

/**
 * Pin the host timezone.
 *
 * Timezone-sensitive code that accidentally depends on the machine's own zone
 * passes on a UTC CI runner and fails on a developer's laptop (or vice versa).
 * Pinning a *non-UTC* zone with a half-hour-free, DST-observing offset means
 * any such dependency shows up as a deterministic failure instead.
 *
 * Set on the parent process so forked test workers inherit it, and declared in
 * `test.env` so it survives pool configurations that build a fresh env.
 */
const TZ = 'America/Chicago'
process.env.TZ = TZ

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    env: { TZ },
  },
})
