/** Import from a file or pasted text that holds several recipes. */
import { act } from 'react'
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { fakeFs } from '../harness/files'
import { longText, typeLong } from '../harness/long-text'

const recipe = (title: string, line: string) =>
  `# ${title}\n\n## Ingredients\n- ${line}\n- 2 eggs\n\n## Method\n1. Mix it all in a bowl.\n2. Bake it for 20 minutes.\n`
const THREE = `# Family recipes\nWritten down in the summer.\n\n${[recipe('Pancakes', '2 cups flour'), recipe('Waffles', '3 cups flour'), recipe('Crepes', '4 cups flour')]
  .join('\n')
  .replace(/^#/gm, '##')}`

async function importFile(text: string, device: 'ipad' | 'iphone' = 'ipad', before?: (app: App) => Promise<void>) {
  const app = await renderApp({ device })
  await before?.(app)
  app.natives.pickers.documents.push({ name: 'recipes.md', text })
  await app.navigate('/recipe')
  await app.press('Import a recipe')
  await app.press('From a file')
  expect([...fakeFs().files.keys()].filter((f) => f.startsWith('/cache/DocumentPicker'))).toEqual([])
  return app
}

const LINE = 'This text may hold 3 recipes. Show them'
/** A text that only looks like several recipes opens as one, and the line on the form opens the list. */
async function importList(...args: Parameters<typeof importFile>) {
  const app = await importFile(...args)
  expect(app.route().pathname).toBe('/recipe/new')
  await app.press(LINE)
  return app
}
/** Each recipe has its own label, so the list opens by itself. */
const LABELLED = ['Pancakes', 'Waffles', 'Crepes']
  .map((t, i) => `Recipe ${i + 1}: ${t}\n\nIngredients\n${i + 2} cups flour\n2 eggs\n\nMethod\nMix it all and bake it for 20 minutes.\n`)
  .join('\n')

/** A person reads the next recipe first. A minute also ends the timers of the calendar tab underneath. */
const READING_MS = 60_000
/** Saves, and lets the moment pass in which Save on the next recipe counts as a double tap. */
async function saveAndNext(app: App) {
  await app.press('Save recipe and show the next one')
  await app.advance(READING_MS)
}
async function twice(app: App, button: string) {
  const el = app.screen.getAllPressable(button)[0]
  await act(async () => {
    el.click()
    el.click()
  })
  await app.waitForIdle()
}
const field = (app: App, label: string) =>
  /^(Ingredients|Instructions)/.test(label) ? longText(app, label) : app.screen.fields().find((f) => f.getAttribute('aria-label') === label)!.value
const saved = (app: App) => app.db.all<{ title: string }>('SELECT title FROM recipes ORDER BY created_at, rowid').map((r) => r.title)
const ticked = (app: App) => app.screen.getAllByLabel(/^Choose (Pancakes|Waffles|Crepes)$/).map((e) => [e.getAttribute('aria-label')!.slice(7), e.getAttribute('aria-checked')])

