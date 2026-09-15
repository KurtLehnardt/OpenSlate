import { test, expect } from '../fixtures/auth.fixture'
import { TasksPage } from '../pages/tasks.page'

test.describe('Tasks — Page structure', () => {
  test('tasks page shows heading', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(tasks.heading).toBeVisible({ timeout: 10000 })
  })

  test('add task button is visible', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(tasks.addTaskButton).toBeVisible({ timeout: 10000 })
  })

  test('empty state shows when no tasks exist', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(tasks.emptyState).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Tasks — Create task', () => {
  test('add task button opens task form dialog', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await expect(tasks.dialogTitle).toBeVisible({ timeout: 5000 })
  })

  test('task form has title field', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(tasks.taskTitleInput).toBeVisible()
    await expect(tasks.taskTitleInput).toHaveAttribute('required', '')
  })

  test('task form has description field', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(tasks.taskDescriptionInput).toBeVisible()
  })

  test('task form has star value field', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(tasks.starValueInput).toBeVisible()
    await expect(tasks.starValueInput).toHaveAttribute('type', 'number')
  })

  test('task form has category select', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(page.getByText('Category')).toBeVisible()
  })

  test('task form has assigned member select', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    // The dialog has a "Assigned to" label for member selection
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog.getByText('Assigned to', { exact: true })).toBeVisible({ timeout: 5000 })
  })

  test('task form has recurrence select', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(page.getByText('Recurrence')).toBeVisible()
  })

  test('task form has create button', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await tasks.openNewTaskForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(tasks.createTaskButton).toBeVisible()
    await expect(tasks.createTaskButton).toHaveText('Create Task')
  })
})

test.describe('Tasks — With existing tasks', () => {
  // NOTE: In E2E test mode, server actions return empty data.
  // page.route() only intercepts browser-side requests, not server actions.
  // These tests verify the empty state renders correctly.

  test('empty state is displayed when no tasks exist', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(tasks.emptyState).toBeVisible({ timeout: 10000 })
  })

  test('member filter chips include All button', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    // The "All" filter chip is always visible (it's rendered from the members array
    // in HouseholdProvider). Matching the exact accessible name matters: the old
    // `hasText: 'All'` was a case-insensitive substring, so it also matched the
    // "Wall Display" button, and .first() picked that one instead.
    const allButton = page.getByRole('button', { name: 'All', exact: true })
    await expect(allButton).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Tasks — Wall display', () => {
  test('wall display toggle button is visible', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(tasks.wallDisplayButton).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Tasks — Complete task', () => {
  test('empty state shows add first task button', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    // When no tasks exist, the empty state shows an "Add Your First Task" button
    await expect(page.getByText('Add Your First Task')).toBeVisible({ timeout: 10000 })
  })
})
