import type { Page, Locator } from '@playwright/test'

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

  getTaskByTitle(title: string): Locator {
    return this.page.locator(`div:has-text("${title}")`).first()
  }

  getTaskCheckbox(title: string): Locator {
    // The checkbox is a button sibling of the title text
    return this.page.locator(`div:has(> div .font-medium:text-is("${title}")) button`).first()
  }

  async completeTask(title: string) {
    await this.getTaskCheckbox(title).click()
  }

  getFilterChip(name: string): Locator {
    return this.page.locator(`button:has-text("${name}")`).first()
  }

  async filterBy(name: string) {
    await this.getFilterChip(name).click()
  }

  async toggleWallDisplay() {
    await this.wallDisplayButton.click()
  }
}
