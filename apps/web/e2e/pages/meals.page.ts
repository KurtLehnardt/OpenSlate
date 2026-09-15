import type { Page, Locator } from '@playwright/test'
import { TESTID } from '../selectors'

export class MealsPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get heading() { return this.page.getByRole('heading', { name: 'Meals' }) }
  // TODO(testid): needs data-testid="meals-prev-week" / "meals-next-week"
  // (TESTID.mealsPrevWeek / TESTID.mealsNextWeek) on the week-nav buttons in
  // src/components/meals/meals-view.tsx. They are icon-only <Button size="icon">
  // with no aria-label and no text, so they have no accessible name at all; the
  // lucide class name plus document order is the only handle available today.
  get prevWeekButton() { return this.page.locator('button:has(svg.lucide-chevron-left)').first() }
  get nextWeekButton() { return this.page.locator('button:has(svg.lucide-chevron-right)').first() }
  get weekLabel() { return this.page.locator('span:has-text("Week of")') }
  get recipesButton() { return this.page.getByRole('button', { name: /Recipes/ }) }
  get generateWeekButton() { return this.page.getByRole('button', { name: /Generate Week/ }) }
  get backToMealsButton() { return this.page.getByRole('button', { name: /Back to Meals/ }) }

  // Desktop grid
  get desktopGrid() { return this.page.locator('.hidden.md\\:grid') }

  // Meal type labels.
  // Both layouts are always in the DOM (one hidden with CSS), and the md:hidden
  // mobile layout repeats every meal-type label once per day card — eight
  // "Breakfast" nodes in total. Scoping to the desktop grid, where each label
  // appears exactly once, replaces the old page-wide .first().
  get breakfastLabel() { return this.desktopGrid.getByText('Breakfast', { exact: true }) }
  get lunchLabel() { return this.desktopGrid.getByText('Lunch', { exact: true }) }
  get dinnerLabel() { return this.desktopGrid.getByText('Dinner', { exact: true }) }
  get snackLabel() { return this.desktopGrid.getByText('Snack', { exact: true }) }

  /** Weekday header cell ("Sun" … "Sat") in the desktop grid. */
  dayHeader(dayName: string): Locator {
    return this.desktopGrid.getByText(dayName, { exact: true })
  }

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

  // TODO(testid): needs data-testid="meal-cell" (TESTID.mealCell) on the cell in
  // src/components/meals/meal-cell.tsx. Neither `meal-cell` nor `data-meal-cell`
  // exists in the components today — the previous class-fragment guess matched
  // nothing while looking as though it did.
  getMealCells(): Locator {
    return this.page.getByTestId(TESTID.mealCell)
  }
}