it.each(['ipad', 'iphone'] as const)('a file with three recipes: two are saved one after the other, and the third is named on the way out (%s)', async (device) => {
  const app = await importList(THREE, device)
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(ticked(app)).toEqual([['Pancakes', 'true'], ['Waffles', 'true'], ['Crepes', 'true']])
  // What belongs to no recipe is shown, not dropped in silence.
  expect(app.screen.text()).toContain('Written down in the summer.')
  expect(saved(app)).toEqual([])

  await app.press('Check 3 recipes')
  expect(field(app, 'Recipe title')).toBe('Pancakes')
  expect(app.screen.text()).toContain('Recipe 1 of 3')
  expect(field(app, 'Ingredients, one per line')).toBe('2 cups flour\n2 eggs')
  expect(saved(app)).toEqual([])

  await saveAndNext(app)
  expect(field(app, 'Recipe title')).toBe('Waffles')
  expect(field(app, 'Ingredients, one per line')).toBe('3 cups flour\n2 eggs')
  expect(app.screen.text()).toContain('Recipe 2 of 3')
  expect(app.natives.announcements).toContain('Pancakes saved. Here is the next recipe.')
  expect(saved(app)).toEqual(['Pancakes'])
  await app.type('Recipe title', 'Belgian waffles')
  await saveAndNext(app)

  // Unchanged, so going back asks nothing: the recipe is still in the list.
  expect(field(app, 'Recipe title')).toBe('Crepes')
  await app.press('Back to the list without saving')
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(app.screen.text()).toContain('2 of 3 saved')
  expect(app.natives.announcements).toContain('2 of 3 saved')
  expect(app.screen.getByLabel('Open Pancakes, Saved')).toBeTruthy()
  expect(app.screen.getByLabel('Open Waffles, Saved')).toBeTruthy()

  // The native back button and the swipe cannot ask, so they are off while there is something to lose.
  expect(app.screen.getByTestId('stack-header').textContent).not.toContain('Back')
  expect(app.screen.getByTestId('stack-header').getAttribute('data-value')).toBe('no swipe back')
  await app.press('Back')
  const alert = app.natives.alerts.find((a) => a.open)!
  expect(alert.title).toBe('Leave 1 recipe out?')
  expect(alert.message).toBe('"Crepes" is not saved. To get it later, import the text again. The 2 recipes that you saved stay.')
  await app.answerAlert('Stay')
  expect(app.route().pathname).toBe('/recipe/import-list')
  await app.press('Back')
  await app.answerAlert('Leave')
  expect(app.route().pathname).toBe('/recipe')
  expect(saved(app)).toEqual(['Pancakes', 'Belgian waffles'])
})

it('all chosen recipes are saved: the list says so and closes without a question', async () => {
  const app = await importList(THREE)
  await app.press('Choose Waffles')
  await app.press('Check 2 recipes')
  await saveAndNext(app)
  expect(field(app, 'Recipe title')).toBe('Crepes')
  await app.press('Save recipe')
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(app.screen.text()).toContain('2 of 3 saved')
  expect(app.screen.getByTestId('stack-header').textContent).toContain('Back')
  await app.press('Done')
  expect(app.route().pathname).toBe('/recipe')
  expect(saved(app)).toEqual(['Pancakes', 'Crepes'])
})

it('a tap on a name opens that recipe alone; a saved one opens the recipe itself', async () => {
  const app = await importList(THREE)
  await app.press('Check Waffles')
  expect(field(app, 'Recipe title')).toBe('Waffles')
  expect(app.screen.text()).not.toContain('Recipe 1 of')
  await app.press('Save recipe')
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(ticked(app)).toEqual([['Pancakes', 'true'], ['Crepes', 'true']])
  await app.press('Open Waffles, Saved')
  const id = app.db.get<{ id: string }>('SELECT id FROM recipes')!.id
  expect(app.route().pathname).toBe(`/recipe/${id}`)
  await app.press('Back')
  expect(app.screen.has('Check 2 recipes')).toBe(true)
})

it('changes to a listed recipe are not thrown away without a question', async () => {
  const app = await importList(THREE)
  await app.press('Check Waffles')
  await app.type('Recipe title', 'Belgian waffles')
  await app.press('Back to the list without saving')
  expect(app.natives.alerts.find((a) => a.open)!.title).toBe('Discard your changes?')
  await app.answerAlert('Keep editing')
  expect(field(app, 'Recipe title')).toBe('Belgian waffles')
  await app.press('Back to the list without saving')
  await app.answerAlert('Discard')
  await app.press('Check Waffles')
  expect(field(app, 'Recipe title')).toBe('Waffles')
})

