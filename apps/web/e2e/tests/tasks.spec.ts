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
    await expect(page.getByText('New Task')).toBeVisible()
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

    await expect(page.getByText('Assigned to')).toBeVisible()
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
  test.beforeEach(async ({ authenticatedPage: page }) => {
    // Mock tasks data
    await page.route('**/rest/v1/tasks**', async (route) => {
      await route.fulfill({
        json: [
          {
            id: 'task-001',
            household_id: 'e2e-household-001',
            title: 'Brush teeth',
            description: '',
            category: 'morning_routine',
            assigned_member_id: 'e2e-member-001',
            recurrence: 'daily',
            star_value: 1,
            is_active: true,
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
            assigned_member: { id: 'e2e-member-001', name: 'Test User', color: '#3B82F6' },
          },
          {
            id: 'task-002',
            household_id: 'e2e-household-001',
            title: 'Clean room',
            description: 'Tidy up bedroom',
            category: 'chores',
            assigned_member_id: null,
            recurrence: 'weekly',
            star_value: 3,
            is_active: true,
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
            assigned_member: null,
          },
        ],
      })
    })
  })

  test('tasks are displayed in category groups', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(page.getByText('Morning Routine')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Chores')).toBeVisible()
  })

  test('task titles are visible', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(page.getByText('Brush teeth')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Clean room')).toBeVisible()
  })

  test('star values are displayed', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    // Star values appear as text (1, 3)
    await expect(page.getByText('1').first()).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('3').first()).toBeVisible()
  })

  test('member filter chips include All button', async ({ authenticatedPage: page }) => {
    const tasks = new TasksPage(page)
    await tasks.goto()

    await expect(page.getByRole('button', { name: 'All' })).toBeVisible({ timeout: 10000 })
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
  test('task checkbox is clickable', async ({ authenticatedPage: page }) => {
    await page.route('**/rest/v1/tasks**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'task-001',
          household_id: 'e2e-household-001',
          title: 'Test Task',
          description: '',
          category: 'chores',
          assigned_member_id: null,
          recurrence: 'none',
          star_value: 1,
          is_active: true,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
          assigned_member: null,
        }],
      })
    })

    const tasks = new TasksPage(page)
    await tasks.goto()

    // Checkbox buttons in task rows are size-12 rounded-xl elements
    const checkbox = page.locator('.rounded-xl.border-2').first()
    await expect(checkbox).toBeVisible({ timeout: 10000 })
  })
})
