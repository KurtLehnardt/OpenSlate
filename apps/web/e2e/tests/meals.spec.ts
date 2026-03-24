import { test, expect } from '../fixtures/auth.fixture'
import { MealsPage } from '../pages/meals.page'

test.describe('Meals — Page structure', () => {
  test('meals page shows heading', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.heading).toBeVisible({ timeout: 10000 })
  })

  test('week navigation buttons are visible', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.prevWeekButton).toBeVisible({ timeout: 10000 })
    await expect(meals.nextWeekButton).toBeVisible()
  })

  test('week label shows current week', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.weekLabel).toBeVisible({ timeout: 10000 })
    // Should contain "Week of" text
    await expect(meals.weekLabel).toContainText('Week of')
  })

  test('recipes button is visible', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.recipesButton).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Meals — Week navigation', () => {
  test('clicking next changes week label', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.weekLabel).toBeVisible({ timeout: 10000 })
    const initialLabel = await meals.weekLabel.textContent()

    await meals.navigateWeek('next')

    // After navigation, the label should change
    await expect(meals.weekLabel).not.toHaveText(initialLabel!)
  })

  test('clicking prev changes week label', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.weekLabel).toBeVisible({ timeout: 10000 })
    const initialLabel = await meals.weekLabel.textContent()

    await meals.navigateWeek('prev')

    await expect(meals.weekLabel).not.toHaveText(initialLabel!)
  })
})

test.describe('Meals — Grid display', () => {
  test('desktop grid shows meal type labels', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    // On desktop viewport, meal type labels should be visible
    await expect(meals.breakfastLabel.first()).toBeVisible({ timeout: 10000 })
    await expect(meals.lunchLabel.first()).toBeVisible()
    await expect(meals.dinnerLabel.first()).toBeVisible()
    await expect(meals.snackLabel.first()).toBeVisible()
  })

  test('grid shows 7 day columns', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    // Day headers show weekday abbreviations
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    for (const day of dayNames) {
      await expect(page.getByText(day).first()).toBeVisible({ timeout: 10000 })
    }
  })
})

test.describe('Meals — Recipe browser', () => {
  test('clicking recipes button navigates to recipe browser', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await meals.openRecipeBrowser()

    await expect(meals.backToMealsButton).toBeVisible({ timeout: 5000 })
  })

  test('back button returns to meals grid', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await meals.openRecipeBrowser()
    await expect(meals.backToMealsButton).toBeVisible({ timeout: 5000 })

    await meals.backToMealsButton.click()
    await expect(meals.heading).toBeVisible({ timeout: 5000 })
  })
})

test.describe('Meals — Generate week', () => {
  test('generate week button is visible', async ({ authenticatedPage: page }) => {
    const meals = new MealsPage(page)
    await meals.goto()

    await expect(meals.generateWeekButton).toBeVisible({ timeout: 10000 })
  })
})
