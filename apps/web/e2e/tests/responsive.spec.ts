import { test as authTest, expect } from '../fixtures/auth.fixture'

authTest.describe('Responsive — Desktop layout', () => {
  authTest.use({ viewport: { width: 1280, height: 720 } })

  authTest('sidebar is visible on desktop', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside').first()
    await expect(sidebar).toBeVisible({ timeout: 10000 })
  })

  authTest('sidebar shows navigation links', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside').first()
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByRole('link', { name: 'Calendar' })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Tasks' })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Lists' })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Meals' })).toBeVisible()
  })

  authTest('sidebar shows household name', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside').first()
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByText('Skylite Calendar')).toBeVisible()
  })

  authTest('sidebar shows logout button', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside').first()
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    await expect(sidebar.getByRole('button', { name: 'Logout' })).toBeVisible()
  })

  authTest('mobile bottom nav is hidden on desktop', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const bottomNav = page.locator('nav.lg\\:hidden, nav[class*="fixed bottom-0"]').first()
    await expect(bottomNav).toBeHidden()
  })
})

authTest.describe('Responsive — Mobile layout', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('sidebar is hidden on mobile', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const sidebar = page.locator('aside').first()
    await expect(sidebar).toBeHidden({ timeout: 10000 })
  })

  authTest('bottom nav is visible on mobile', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')
    await page.waitForLoadState('networkidle')

    // The mobile nav links should be visible at the bottom
    await expect(page.locator('a[href="/calendar"]').last()).toBeVisible({ timeout: 10000 })
  })

  authTest('bottom nav shows primary items', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')
    await page.waitForLoadState('networkidle')

    // All primary nav items should be visible as links
    await expect(page.locator('a[href="/calendar"]').last()).toBeVisible({ timeout: 10000 })
    await expect(page.locator('a[href="/tasks"]').last()).toBeVisible()
    await expect(page.locator('a[href="/lists"]').last()).toBeVisible()
    await expect(page.locator('a[href="/meals"]').last()).toBeVisible()
  })

  authTest('bottom nav shows More button', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const moreBtn = page.locator('button:has-text("More")').first()
    await expect(moreBtn).toBeVisible({ timeout: 10000 })
  })

  authTest('tapping More opens bottom sheet with additional nav items', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')
    await page.waitForLoadState('networkidle')

    const moreBtn = page.locator('button').filter({ hasText: 'More' }).first()
    await expect(moreBtn).toBeVisible({ timeout: 10000 })
    await moreBtn.click()

    // The bottom sheet shows additional navigation items as links
    await expect(page.getByRole('link', { name: 'Photos' })).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('link', { name: 'Import' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()
  })
})

authTest.describe('Responsive — Tap targets', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('bottom nav tap targets are at least 44px', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const navLinks = page.locator('nav a, nav button')
    const count = await navLinks.count()

    for (let i = 0; i < count; i++) {
      const link = navLinks.nth(i)
      if (await link.isVisible()) {
        const box = await link.boundingBox()
        if (box) {
          expect(box.width).toBeGreaterThanOrEqual(44)
          expect(box.height).toBeGreaterThanOrEqual(44)
        }
      }
    }
  })

  authTest('login button is at least 44px tall', async ({ page }) => {
    await page.goto('/login')

    const signInBtn = page.getByRole('button', { name: 'Sign In' })
    await expect(signInBtn).toBeVisible({ timeout: 10000 })

    const box = await signInBtn.boundingBox()
    if (box) {
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
  })
})

authTest.describe('Responsive — Calendar views', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('mobile defaults to schedule view', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')

    const scheduleBtn = page.locator('button:has-text("S")').first()
    await expect(scheduleBtn).toBeVisible({ timeout: 10000 })
  })
})

authTest.describe('Responsive — Meals mobile layout', () => {
  authTest.use({ viewport: { width: 375, height: 812 } })

  authTest('mobile shows day cards instead of grid', async ({ authenticatedPage: page }) => {
    await page.goto('/meals')
    await page.waitForLoadState('networkidle')

    await expect(page.getByRole('heading', { name: 'Meals' })).toBeVisible({ timeout: 10000 })

    // On mobile, meals page shows day cards (md:hidden layout)
    // The cards have class "rounded-xl border bg-card"
    const dayCards = page.locator('.md\\:hidden .rounded-xl')
    const cardCount = await dayCards.count()
    // Should have 7 day cards (one per day of the week)
    expect(cardCount).toBeGreaterThanOrEqual(7)
  })
})
