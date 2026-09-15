import { defineConfig, devices } from '@playwright/test'

/**
 * Two run modes, selected by PLAYWRIGHT_AUTH_GATE.
 *
 * Almost every test in this suite needs `E2E_TEST_MODE=true`, which makes the
 * middleware skip its auth check and both Supabase clients return stubs --
 * without it the dashboard pages cannot render at all.
 *
 * The exception is the handful of tests that cover the auth gate itself. Those
 * are the only tests that exercise the mechanism everything else bypasses, so
 * running them against a bypassed server is worse than not running them: they
 * would report green while asserting nothing. Previously they were skipped
 * outright (`test.skip(!!process.env.E2E_TEST_MODE)` against a config that
 * always set it), which is the same outcome with less honesty.
 *
 * They therefore need a server with the bypass off -- and that cannot be a
 * second server started alongside the first, because Next's dev server takes
 * an exclusive lock on `.next/dev/lock`. Two `next dev` processes in this
 * directory fail with "Unable to acquire lock", regardless of port. So the two
 * modes are separate invocations rather than two entries in `webServer`:
 *
 *   npx playwright test                                # chromium + mobile, bypass on
 *   PLAYWRIGHT_AUTH_GATE=1 npx playwright test         # auth-gate only, bypass off
 *
 * Only one project set is defined per invocation, so neither can accidentally
 * run against the wrong server.
 *
 * (A single run would become possible if apps/web/next.config.ts let `distDir`
 * be overridden by an environment variable -- see the PR description.)
 */
const AUTH_GATE = process.env.PLAYWRIGHT_AUTH_GATE === '1'

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? (AUTH_GATE ? 3100 : 3000))
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${PORT}`

/** The auth-gate tests, which must never run under the bypass. */
const AUTH_GATE_TESTS = /auth-gate\.spec\.ts/

const bypassProjects = [
  {
    name: 'chromium',
    use: { ...devices['Desktop Chrome'] },
    testIgnore: AUTH_GATE_TESTS,
  },
  {
    name: 'mobile',
    use: { ...devices['iPhone 14'] },
    testIgnore: AUTH_GATE_TESTS,
  },
]

const authGateProjects = [
  {
    name: 'auth-gate',
    use: { ...devices['Desktop Chrome'] },
    testMatch: AUTH_GATE_TESTS,
  },
]

export default defineConfig({
  testDir: './e2e/tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['html', { open: 'never' }], ['list']],

  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: AUTH_GATE ? authGateProjects : bypassProjects,

  webServer: {
    // The auth-gate server deliberately omits E2E_TEST_MODE: its whole purpose
    // is to leave the middleware's auth check switched on.
    command: AUTH_GATE
      ? `npm run dev -- --port ${PORT}`
      : `E2E_TEST_MODE=true npm run dev -- --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    cwd: '../../', // run from repo root
  },
})
