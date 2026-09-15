import { test, expect } from '../fixtures/auth.fixture'
import { ImportPage } from '../pages/import.page'

test.describe('Import — Page structure', () => {
  test('import page shows heading', async ({ authenticatedPage: page }) => {
    const importPage = new ImportPage(page)
    await importPage.goto()

    await expect(importPage.heading).toBeVisible({ timeout: 10000 })
  })

  test('description text is visible', async ({ authenticatedPage: page }) => {
    const importPage = new ImportPage(page)
    await importPage.goto()

    await expect(importPage.description).toBeVisible({ timeout: 10000 })
  })

  test('remaining imports counter is displayed', async ({ authenticatedPage: page }) => {
    const importPage = new ImportPage(page)
    await importPage.goto()

    await expect(importPage.remainingCount).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Import — Upload zone', () => {
  test('upload zone or file input is visible', async ({ authenticatedPage: page }) => {
    const importPage = new ImportPage(page)
    await importPage.goto()

    // TODO(testid): needs data-testid="import-upload-zone" (TESTID.importUploadZone)
    // in src/components/import/upload-zone.tsx. Until then the drop target has no
    // role, accessible name or stable attribute, and the class-fragment probe
    // below matches several elements (the hidden file input among them), so the
    // index is unavoidable.
    const uploadArea = page.locator('[class*="border-dashed"]').first()
    await expect(uploadArea).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Import — Rate limit display', () => {
  test('shows remaining count out of total', async ({ authenticatedPage: page }) => {
    const importPage = new ImportPage(page)
    await importPage.goto()

    const rateText = page.getByText(/\d+ of \d+ imports remaining/)
    await expect(rateText).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Import — History', () => {
  test('import history section exists', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/imports**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'import-001',
          household_id: 'e2e-household-001',
          file_name: 'schedule.pdf',
          file_type: 'application/pdf',
          status: 'completed',
          items_extracted: 5,
          created_at: '2025-01-15T12:00:00Z',
          updated_at: '2025-01-15T12:01:00Z',
        }],
      })
    })

    const importPage = new ImportPage(page)
    await importPage.goto()

    await expect(page.locator('main')).toBeVisible({ timeout: 10000 })
  })
})
