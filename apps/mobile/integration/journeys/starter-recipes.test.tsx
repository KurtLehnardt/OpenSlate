/** Starter recipes (issue #531): from All recipes to a household that has recipes to cook, plan and search. */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { STARTER_RECIPES } from '../../lib/starter-recipes/data'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const NOW = '2026-10-14T11:00:00'
const ALL = STARTER_RECIPES.map((r) => r.title)

const seed =
  (settings?: object, titles: string[] = []): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const household_id = (await ctx.repos.households.get())!.id
    if (settings) await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify(settings)])
    for (const title of titles) {
      await ctx.repos.recipes.create({ household_id, title, description: null, ingredients: [{ item: '1 egg', quantity: '', unit: '' }], instructions: [], tags: [], source: 'manual' })
    }
  }

const stored = (app: App) => app.db.all<{ title: string }>('SELECT title FROM recipes ORDER BY rowid').map((r) => r.title)
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[role="checkbox"]'))
const titleOf = (row: HTMLElement) => ALL.find((t) => row.getAttribute('aria-label')!.startsWith(t))!
const ticked = () => rows().filter((r) => r.getAttribute('aria-checked') === 'true').map(titleOf)
const row = (app: App, title: string) => app.screen.getByLabel(new RegExp(`^${title}\\.`)) as HTMLElement

const open = async (app: App) => {
  await app.navigate('/recipe')
  await app.press('Starter recipes')
  expect(app.route().pathname).toBe('/recipe/starter')
}

