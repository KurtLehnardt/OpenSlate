import type { Page, Locator } from '@playwright/test'

export class ImportPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Import' }) }
  get description() { return this.page.getByText('Upload photos or PDFs') }
  get remainingCount() { return this.page.getByText(/imports remaining/) }
  // TODO(testid): needs data-testid="import-upload-zone" (TESTID.importUploadZone)
  // on the drop target in src/components/import/upload-zone.tsx. It is a plain
  // <div> with Tailwind classes and a sibling <input type="file" class="hidden">,
  // so there is no role, name or stable attribute to match on.
  get uploadZone() { return this.page.locator('[class*="upload"], [class*="dropzone"], input[type="file"]').first() }

  // --- Actions ---
  async goto() {
    await this.page.goto('/import')
  }
}
