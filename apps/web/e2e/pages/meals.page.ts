import type { Page, Locator } from '@playwright/test'

export class MealsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Meals' }) }
  get prevWeekButton() { return this.page.locator('button:has(svg.lucide-chevron-left)').first() }
  get nextWeekButton() { return this.page.locator('button:has(svg.lucide-chevron-right)').first() }
  get weekLabel() { return this.page.locator('span:has-text("Week of")') }
  get recipesButton() { return this.page.getByRole('button', { name: /Recipes/ }) }
  get generateWeekButton() { return this.page.getByRole('button', { name: /Generate Week/ }) }
  get backToMealsButton() { return this.page.getByRole('button', { name: /Back to Meals/ }) }

  // Desktop grid
  get desktopGrid() { return this.page.locator('.hidden.md\\:grid') }

  // Meal type labels
  get breakfastLabel() { return this.page.getByText('Breakfast') }
  get lunchLabel() { return this.page.getByText('Lunch') }
  get dinnerLabel() { return this.page.getByText('Dinner') }
  get snackLabel() { return this.page.getByText('Snack') }

  // --- Actions ---
  async goto() {
    await this.page.goto('/meals')
  }

  async navigateWeek(direction: 'prev' | 'next') {
    if (direction === 'prev') {
      await this.prevWeekButton.click()
    } else {
      await this.nextWeekButton.click()
    }
  }

  async openRecipeBrowser() {
    await this.recipesButton.click()
  }

  getMealCells(): Locator {
    return this.page.locator('[class*="meal-cell"], .rounded-lg.border.cursor-pointer, [data-meal-cell]')
  }
}
