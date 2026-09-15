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

    // The input is associated with <Label htmlFor="household-name">Household Name</Label>,
    // so it can be addressed by its exact label instead of by index.
    const nameInput = page.getByLabel('Household Name', { exact: true })
    await expect(nameInput).toBeVisible({ timeout: 10000 })
    await expect(nameInput).toBeEditable()
  })
})

test.describe('Settings — Theme', () => {
  test('theme dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    // exact: true is what removes the need for .first(): a substring match on
    // "Theme" also hits the "Display Theme" card title.
    await expect(page.getByText('Theme', { exact: true })).toBeVisible({ timeout: 10000 })
  })

  test('theme options include Light, Dark, High Contrast, Sepia, Pastel', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Theme', { exact: true })).toBeVisible({ timeout: 10000 })

    // Scope the trigger to the card that owns it rather than indexing into the
    // dozen select triggers this page renders.
    const themeCard = page.locator('[data-slot="card"]').filter({ hasText: 'Display Theme' })
    const themeTrigger = themeCard.locator('[data-slot="select-trigger"]')
    await expect(themeTrigger).toBeVisible({ timeout: 10000 })

    await themeTrigger.click()

    // Base UI renders select items as role="option" in a portal. exact: true is
    // load-bearing here: a substring match on "Light" also matches the
    // "Pastel (Skylight)" option, which would be a strict-mode violation.
    await expect(page.getByRole('option', { name: 'Light', exact: true })).toBeVisible({ timeout: 3000 })
    await expect(page.getByRole('option', { name: 'Dark', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: 'High Contrast', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Sepia', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Pastel (Skylight)', exact: true })).toBeVisible()
  })
})

test.describe('Settings — Timezone', () => {
  test('timezone dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Timezone', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Time format', () => {
  test('time format dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    // The field's label is exactly "Time Format".
    await expect(page.getByText('Time Format', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Default event duration', () => {
  test('default event duration dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Default Event Duration', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Screensaver', () => {
  test('screensaver settings section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    // "Screensaver" is the card title; exact matching keeps it from also picking
    // up the card description and the labels beneath it.
    await expect(page.getByText('Screensaver', { exact: true })).toBeVisible({ timeout: 10000 })
  })

  test('screensaver idle timeout setting is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Idle Timeout', { exact: true })).toBeVisible({ timeout: 10000 })
  })

  test('screensaver transition setting is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Transition Style', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Parental lock PIN', () => {
  test('parental lock section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Parental Lock', { exact: true })).toBeVisible({ timeout: 10000 })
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

    // One status line renders either wording; anchoring the whole phrase makes
    // this a single match, so .first() is no longer needed to disambiguate.
    await expect(page.getByText(/^Parental lock is (enabled|disabled)$/)).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Save', () => {
  test('save button is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    // NOTE: the settings form auto-saves — the only /Save/ button in this tree is
    // "Save PIN", which renders solely inside the PIN dialog. Dropping .first()
    // does not change the outcome (the match set is the same), but it stops the
    // selector from pretending to pick between candidates.
    const saveBtn = page.getByRole('button', { name: /Save/i })
    await expect(saveBtn).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Sleep schedule', () => {
  test('sleep schedule section exists', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Sleep Mode', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Settings — Delivery service', () => {
  test('delivery service dropdown is present', async ({ authenticatedPage: page }) => {
    const settings = new SettingsPage(page)
    await settings.goto()

    await expect(page.getByText('Grocery Delivery', { exact: true })).toBeVisible({ timeout: 10000 })
  })
})
