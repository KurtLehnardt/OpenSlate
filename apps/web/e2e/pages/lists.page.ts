import type { Page, Locator } from '@playwright/test'
import { TESTID } from '../selectors'

export class ListsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Lists' }) }
  // Two "+ New List" buttons render at the same time whenever the household has
  // no lists (the page header and the empty-state CTA), and they are identical in
  // role, name and text. .first() is the page-header one; kept deliberately.
  get newListButton() { return this.page.getByRole('button', { name: /New List/ }).first() }
  get emptyState() { return this.page.getByText('No lists yet') }
  get selectListPrompt() { return this.page.getByText('Select a list') }

  // List form dialog
  // The dialog's input is associated with <Label htmlFor="list-name">Name</Label>,
  // so the label is a precise handle and the positional fallback can go.
  get listNameInput() { return this.page.getByRole('dialog').getByLabel('Name', { exact: true }) }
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

  // TODO(testid): needs data-testid="list-card" (TESTID.listCard) on the list row
  // in src/components/lists/lists-view.tsx. `div:has-text(...)` matches the row and
  // every ancestor div, so .first() resolved to the outermost container.
  getListByName(name: string): Locator {
    return this.page.getByTestId(TESTID.listCard).filter({ hasText: name })
  }

  async selectList(name: string) {
    await this.getListByName(name).click()
  }

  // The add-item field is the only input with this placeholder, so an exact
  // placeholder match removes the two-way OR and the index.
  getAddItemInput(): Locator {
    return this.page.getByPlaceholder('Add item...', { exact: true })
  }

  async addItem(text: string) {
    const input = this.getAddItemInput()
    await input.fill(text)
    await input.press('Enter')
  }

  // TODO(testid): needs data-testid="list-item" (TESTID.listItem) on the item row
  // in src/components/lists/list-items.tsx — same ancestor-matching problem as
  // getListByName above.
  getItemByText(text: string): Locator {
    return this.page.getByTestId(TESTID.listItem).filter({ hasText: text })
  }

  // TODO(testid): needs data-testid="list-item-checkbox" (TESTID.listItemCheckbox)
  // on the toggle inside that row; it is an unlabelled icon button with no
  // accessible name.
  getItemCheckbox(text: string): Locator {
    return this.getItemByText(text).getByTestId(TESTID.listItemCheckbox)
  }

  async toggleItem(text: string) {
    await this.getItemCheckbox(text).click()
  }
}
