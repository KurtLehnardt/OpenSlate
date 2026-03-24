import type { Page, Locator } from '@playwright/test'

export class ListsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Lists' }) }
  get newListButton() { return this.page.getByRole('button', { name: /New List/ }).first() }
  get emptyState() { return this.page.getByText('No lists yet') }
  get selectListPrompt() { return this.page.getByText('Select a list') }

  // List form dialog
  get listNameInput() { return this.page.getByLabel('Name').or(this.page.locator('[role="dialog"] input').first()) }
  get createListButton() { return this.page.getByRole('button', { name: /Create/i }) }
  get dialogTitle() { return this.page.getByRole('heading', { name: /New List|Edit List/ }) }

  // --- Actions ---
  async goto() {
    await this.page.goto('/lists')
  }

  async createList(name: string) {
    await this.newListButton.click()
    await this.page.waitForSelector('[role="dialog"]')
    await this.listNameInput.fill(name)
    await this.createListButton.click()
  }

  getListByName(name: string): Locator {
    return this.page.locator(`div:has-text("${name}")`).first()
  }

  async selectList(name: string) {
    await this.getListByName(name).click()
  }

  getAddItemInput(): Locator {
    return this.page.locator('input[placeholder*="Add"], input[placeholder*="item"]').first()
  }

  async addItem(text: string) {
    const input = this.getAddItemInput()
    await input.fill(text)
    await input.press('Enter')
  }

  getItemByText(text: string): Locator {
    return this.page.locator(`div:has-text("${text}")`).first()
  }

  getItemCheckbox(text: string): Locator {
    return this.page.locator(`div:has-text("${text}") button, div:has-text("${text}") input[type="checkbox"]`).first()
  }

  async toggleItem(text: string) {
    await this.getItemCheckbox(text).click()
  }
}