it('the same file a second time: a recipe with a known name is marked and not chosen', async () => {
  const app = await importList(THREE, 'ipad', async (a) => {
    const household = a.db.get<{ id: string }>('SELECT id FROM households')!.id
    await (await a.repos()).recipes.create({ household_id: household, title: 'pancakes', ingredients: [], instructions: [], tags: [], source: 'manual' } as never)
    await a.waitForIdle()
  })
  expect(app.screen.getByLabel('Check Pancakes, You have a recipe with this name')).toBeTruthy()
  expect(ticked(app)).toEqual([['Pancakes', 'false'], ['Waffles', 'true'], ['Crepes', 'true']])
  await app.press('Choose all recipes')
  expect(app.screen.has('Check 3 recipes')).toBe(true)
  await app.press('Choose none of the recipes')
  await app.press('Done')
  expect(app.route().pathname).toBe('/recipe')
})

it('a recipe that was just saved under the name of another one does not mark that one as known', async () => {
  const app = await importList(THREE)
  await app.press('Check Waffles')
  await app.type('Recipe title', 'Crepes')
  await app.press('Save recipe')
  expect(app.screen.getByLabel('Open Waffles, Saved')).toBeTruthy()
  expect(app.screen.getByLabel('Check Crepes')).toBeTruthy()
  expect(ticked(app)).toEqual([['Pancakes', 'true'], ['Crepes', 'true']])
})

it('a text that only looks like several recipes opens as one, with a line that opens the list', async () => {
  const app = await importFile(THREE)
  expect(app.route().pathname).toBe('/recipe/new')
  expect(field(app, 'Ingredients, one per line')).toBe('2 cups flour\n2 eggs\n3 cups flour\n2 eggs\n4 cups flour\n2 eggs')
  expect(app.screen.text()).toContain(LINE)
  expect(app.natives.announcements).toContain(LINE)

  // Nothing was changed, so nothing is asked.
  await twice(app, LINE)
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(app.screen.text()).toContain('This text may hold 3 recipes.')

  // And back: the same form, with the line again.
  await app.press('This is one recipe')
  expect(app.route().pathname).toBe('/recipe/new')
  expect(field(app, 'Ingredients, one per line')).toContain('4 cups flour')
  await app.press(LINE)
  await app.press('This is one recipe')
  await app.press('Save recipe')
  expect(app.route().pathname).toBe('/recipe')
  expect(saved(app)).toHaveLength(1)
})

it('the line asks before it throws changes away', async () => {
  const app = await importFile(THREE)
  await app.type('Recipe title', 'Summer pancakes')
  await app.press(LINE)
  expect(app.natives.alerts.find((a) => a.open)!.title).toBe('Discard your changes?')
  await app.answerAlert('Keep editing')
  expect(app.route().pathname).toBe('/recipe/new')
  expect(field(app, 'Recipe title')).toBe('Summer pancakes')
  await app.press(LINE)
  await app.answerAlert('Discard')
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(app.natives.alerts.filter((a) => a.open)).toEqual([])
})

it('"This is one recipe" also works after a recipe was saved, and says that it stays', async () => {
  const app = await importList(THREE)
  await app.press('Check Waffles')
  await app.press('Save recipe')
  await app.press('This is one recipe')
  expect(app.natives.alerts.find((a) => a.open)!.message).toBe('The recipe that you saved stays. The form then holds the whole text.')
  await app.answerAlert('Cancel')
  expect(app.route().pathname).toBe('/recipe/import-list')
  await app.press('This is one recipe')
  await app.answerAlert('Open')
  expect(app.route().pathname).toBe('/recipe/new')
  expect(field(app, 'Ingredients, one per line')).toContain('4 cups flour')
  // The list would no longer know what was saved, so the form does not offer it again.
  expect(app.screen.text()).not.toContain(LINE)
  expect(saved(app)).toEqual(['Waffles'])
})

it('a text that labels its recipes opens the list by itself', async () => {
  const app = await importFile(LABELLED)
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(app.screen.text()).toContain('This text holds 3 recipes.')
  await app.press('This is one recipe')
  expect(app.route().pathname).toBe('/recipe/new')
  await app.press(LINE)
  expect(app.route().pathname).toBe('/recipe/import-list')
})

