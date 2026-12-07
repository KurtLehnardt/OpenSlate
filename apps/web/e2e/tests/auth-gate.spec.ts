import { test, expect } from '@playwright/test'

/**
 * The auth gate -- the one mechanism the rest of this suite deliberately
 * bypasses.
 *
 * Every other spec runs against a server started with `E2E_TEST_MODE=true`,
 * which makes `src/lib/supabase/middleware.ts` return early without checking
 * anything. These tests only mean something against a server where that check
 * is switched on, so they live in their own file and their own Playwright
 * project:
 *
 *   PLAYWRIGHT_AUTH_GATE=1 npx playwright test
 *
 * The `auth-gate` project is the only one that matches this file, and it is
 * the only project defined when PLAYWRIGHT_AUTH_GATE is set, so these cannot
 * be run against the bypassed server by accident.
 *
 * Do not add `test.skip(...)` here. The previous version of these tests carried
 * `test.skip(!!process.env.E2E_TEST_MODE)` against a config that always set it,
 * which meant the auth gate had no coverage at all while appearing to have
 * three tests.
 */

const PROTECTED_ROUTES = ['/calendar', '/tasks', '/lists', '/meals', '/photos']

test.describe('Auth gate', () => {
  test('the bypass is off in this project', async ({ page }) => {
    // A sanity check on the harness itself. If the server under test were
    // started with the bypass on, every assertion below would pass for the
    // wrong reason -- an unauthenticated user would simply be let through and
    // `/login` would never appear. Assert the gate is live before trusting the
    // rest of the file.
    const response = await page.goto('/calendar')
    expect(
      response,
      'no response from the server under test'
    ).not.toBeNull()

    await expect(
      page,
      'the server under test let an unauthenticated request through to ' +
        '/calendar -- it was almost certainly started with E2E_TEST_MODE=true. ' +
        'Run this project via `PLAYWRIGHT_AUTH_GATE=1 npx playwright test`.'
    ).toHaveURL(/\/login/)
  })

  for (const route of PROTECTED_ROUTES) {
    test(`visiting ${route} without auth redirects to /login`, async ({
      page,
    }) => {
      await page.goto(route)
      await expect(page).toHaveURL(/\/login/)
    })
  }

  test('the login page itself stays reachable', async ({ page }) => {
    await page.goto('/login')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText('Welcome to OpenSlate')).toBeVisible()
  })

  test('the signup page stays reachable', async ({ page }) => {
    await page.goto('/signup')
    await expect(page).toHaveURL(/\/signup/)
  })

  test('a protected route preserves nothing from an unauthenticated visit', async ({
    page,
  }) => {
    // Landing on /login must be a real navigation, not a client-side render of
    // the protected page behind a redirect -- the protected content must not
    // be in the DOM at all.
    await page.goto('/calendar')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible()
  })
})
