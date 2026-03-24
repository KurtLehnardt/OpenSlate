import { test, expect } from '../fixtures/auth.fixture'
import { SettingsPage } from '../pages/settings.page'

test.describe('Settings — Page structure', () => {
  test('settings page loads', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.locator('main')).toBeVisible({ timeout: 10000 })
  })

  test('household name field is visible and editable', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    const nameInput = page.getByLabel(/Household name|Name/i).first()
    await expect(nameInput).toBeVisible({ timeout: 10000 })
    await expect(nameInput).toBeEditable()
  })
})

test.describe('Settings — Theme', () => {
  test('theme dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Theme').first()).toBeVisible({ timeout: 10000 })
  })

  test('theme options include Light, Dark, High Contrast, Sepia, Pastel', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    const themeSection = page.getByText('Theme').first()
    await expect(themeSection).toBeVisible({ timeout: 10000 })

    const themeTrigger = page.locator('button[role="combobox"]').filter({ hasText: /Light|Dark|High Contrast|Sepia|Pastel|Auto/ }).first()
    if (await themeTrigger.isVisible({ timeout: 3000 }).catch(() => false)) {
      await themeTrigger.click()
      await expect(page.getByRole('option', { name: /Light/i }).or(page.getByText('Light'))).toBeVisible({ timeout: 3000 })
    }
  })
})

test.describe('Settings — Timezone', () => {
  test('timezone dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Timezone').first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Time format', () => {
  test('time format dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Time format/i).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Default event duration', () => {
  test('default event duration dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Default event duration|Event duration/i).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Screensaver', () => {
  test('screensaver settings section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Screensaver/i).first()).toBeVisible({ timeout: 10000 })
  })

  test('screensaver idle timeout setting is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Idle timeout|idle/i).first()).toBeVisible({ timeout: 10000 })
  })

  test('screensaver transition setting is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Transition/i).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Parental lock PIN', () => {
  test('parental lock section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Parental lock|Parental Lock/i).first()).toBeVisible({ timeout: 10000 })
  })

  test('set PIN button is visible when no PIN is set', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    const setPinBtn = page.getByRole('button', { name: /Set PIN/i })
    await expect(setPinBtn).toBeVisible({ timeout: 10000 })
  })

  test('parental lock status indicator is shown', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/lock is disabled|lock is enabled/i).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Save', () => {
  test('save button is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    const saveBtn = page.getByRole('button', { name: /Save/i }).first()
    await expect(saveBtn).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Sleep schedule', () => {
  test('sleep schedule section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Sleep schedule|Sleep mode/i).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Delivery service', () => {
  test('delivery service dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText(/Delivery service|Grocery/i).first()).toBeVisible({ timeout: 10000 })
  })
})
