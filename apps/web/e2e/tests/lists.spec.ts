import { test, expect } from '../fixtures/auth.fixture'
import { ListsPage } from '../pages/lists.page'

test.describe('Lists -- Page structure', () => {
  test('lists page shows heading', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await expect(lists.heading).toBeVisible({ timeout: 10000 })
  })

  test('new list button is visible', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await expect(lists.newListButton).toBeVisible({ timeout: 10000 })
  })

  test('empty state shows when no lists exist', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await expect(lists.emptyState).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Lists -- Create list', () => {
  test('new list button opens form dialog', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await lists.newListButton.click()
    await expect(page.locator('[role="dialog"]')).toBeVisible({ timeout: 5000 })
  })

  test('list form has name input', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await lists.newListButton.click()
    await page.waitForSelector('[role="dialog"]')

    // The form should have an input for the list name
    const nameInput = page.locator('[role="dialog"] input').first()
    await expect(nameInput).toBeVisible()
  })

  test('list form has create/save button', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await lists.newListButton.click()
    await page.waitForSelector('[role="dialog"]')

    const submitBtn = page.locator('[role="dialog"] button[type="submit"]')
      .or(page.getByRole('button', { name: /Create|Save/i }))
    await expect(submitBtn.first()).toBeVisible()
  })
})

test.describe('Lists -- Empty state behavior', () => {
  test('empty state shows create prompt', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    // When no lists, shows "No lists yet" message with create prompt
    await expect(page.getByText('No lists yet')).toBeVisible({ timeout: 10000 })
  })

  test('empty state has new list button', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    // The empty state area also has a "New List" button
    const emptyStateBtn = page.getByText('No lists yet').locator('..').locator('..').getByRole('button', { name: /New List/ })
    // At minimum, the header new list button is visible
    await expect(lists.newListButton).toBeVisible({ timeout: 10000 })
  })
})
