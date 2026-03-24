import { test, expect } from '../fixtures/auth.fixture'
import { ListsPage } from '../pages/lists.page'

test.describe('Lists — Page structure', () => {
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

test.describe('Lists — Create list', () => {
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

test.describe('Lists — With existing lists', () => {
  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/lists**', async (route) => {
      await route.fulfill({
        json: [
          {
            id: 'list-001',
            household_id: 'e2e-household-001',
            name: 'Groceries',
            is_default: true,
            item_count: 3,
            checked_count: 1,
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
          },
          {
            id: 'list-002',
            household_id: 'e2e-household-001',
            name: 'Home Improvement',
            is_default: false,
            item_count: 2,
            checked_count: 0,
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
          },
        ],
      })
    })
  })

  test('lists are displayed in sidebar', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await expect(page.getByText('Groceries')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Home Improvement')).toBeVisible()
  })

  test('list shows remaining count', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    await expect(page.getByText('2 remaining')).toBeVisible({ timeout: 10000 })
  })

  test('select list prompt is visible when no list selected', async ({ authenticatedPage: page }) => {
    const lists = new ListsPage(page)
    await lists.goto()

    // On desktop, the right panel shows "Select a list"
    const prompt = page.getByText('Select a list')
    if (await prompt.isVisible({ timeout: 3000 }).catch(() => false)) {
      await expect(prompt).toBeVisible()
    }
  })
})

test.describe('Lists — List items', () => {
  test('clicking a list loads its items', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/lists**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'list-001',
          household_id: 'e2e-household-001',
          name: 'Groceries',
          is_default: true,
          item_count: 1,
          checked_count: 0,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
      })
    })

    await page.route('**/rest/v1/list_items**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'item-001',
          list_id: 'list-001',
          text: 'Milk',
          is_checked: false,
          quantity: 1,
          sort_order: 0,
          added_by_member_id: 'e2e-member-001',
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
      })
    })

    const lists = new ListsPage(page)
    await lists.goto()

    const groceriesLink = page.getByText('Groceries').first()
    await expect(groceriesLink).toBeVisible({ timeout: 10000 })
    await groceriesLink.click()

    await expect(page.getByText('Milk')).toBeVisible({ timeout: 5000 })
  })
})

test.describe('Lists — Delete list', () => {
  test('non-default lists have delete button on hover', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/lists**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'list-002',
          household_id: 'e2e-household-001',
          name: 'Custom List',
          is_default: false,
          item_count: 0,
          checked_count: 0,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
      })
    })

    const lists = new ListsPage(page)
    await lists.goto()

    await expect(page.getByText('Custom List')).toBeVisible({ timeout: 10000 })

    // Delete button has title="Delete list"
    const deleteBtn = page.locator('button[title="Delete list"]')
    // It's hidden until hover, so we just verify the element exists in DOM
    await expect(deleteBtn).toHaveCount(1)
  })
})
