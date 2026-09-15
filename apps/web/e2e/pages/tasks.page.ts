import type { Page, Locator } from '@playwright/test'
import { TESTID } from '../selectors'

export class TasksPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Tasks' }) }
  get addTaskButton() { return this.page.getByRole('button', { name: /Add Task/ }) }
  get wallDisplayButton() { return this.page.getByRole('button', { name: /Wall Display/i }).or(this.page.locator('button[title="Wall Display"]')) }
  get exitWallButton() { return this.page.getByRole('button', { name: /Exit Wall Display/ }) }
  get emptyState() { return this.page.getByText('No tasks yet') }

  // Task form dialog
  get taskTitleInput() { return this.page.getByLabel('Title') }
  get taskDescriptionInput() { return this.page.getByLabel('Description') }
  get starValueInput() { return this.page.getByLabel('Star value') }
  get createTaskButton() { return this.page.getByRole('button', { name: 'Create Task' }) }
  get saveChangesButton() { return this.page.getByRole('button', { name: 'Save Changes' }) }
  get dialogTitle() { return this.page.getByRole('heading', { name: /New Task|Edit Task/ }) }

  // --- Actions ---
  async goto() {
    await this.page.goto('/tasks')
  }

  async openNewTaskForm() {
    await this.addTaskButton.click()
  }

  async createTask(title: string, options?: {
    description?: string
    starValue?: number
  }) {
    await this.openNewTaskForm()
    await this.page.waitForSelector('[role="dialog"]')
    await this.taskTitleInput.fill(title)
    if (options?.description) {
      await this.taskDescriptionInput.fill(options.description)
    }
    if (options?.starValue) {
      await this.starValueInput.fill(String(options.starValue))
    }
    await this.createTaskButton.click()
  }

  // TODO(testid): needs data-testid="task-card" (TESTID.taskCard) on the task row
  // in src/components/tasks/tasks-view.tsx. `div:has-text(...)` matches the row
  // *and* every ancestor div up to <body>, so .first() here means "outermost
  // match", i.e. almost certainly the wrong element.
  getTaskByTitle(title: string): Locator {
    return this.page.getByTestId(TESTID.taskCard).filter({ hasText: title })
  }

  // TODO(testid): needs data-testid="task-checkbox" (TESTID.taskCheckbox) on the
  // completion button in src/components/tasks/tasks-view.tsx. It is an unlabelled
  // icon button, so it has no accessible name to match on.
  getTaskCheckbox(title: string): Locator {
    return this.getTaskByTitle(title).getByTestId(TESTID.taskCheckbox)
  }

  async completeTask(title: string) {
    await this.getTaskCheckbox(title).click()
  }

  // Member filter chips are plain text buttons, so the exact accessible name is
  // enough — no substring matching, no index.
  getFilterChip(name: string): Locator {
    return this.page.getByRole('button', { name, exact: true })
  }

  async filterBy(name: string) {
    await this.getFilterChip(name).click()
  }

  async toggleWallDisplay() {
    await this.wallDisplayButton.click()
  }
}
