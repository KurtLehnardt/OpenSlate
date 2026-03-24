import type { Page, Locator } from '@playwright/test'

export class SettingsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Settings' }).or(this.page.getByText('Household Settings')) }
  get householdNameInput() { return this.page.getByLabel('Household name').or(this.page.getByLabel('Name').first()) }
  get timezoneSelect() { return this.page.locator('select, [role="combobox"]').filter({ hasText: /Eastern|Central|Mountain|Pacific|Alaska|Hawaii/ }).first() }
  get saveButton() { return this.page.getByRole('button', { name: /Save/i }).first() }
  get setPinButton() { return this.page.getByRole('button', { name: /Set PIN/i }) }
  get changePinButton() { return this.page.getByRole('button', { name: /Change PIN/i }) }
  get deleteButton() { return this.page.getByRole('button', { name: /Delete/i }).first() }

  // Screensaver settings
  get screensaverSection() { return this.page.getByText('Screensaver') }
  get previewButton() { return this.page.getByRole('button', { name: /Preview/i }) }

  // Theme options
  get themeSection() { return this.page.getByText('Theme') }

  // --- Actions ---
  async goto() {
    await this.page.goto('/household/settings')
  }

  async setHouseholdName(name: string) {
    await this.householdNameInput.clear()
    await this.householdNameInput.fill(name)
  }

  async save() {
    await this.saveButton.click()
  }

  getSelectByLabel(label: string): Locator {
    // Finds the Select trigger near a label
    return this.page.locator(`div:has(> label:text-is("${label}")) [role="combobox"], div:has(> label:text-is("${label}")) button`).first()
  }
}
