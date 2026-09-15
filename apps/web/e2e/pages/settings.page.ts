import type { Page, Locator } from '@playwright/test'

export class SettingsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Settings' }).or(this.page.getByText('Household Settings')) }
  get householdNameInput() { return this.page.getByLabel('Household Name', { exact: true }) }
  // Scoped to the card that owns it rather than indexed across the ~12 select
  // triggers this page renders.
  get generalCard() { return this.page.locator('[data-slot="card"]').filter({ hasText: 'General' }) }
  get timezoneSelect() { return this.generalCard.locator('[data-slot="select-trigger"]') }
  // NOTE: the settings form auto-saves; the only /Save/ button in this tree is
  // "Save PIN", which renders solely inside the PIN dialog.
  get saveButton() { return this.page.getByRole('button', { name: /Save/i }) }
  get setPinButton() { return this.page.getByRole('button', { name: /Set PIN/i }) }
  get changePinButton() { return this.page.getByRole('button', { name: /Change PIN/i }) }
  get deleteButton() { return this.page.getByRole('button', { name: 'Delete Household', exact: true }) }

  // Screensaver settings
  get screensaverSection() { return this.page.getByText('Screensaver', { exact: true }) }
  get previewButton() { return this.page.getByRole('button', { name: /Preview/i }) }

  // Theme options
  get themeSection() { return this.page.getByText('Theme', { exact: true }) }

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

  /**
   * Finds the Select trigger in the field group that owns the given label.
   * Every field group is `<div><Label/><Select/></div>`; requiring the label to be
   * a *direct* child pins the match to that group rather than to any ancestor,
   * which is what lets the index go away.
   */
  getSelectByLabel(label: string): Locator {
    return this.page.locator(`div:has(> label:text-is("${label}")) [data-slot="select-trigger"]`)
  }
}
