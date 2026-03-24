import type { Page, Locator } from '@playwright/test'

export class ImportPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Import' }) }
  get description() { return this.page.getByText('Upload photos or PDFs') }
  get remainingCount() { return this.page.getByText(/imports remaining/) }
  get uploadZone() { return this.page.locator('[class*="upload"], [class*="dropzone"], input[type="file"]').first() }

  // --- Actions ---
  async goto() {
    await this.page.goto('/import')
  }
}
