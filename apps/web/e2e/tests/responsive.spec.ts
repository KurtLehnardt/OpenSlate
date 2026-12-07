import { test as authTest, expect } from '../fixtures/auth.fixture'

/**
 * The dashboard layout renders exactly one `<aside>` (the desktop sidebar) and
 * exactly two `<nav>` elements: the sidebar's own nav, which lives inside that
 * `<aside>`, and the fixed mobile bottom nav, which does not. `nav:not(aside nav)`
 * therefore identifies the bottom nav structurally — no Tailwind class names, no
 * positional indexing — and stays strict-mode-safe (exactly one match) at every
 * viewport, including the desktop case where the element is present but hidden.
 */
const BOTTOM_NAV = 'nav:not(aside nav)'

authTest.describe('Responsive — Desktop layout', () => {
  authTest.use({ viewport: { width: 1280, height: 720 } })

  authTest('sidebar is visible on desktop', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    // Exactly one <aside> exists app-wide, so no .first() is needed: if a second
    // one ever appears, strict mode fails the test instead of silently picking one.
    const sidebar = page.locator('aside')
    await expect(sidebar).toBeVisible({ timeout: 10000 })
  })

  authTest('sidebar shows navigation links', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside')
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByRole('link', { name: 'Calendar', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Tasks', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Lists', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Meals', exact: true })).toBeVisible()
  })

  authTest('sidebar shows household name', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside')
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByText('OpenSlate Calendar')).toBeVisible()
  })

  authTest('sidebar shows logout button', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside')
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByRole('button', { name: 'Logout', exact: true })).toBeVisible()
  })

  authTest('mobile bottom nav is hidden on desktop', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    await expect(page.locator(BOTTOM_NAV)).toBeHidden()
  })
})

authTest.describe('Responsive — Mobile layout', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('sidebar is hidden on mobile', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside')
    await expect(sidebar).toBeHidden({ timeout: 10000 })
  })

  authTest('bottom nav is visible on mobile', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    // Scoping to the bottom nav removes the need for .last() to step past the
    // sidebar's copy of the same link.
    const bottomNav = page.locator(BOTTOM_NAV)
    await expect(bottomNav.getByRole('link', { name: 'Calendar', exact: true })).toBeVisible({
      timeout: 10000,
    })
  })

  authTest('bottom nav shows primary items', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const bottomNav = page.locator(BOTTOM_NAV)
    await expect(bottomNav.getByRole('link', { name: 'Calendar', exact: true })).toBeVisible({
      timeout: 10000,
    })
    await expect(bottomNav.getByRole('link', { name: 'Tasks', exact: true })).toBeVisible()
    await expect(bottomNav.getByRole('link', { name: 'Lists', exact: true })).toBeVisible()
    await expect(bottomNav.getByRole('link', { name: 'Meals', exact: true })).toBeVisible()
  })

  authTest('bottom nav shows More button', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const moreBtn = page.locator(BOTTOM_NAV).getByRole('button', { name: 'More', exact: true })
    await expect(moreBtn).toBeVisible({ timeout: 10000 })
  })

  authTest('tapping More opens bottom sheet with additional nav items', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const moreBtn = page.locator(BOTTOM_NAV).getByRole('button', { name: 'More', exact: true })
    await expect(moreBtn).toBeVisible({ timeout: 10000 })
    await moreBtn.click()

    // The bottom sheet shows additional navigation items as links. These live
    // outside the bottom nav, so they are queried from the page root; the
    // sidebar's copies are display:none at this viewport and therefore absent
    // from the accessibility tree that getByRole searches.
    await expect(page.getByRole('link', { name: 'Photos', exact: true })).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('link', { name: 'Import', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  })
})

authTest.describe('Responsive — Tap targets', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('bottom nav tap targets are at least 44px', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const bottomNav = page.locator(BOTTOM_NAV)
    await expect(bottomNav).toBeVisible({ timeout: 10000 })

    const tapTargets = bottomNav.locator('a, button')
    const count = await tapTargets.count()

    // Four primary links plus the "More" button. Asserting the count first means
    // an empty or collapsed nav fails loudly rather than vacuously passing a
    // zero-iteration loop.
    expect(count, 'bottom nav should render its 4 primary links plus More').toBe(5)

    for (let i = 0; i < count; i++) {
      const target = tapTargets.nth(i)
      // Everything inside the visible bottom nav must itself be visible and
      // measurable — no runtime skipping.
      await expect(target).toBeVisible()

      const box = await target.boundingBox()
      expect(box, `bottom nav tap target #${i} has no bounding box`).not.toBeNull()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
  })

  authTest('login button is at least 44px tall', async ({ page }) => {
    await page.goto('/login')

    const signInBtn = page.getByRole('button', { name: 'Sign In', exact: true })
    await expect(signInBtn).toBeVisible({ timeout: 10000 })

    const box = await signInBtn.boundingBox()
    expect(box, 'sign-in button has no bounding box').not.toBeNull()
    expect(box!.height).toBeGreaterThanOrEqual(44)
  })
})

authTest.describe('Responsive — Calendar views', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('mobile defaults to schedule view', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    // Below the `sm` breakpoint the view toggle renders the short label, so the
    // Schedule button's accessible name is exactly "S". Matching by accessible
    // name (rather than :has-text) ignores the display:none desktop label and
    // will not collide with "Today" or the member-filter chips.
    const scheduleBtn = page.getByRole('button', { name: 'S', exact: true })
    await expect(scheduleBtn).toBeVisible({ timeout: 10000 })
  })
})

authTest.describe('Responsive — Meals mobile layout', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('mobile shows day cards instead of grid', async ({ authenticatedPage: page }) => {
    await page.goto('/meals')

    await expect(page.getByRole('heading', { name: 'Meals' })).toBeVisible({ timeout: 10000 })

    // On mobile, meals page shows day cards (md:hidden layout)
    // The cards have class "rounded-xl border bg-card"
    const dayCards = page.locator('.md\\:hidden .rounded-xl')
    const cardCount = await dayCards.count()
    // Should have 7 day cards (one per day of the week)
    expect(cardCount).toBeGreaterThanOrEqual(7)
  })
})