it('a file with one recipe opens the review form as before', async () => {
  const app = await importFile(recipe('Pancakes', '2 cups flour'))
  expect(app.route().pathname).toBe('/recipe/new')
  expect(app.screen.text()).not.toContain('Show them')
  expect(field(app, 'Recipe title')).toBe('Pancakes')
  expect(app.screen.text()).toContain('Nothing is saved until you tap Save Recipe; Cancel discards it.')
  await app.press('Cancel import and discard')
  expect(app.natives.alerts.find((a) => a.open)!.title).toBe('Discard this recipe?')
  await app.answerAlert('Discard')
  expect(saved(app)).toEqual([])
})

it.each([
  ['labelled', true],
  ['a guess', false],
] as const)('pasted text gives the same, also from the New Recipe form (%s)', async (_, labelled) => {
  const app = await renderApp()
  await app.navigate('/recipe')
  await app.press('Create a new recipe')
  await app.press('Import a recipe')
  await app.press('Paste text')
  await typeLong(app, 'Recipe text to import', labelled ? LABELLED : THREE)
  await app.press('Continue to review')
  if (!labelled) {
    expect(app.route().pathname).toBe('/recipe/new')
    await app.press(LINE)
  }
  expect(app.route().pathname).toBe('/recipe/import-list')
  await app.press('Check 3 recipes')
  await saveAndNext(app)
  await saveAndNext(app)
  await app.press('Save recipe')
  expect(saved(app)).toEqual(['Pancakes', 'Waffles', 'Crepes'])
  await app.press('Done')
  expect(app.route().pathname).toBe('/recipe')
})

it('a double tap opens one form and saves one recipe', async () => {
  const app = await importList(THREE)
  await twice(app, 'Check 3 recipes')
  await twice(app, 'Save recipe and show the next one')
  expect(field(app, 'Recipe title')).toBe('Waffles')
  // The second half of a double tap can land on Save of the next recipe, which nobody has checked yet.
  await app.press('Save recipe and show the next one')
  expect(saved(app)).toEqual(['Pancakes'])
  await app.advance(READING_MS)
  await saveAndNext(app)
  await twice(app, 'Save recipe')
  expect(app.route().pathname).toBe('/recipe/import-list')
  expect(saved(app)).toEqual(['Pancakes', 'Waffles', 'Crepes'])
  expect(ticked(app)).toEqual([])
  await twice(app, 'Done')
  expect(app.route().pathname).toBe('/recipe')
})

it('a double tap on a name, a saved recipe or "This is one recipe" opens one screen', async () => {
  const app = await importList(THREE)
  await twice(app, 'Check Waffles')
  await app.press('Save recipe')
  expect(app.route().pathname).toBe('/recipe/import-list')
  await twice(app, 'Open Waffles, Saved')
  await app.press('Back')
  expect(app.route().pathname).toBe('/recipe/import-list')
  await app.press('Back')
  await app.answerAlert('Leave')
  app.natives.pickers.documents.push({ name: 'recipes.md', text: THREE })
  await app.press('Import a recipe')
  await app.press('From a file')
  await app.press(LINE)
  await twice(app, 'This is one recipe')
  await app.press('Save recipe')
  expect(app.route().pathname).toBe('/recipe')
  expect(saved(app)).toHaveLength(2)
})

it('a tag that is typed but not added counts as a change', async () => {
  const app = await importList(THREE)
  await app.press('Check Waffles')
  await app.press('Add tag')
  await app.type('Add tag', 'Brunch special')
  await app.press('Back to the list without saving')
  expect(app.natives.alerts.find((a) => a.open)!.title).toBe('Discard your changes?')
  await app.answerAlert('Discard')
  expect(app.route().pathname).toBe('/recipe/import-list')
})