describe('starter recipes', () => {
  it('an empty household adds all 16 from the empty list, and adding again offers nothing', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await app.navigate('/recipe')
    await app.press('Add some starter recipes')
    expect(rows().map(titleOf)).toEqual(ALL)
    expect(ticked()).toEqual(ALL)
    expect(stored(app)).toEqual([])

    app.natives.announcements.length = 0
    await app.press('Add 16 recipes')
    expect(app.route().pathname).toBe('/recipe')
    expect(app.natives.announcements).toEqual(['Added 16 recipes.'])
    expect(stored(app)).toEqual(ALL)
    // Stored as the recipe form stores them, and logged for household sync.
    const pancakes = app.db.get<{ ingredients: string; instructions: string; tags: string; source: string; description: string }>(
      "SELECT ingredients, instructions, tags, source, description FROM recipes WHERE title = 'Fluffy pancakes'",
    )!
    expect(JSON.parse(pancakes.ingredients)[0]).toEqual({ item: '2 cups all-purpose wheat flour', quantity: '', unit: '' })
    expect(JSON.parse(pancakes.instructions)).toEqual([...STARTER_RECIPES[0].instructions])
    expect(JSON.parse(pancakes.tags)).toEqual(['Breakfast', 'Vegetarian', 'Kid-friendly'])
    expect(pancakes).toMatchObject({ source: 'manual', description: STARTER_RECIPES[0].description })
    expect(app.db.all("SELECT 1 FROM change_log WHERE table_name = 'recipes'")).toHaveLength(16)
    expect(app.screen.getByLabel('Open recipe: Turkey chili')).toBeTruthy()
    expect(app.screen.queryByLabel('Add some starter recipes')).toBeNull()

    await app.press('Starter recipes')
    expect(ticked()).toEqual([])
    expect(rows().every((r) => r.getAttribute('aria-disabled') === 'true' && r.getAttribute('aria-label')!.includes('Already added'))).toBe(true)
    expect(app.screen.getByText('You already have all of these.')).toBeTruthy()
    expect(app.screen.getByLabel('Add recipes').getAttribute('aria-disabled')).toBe('true')
  })

  it('leaves out what is unticked and what is there already, and changes no recipe of the family', async () => {
    const app = await renderApp({ seed: seed(undefined, ['pancakes', '  turkey CHILI ']), now: NOW })
    const own = () => app.db.all('SELECT * FROM recipes WHERE title IN (?, ?) ORDER BY title', 'pancakes', '  turkey CHILI ')
    const before = own()
    await open(app)
    expect(row(app, 'Turkey chili').getAttribute('aria-label')).toContain('Turkey chili. Already added.')
    expect(row(app, 'Turkey chili').getAttribute('aria-disabled')).toBe('true')

    await app.press(row(app, 'Lentil soup'))
    expect(row(app, 'Lentil soup').getAttribute('aria-checked')).toBe('false')
    await app.press('Add 14 recipes')

    expect(stored(app)).toEqual(['pancakes', '  turkey CHILI ', ...ALL.filter((t) => t !== 'Lentil soup' && t !== 'Turkey chili')])
    expect(own()).toEqual(before)
    await app.press('Starter recipes')
    expect(ticked()).toEqual(['Lentil soup'])
    expect(app.screen.getByLabel('Add 1 recipe')).toBeTruthy()
  })

  it.each([
    ['nuts', { meal_plan: { exclude_ingredients: ['nut'] } }, /Possibly contains nut/, 'Overnight oats', 15],
    ['milk', { meal_plan: { exclude_ingredients: ['milk'] } }, /Possibly contains milk/, 'Fluffy pancakes', 6],
    ['meat and fish', { meal_preferences: { dietary_restrictions: ['vegetarian'] } }, /Not vegetarian/, 'Turkey chili', 8],
  ])('a household that leaves out %s sees why, and gets only the rest', async (_name, settings, reason, refused, count) => {
    const app = await renderApp({ seed: seed(settings), now: NOW })
    await open(app)
    expect(row(app, refused).getAttribute('aria-label')).toMatch(reason)
    expect(row(app, refused).getAttribute('aria-checked')).toBe('false')
    expect(app.screen.text()).toContain('not an allergy guarantee')
    expect(ticked()).toHaveLength(count)

    await app.press(`Add ${count} recipes`)
    expect(stored(app)).toHaveLength(count)
    expect(stored(app)).not.toContain(refused)
  })

  it('selects nothing when the food settings cannot be read, and says why', async () => {
    const app = await renderApp({ seed: seed({ meal_plan: { exclude_ingredients: 'nuts' } }), now: NOW })
    await open(app)
    expect(app.screen.getByText(/food settings could not be read\. Nothing is selected/)).toBeTruthy()
    expect(ticked()).toEqual([])
    expect(app.screen.getByLabel('Add recipes').getAttribute('aria-disabled')).toBe('true')

    await app.press(row(app, 'Lentil soup'))
    await app.press('Add 1 recipe')
    expect(stored(app)).toEqual(['Lentil soup'])
  })

  it('an allergy that arrives while the screen is open unticks what it concerns', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await open(app)
    const repos = await app.repos()
    // Another device leaves out nuts.
    await act(async () => void (await repos.households.patchSettings({ meal_plan: { exclude_ingredients: ['nut'] } })))
    await app.waitForIdle()
    expect(row(app, 'Overnight oats').getAttribute('aria-checked')).toBe('false')
    expect(app.screen.getByLabel('Add 15 recipes')).toBeTruthy()
  })

  it('says how many were added when saving fails, and a second tap adds only the rest', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await open(app)
    const recipes = (await app.repos()).recipes
    const create = recipes.create.bind(recipes)
    let calls = 0
    const spy = vi.spyOn(recipes, 'create').mockImplementation(async (input) => {
      if (++calls === 4) throw new Error('disk full')
      return create(input)
    })
    app.allowConsoleError(/disk full/)

    await app.press('Add 16 recipes')
    const alert = app.natives.alerts.at(-1)!
    expect([alert.title, alert.message]).toEqual(['Could not add all the recipes', 'Added 3 of 16 recipes. Tap Add again to add the rest.'])
    await app.answerAlert('OK')
    expect(app.route().pathname).toBe('/recipe/starter')
    expect(stored(app)).toEqual(ALL.slice(0, 3))
    expect(rows().filter((r) => r.getAttribute('aria-label')!.includes('Already added'))).toHaveLength(3)

    spy.mockRestore()
    await app.press('Add 13 recipes')
    expect(app.route().pathname).toBe('/recipe')
    expect(stored(app)).toEqual(ALL)
  })

  it('a double tap adds each recipe once and closes only this screen', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await open(app)
    app.natives.announcements.length = 0
    const button = app.screen.getByLabel('Add 16 recipes') as HTMLElement
    await act(async () => {
      button.click()
      button.click()
    })
    await app.waitForIdle()

    expect(stored(app)).toEqual(ALL)
    expect(app.route().pathname).toBe('/recipe')
    expect(app.natives.announcements).toEqual(['Added 16 recipes.'])
  })

  it('stays busy after a second tap, until the first one has saved', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await open(app)
    const recipes = (await app.repos()).recipes
    const create = recipes.create.bind(recipes)
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const spy = vi.spyOn(recipes, 'create').mockImplementationOnce(async (input) => {
      await held
      return create(input)
    })
    const button = app.screen.getByLabel('Add 16 recipes') as HTMLElement
    // Both taps land before the screen is drawn again, so the disabled button cannot stop the second.
    await act(async () => {
      button.click()
      button.click()
    })

    expect(app.screen.getByLabel('Add 16 recipes').getAttribute('aria-disabled')).toBe('true')
    expect(rows().every((r) => r.getAttribute('aria-disabled') === 'true')).toBe(true)
    await act(async () => release())
    await app.waitForIdle()
    expect(spy).toHaveBeenCalledTimes(16)
    expect(stored(app)).toEqual(ALL)
    expect(app.route().pathname).toBe('/recipe')
  })

  it('the new recipes are found by "What can I make?" and planned by Plan my week', async () => {
    const app = await renderApp({ seed: seed(), now: NOW })
    await open(app)
    await app.press('Add 16 recipes')

    await app.press('What can I make?')
    await app.type('Add an ingredient', 'salmon, green beans, lemon')
    await app.press('Show ideas')
    expect(app.screen.getByLabel(/^Baked salmon with green beans\./)).toBeTruthy()

    await app.press('Back')
    await app.press('Back')
    await app.press('Meals tab')
    await app.press('Plan week')
    const planned = Array.from(document.querySelectorAll('[aria-label^="Swap "]'), (e) => e.getAttribute('aria-label')!.split(', ')[1])
    expect(planned.length).toBeGreaterThan(0)
    const dinners = STARTER_RECIPES.filter((r) => r.tags.includes('Dinner')).map((r) => r.title)
    // Dinners only: no breakfast and no rolls.
    for (const title of planned) expect(dinners).toContain(title)
    await app.press(`Apply plan, ${planned.length} meals`)
    expect(app.db.all<{ title: string }>('SELECT title FROM meals ORDER BY date').map((r) => r.title)).toEqual(planned)
    await app.advance(11_000) // the calendar's read-ahead of app start ends
  })
})
