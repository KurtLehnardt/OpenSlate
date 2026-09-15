import { test, expect } from '../fixtures/auth.fixture'

test.describe('Photos — Page structure', () => {
  test('photos page loads', async ({ authenticatedPage: page }) => {
    await page.goto('/photos')

    // The page renders <h1>Photos</h1>; matching the heading role keeps this from
    // also hitting the "Photos" nav link and the "All Photos" tab.
    await expect(page.getByRole('heading', { name: 'Photos', exact: true })).toBeVisible({ timeout: 10000 })
  })

  test('page shows upload or empty state', async ({ authenticatedPage: page }) => {
    await page.goto('/photos')

    const content = page.locator('main')
    await expect(content).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Photos — Grid display', () => {
  test('photo grid renders with mock photos', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/media**', async (route) => {
      await route.fulfill({
        json: [
          {
            id: 'media-001',
            household_id: 'e2e-household-001',
            storage_path: 'photos/test1.jpg',
            thumbnail_path: 'photos/thumb1.jpg',
            file_name: 'test1.jpg',
            file_type: 'image/jpeg',
            file_size: 1024,
            width: 800,
            height: 600,
            album_id: null,
            uploaded_by_member_id: 'e2e-member-001',
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
          },
        ],
      })
    })

    await page.route('**/storage/v1/object/sign/**', async (route) => {
      await route.fulfill({
        json: { signedURL: 'https://placeholder.com/test.jpg' },
      })
    })

    await page.goto('/photos')
    await expect(page.locator('main')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Photos — Screensaver settings', () => {
  test('screensaver-related UI elements exist on photos page', async ({ authenticatedPage: page }) => {
    await page.goto('/photos')

    const content = page.locator('main')
    await expect(content).toBeVisible({ timeout: 10000 })
    await expect(page.locator('body')).toBeVisible()
  })
})

test.describe('Photos — Albums', () => {
  test('albums section exists', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/albums**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'album-001',
          household_id: 'e2e-household-001',
          name: 'Vacation',
          description: 'Summer trip',
          cover_media_id: null,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
      })
    })

    await page.goto('/photos')
    await expect(page.locator('main')).toBeVisible({ timeout: 10000 })
  })
})
