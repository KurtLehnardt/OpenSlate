/**
 * A long recipe text does not turn the page into a tall box that catches the scroll: the pages show a short
 * preview, and the whole text is edited behind Cancel and Save.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { longText } from '../harness/long-text'

const STEPS = Array.from({ length: 60 }, (_, i) => `Stir the pot for the ${i + 1}th time.`)
const RECIPE = `Long stew\n\nIngredients\n2 cups stock\n1 onion\n\nInstructions\n${STEPS.join('\n')}`

/** The names of the multiline fields that are on the page itself (the harness renders them as textareas). */
const tallFields = (app: App) => app.screen.fields().filter((f) => f.tagName === 'TEXTAREA').map((f) => f.getAttribute('aria-label'))

it.each(['ipad', 'iphone'] as const)('pastes a long recipe, reviews it and edits its steps (%s)', async (device) => {
  const app = await renderApp({ device })
  await app.navigate('/recipe/import')
  expect(tallFields(app)).toEqual([])

  await app.press('Recipe text to import')
  await app.type('Recipe text to import', RECIPE)
  await app.press('Cancel')
  await app.answerAlert('Discard')
  expect(longText(app, 'Recipe text to import')).toBe('')

  await app.press('Recipe text to import')
  await app.type('Recipe text to import', RECIPE)
  await app.press('Save')
  expect(longText(app, 'Recipe text to import')).toBe(RECIPE)
  expect(app.screen.has('More text')).toBe(true)
  expect(tallFields(app)).toEqual([])

  await app.press('Continue to review')
  expect(app.route().pathname).toBe('/recipe/new')
  // The description is the one short box that stays on the page.
  expect(tallFields(app)).toEqual(['Recipe description'])
  expect(longText(app, 'Instructions, one step per line')).toBe(STEPS.join('\n'))

  await app.press('Instructions, one step per line')
  await app.type('Instructions, one step per line', `${STEPS.join('\n')}\nServe.`)
  await app.press('Save')
  // Saving the text is not saving the recipe, and the review still asks before it is thrown away.
  expect(app.db.all('SELECT title FROM recipes')).toEqual([])
  await app.press('Cancel import and discard')
  await app.answerAlert('Keep editing')
  expect(longText(app, 'Instructions, one step per line')).toBe(`${STEPS.join('\n')}\nServe.`)

  await app.press('Save recipe')
  const row = app.db.get<{ instructions: string }>('SELECT instructions FROM recipes')!
  expect(JSON.parse(row.instructions)).toEqual([...STEPS, 'Serve.'])
})
