/** All recipes from the settings: More, Tasks & meals, All recipes, and back to the settings. */
import { expect, it } from 'vitest'
import { renderApp } from '../harness/app'

it.each([
  // The wall iPad opens the category beside the More list; a phone opens it as a screen of its own.
  { device: 'ipad' as const, back: '/more' },
  { device: 'iphone' as const, back: '/settings/menu/tasks-meals' },
])('Settings, Tasks & meals opens All recipes on the $device, and Back returns to it', async ({ device, back }) => {
  const app = await renderApp({ seed: 'household', device })
  await app.press('More options tab')
  await app.press('Tasks & meals')
  await app.press('All recipes')
  expect(app.route().file).toBe('app/recipe/index.tsx')
  expect(app.screen.getByLabel('Search recipes')).toBeTruthy()

  await app.press('Back')
  expect(app.route().pathname).toBe(back)
  expect(app.screen.getByLabel('Meal categories')).toBeTruthy()
})
