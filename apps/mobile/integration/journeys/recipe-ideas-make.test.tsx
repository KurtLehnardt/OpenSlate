/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 7, "What can I make?". Typing, chips and
 * ideas, and the recipe screen shows the same counts. The clock is 14 October 2026.
 */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS, kvSet } from '../../lib/db/kv'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const NOW = '2026-10-14T11:00:00'

const RECIPES: Array<[string, string[], string[]?]> = [
  ['Omelet', ['2 eggs', '1 cup spinach', '50 g cheddar cheese']],
  ['Skillet', ['2 chicken thighs', '1 cup rice', '1 cup spinach', '1 lemon']],
  ['Pancakes', ['2 eggs', '1 cup flour', '1 cup milk', '1 tbsp butter', '1 tsp sugar', '1 cup berries'], ['breakfast']],
  ['Shrimp eggs', ['2 eggs', '200 g shrimp']],
  ['Beef stew', ['1 lb beef', '3 carrots']],
]

/** These recipes, shellfish left out, and these pantry items ([name, expires]). */
const seed =
  (pantry: Array<[string, string?]>, recipes = RECIPES): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const household_id = (await ctx.repos.households.get())!.id
    await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { exclude_ingredients: ['shellfish'] } })])
    for (const [title, lines, tags] of recipes) {
      await ctx.repos.recipes.create({
        household_id,
        title,
        description: null,
        ingredients: lines.map((item) => ({ item, quantity: '', unit: '' })),
        instructions: [],
        tags: tags ?? [],
        source: 'manual',
      })
    }
    for (const [name, expires_on] of pantry) await ctx.repos.pantry.upsert({ household_id, name, ...(expires_on ? { expires_on } : {}) })
  }

const STOCKED: Array<[string, string?]> = [['spinach', '2026-10-15'], ['eggs', '2026-10-28'], ['rice'], ['cheddar cheese'], ['onions'], ['carrots']]

const chips = (app: App) =>
  app.screen
    .buttons()
    .filter((l) => l.endsWith(', chosen'))
    .map((l) => l.replace(', chosen', ''))
/** The labels of the idea cards, top to bottom. */
const ideas = (app: App) => app.screen.buttons().filter((l) => RECIPES.some(([title]) => l.startsWith(`${title}.`)))
const fieldValue = (app: App) => (app.screen.fields().find((f) => f.getAttribute('aria-label') === 'Add an ingredient') as HTMLInputElement).value
const pantryNames = (app: App) => app.db.all<{ name: string }>('SELECT name FROM pantry_items ORDER BY name').map((r) => r.name)

describe('journey 7: what can I make', () => {
  it('pantry and typing fill the chips, the ideas are grouped, and the recipe shows the same counts', async () => {
    const app = await renderApp({ seed: seed(STOCKED), now: NOW })
    await app.navigate('/recipe')
    await app.press('What can I make?')
    expect(app.route().pathname).toBe('/recipe/ideas')

    // What expires within 3 days is chosen, the rest is offered. Nothing is listed before "Show ideas".
    expect(chips(app)).toEqual(['spinach'])
    expect(app.screen.queryByLabel('eggs, not chosen')).toBeTruthy()
    expect(app.screen.queryByLabel('Speak')).toBeNull()
    expect(app.screen.queryByLabel('Photo')).toBeNull()
    expect(ideas(app)).toEqual([])

    await app.press('Type')
    await app.type('Add an ingredient', 'chick')
    await app.press('chicken thighs, not chosen') // suggested: the Skillet uses it
    expect(fieldValue(app)).toBe('')
    await app.press('chicken thighs, chosen')
    await app.type('Add an ingredient', '2 cups chicken')
    await app.submit('Add an ingredient')
    // What is still in the field counts too.
    await app.type('Add an ingredient', 'eggs')
    await app.press('Show ideas')
    expect(chips(app)).toEqual(['spinach', 'chicken', 'eggs'])

    expect(app.screen.text()).toContain('Ready to cook')
    expect(app.screen.text()).toContain('1 to 3 things to buy')
    expect(app.screen.text()).toContain('More to buy')
    expect(ideas(app)).toEqual([
      'Omelet. You have everything. Use the spinach by tomorrow.',
      'Skillet. You have 2 of 4 ingredients. Use the spinach by tomorrow. To buy: chicken thighs, lemon. Needs chicken thighs. You said chicken.',
      // A breakfast is listed too. 1 of 6 on hand is below half, so no count is said.
      'Pancakes. Not planned in the last year.',
    ])
    // Shellfish is left out, whatever was chosen.
    expect(app.screen.text()).not.toContain('Shrimp eggs')

    // The recipe counts what was chosen as on hand: the same 2 of 4.
    await app.press(ideas(app)[1])
    expect(app.screen.getByText('2 on hand, 2 missing')).toBeTruthy()
    expect(app.screen.queryByLabel('2 chicken thighs, missing')).toBeTruthy()

    // Opened from elsewhere it counts the pantry only.
    const id = app.db.get<{ id: string }>("SELECT id FROM recipes WHERE title = 'Skillet'")!.id
    await app.press('Back')
    await app.press('Back')
    await app.navigate(`/recipe/${id}`)
    expect(app.screen.getByText('2 in pantry, 2 missing')).toBeTruthy()
  })

  it('a typed ingredient counts on the recipe screen and in what it adds to the list, not in the pantry', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed([])(ctx)
        await ctx.repos.lists.create({ household_id: (await ctx.repos.households.get())!.id, name: 'Groceries', list_type: 'shopping' })
      },
      now: NOW,
    })
    await app.navigate('/recipe/ideas')
    // Without a pantry it opens with typing.
    await app.type('Add an ingredient', 'eggs, spinach')
    await app.press('Show ideas')
    await app.press(/^Omelet\./)

    expect(app.screen.getByText('2 on hand, 1 missing')).toBeTruthy()
    expect(app.screen.getByLabel('2 eggs, you have')).toBeTruthy()
    await app.press('Add missing ingredients to list')
    // What was typed is not in the pantry, and is not called that.
    expect(app.screen.getByText('Left out: 2 on hand.')).toBeTruthy()
    await app.press(/^Add 1 item/)
    expect(app.screen.text()).toContain('Added 1 item. 2 already on hand.')
    expect(app.screen.text()).not.toContain('in the pantry')
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['50 g cheddar cheese'])
    expect(pantryNames(app)).toEqual([])
  })

  it('writes to the pantry only when asked', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed(STOCKED)(ctx)
        // A staple of the meal settings is always on hand, so it is not offered to the pantry.
        await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { staples: ['salt'] } })])
      },
      now: NOW,
    })
    await app.navigate('/pantry')
    await app.press('What can I make?')
    await app.press('Type')
    await app.type('Add an ingredient', 'leeks, eggs, salt')
    await app.submit('Add an ingredient')
    // Below the list, so not before there is one.
    expect(app.screen.queryByLabel('Add these to the pantry')).toBeNull()
    await app.press('Show ideas')
    expect(pantryNames(app)).not.toContain('leeks')

    await app.press('Add these to the pantry')
    expect(pantryNames(app)).toEqual(['carrots', 'cheddar cheese', 'eggs', 'leeks', 'onions', 'rice', 'spinach'])
    expect(app.screen.getByText('Added to the pantry: leeks.')).toBeTruthy()
    expect(app.screen.queryByLabel('Add these to the pantry')).toBeNull()
    // The list stays through the write.
    expect(ideas(app).length).toBeGreaterThan(0)
  })

  it('adds a name with a number in it as it is, once, also on a double tap', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed([], [['Burgers', ['1 lb 80/20 ground beef', '4 buns']]])(ctx)
        const household_id = (await ctx.repos.households.get())!.id
        await ctx.repos.pantry.upsert({ household_id, name: 'ground beef', quantity: '1', unit: 'lb' })
      },
      now: NOW,
    })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', '80')
    await app.press('80/20 ground beef, not chosen')
    await app.press('Show ideas')

    // The second tap comes before the first add has finished.
    const writes = vi.spyOn((await app.repos()).pantry, 'upsert')
    const link = app.screen.getByLabel('Add these to the pantry') as HTMLElement
    await act(async () => {
      link.click()
      link.click()
    })
    await app.waitForIdle()
    expect(writes).toHaveBeenCalledTimes(1)

    expect(app.db.all('SELECT name, quantity, unit FROM pantry_items ORDER BY name')).toEqual([
      { name: '80/20 ground beef', quantity: null, unit: null },
      { name: 'ground beef', quantity: '1', unit: 'lb' },
    ])
    expect(app.db.all("SELECT 1 FROM change_log WHERE table_name = 'pantry_items' AND row_id = (SELECT id FROM pantry_items WHERE name = '80/20 ground beef')")).toHaveLength(1)
    expect(app.screen.queryByLabel('Add these to the pantry')).toBeNull()
  })

  it('says when adding to the pantry fails', async () => {
    const app = await renderApp({ seed: seed([]), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'leeks')
    await app.press('Show ideas')
    vi.spyOn((await app.repos()).pantry, 'upsert').mockRejectedValue(new Error('disk full'))
    app.allowConsoleError(/disk full/)
    await app.press('Add these to the pantry')

    expect(app.screen.getByText('Could not add to the pantry. Please try again.')).toBeTruthy()
    expect(app.screen.queryByLabel('Add these to the pantry')).toBeTruthy()
  })

  it('a sync brings no removed chip back, loses no typed text, and an allergy that arrives removes the idea at once', async () => {
    const app = await renderApp({ seed: seed(STOCKED), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.press('spinach, chosen')
    await app.press('eggs, not chosen')
    await app.press('Show ideas')
    expect(ideas(app).map((l) => l.split('.')[0])).toEqual(['Omelet', 'Pancakes'])
    await app.press('Type')
    await app.type('Add an ingredient', 'half typed')

    // Another device: a new item that expires soon, then eggs on the list of what to leave out.
    const repos = await app.repos()
    const household_id = (await repos.households.get())!.id
    await act(async () => void (await repos.pantry.upsert({ household_id, name: 'milk', expires_on: '2026-10-14' })))
    await app.waitForIdle()
    expect(chips(app)).toEqual(['eggs'])
    expect(fieldValue(app)).toBe('half typed')
    expect(ideas(app).map((l) => l.split('.')[0])).toEqual(['Omelet', 'Pancakes'])

    await act(async () => void (await repos.households.patchSettings({ meal_plan: { exclude_ingredients: ['shellfish', 'spinach'] } })))
    await app.waitForIdle()
    expect(ideas(app).map((l) => l.split('.')[0])).toEqual(['Pancakes'])
    expect(fieldValue(app)).toBe('half typed')

    // A change to the chips takes the list away until it is asked for again.
    await app.press('From the pantry')
    await app.press('milk, not chosen')
    expect(ideas(app)).toEqual([])
    expect(chips(app)).toEqual(['eggs', 'milk'])
  })

  it('says when no recipe uses these, and offers an import', async () => {
    const app = await renderApp({ seed: seed([]), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'kumquats')
    await app.press('Show ideas')

    expect(app.screen.getByText('None of your recipes uses these.')).toBeTruthy()
    expect(app.screen.getByText('Import a recipe')).toBeTruthy()
  })

  it('says that a diet it does not know is not enforced', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed([])(ctx)
        await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_preferences: { dietary_restrictions: ['no-sugar'] } })])
      },
      now: NOW,
    })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'eggs')
    await app.press('Show ideas')

    expect(app.screen.getByText('Unknown dietary restriction "no-sugar" ignored.')).toBeTruthy()
  })

  it('drops a chip whose item leaves the pantry, keeps a typed one, and works the list out again', async () => {
    const app = await renderApp({ seed: seed(STOCKED), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.press('eggs, not chosen')
    await app.press('Type')
    await app.type('Add an ingredient', 'cheddar cheese')
    await app.press('Show ideas')
    expect(chips(app)).toEqual(['spinach', 'eggs', 'cheddar cheese'])
    expect(app.screen.text()).toContain('Ready to cook')

    // Another device finishes the eggs and the cheese.
    const repos = await app.repos()
    const gone = app.db.all<{ id: string }>("SELECT id FROM pantry_items WHERE name IN ('eggs', 'cheddar cheese')")
    await act(async () => {
      for (const { id } of gone) await repos.pantry.remove(id)
    })
    await app.waitForIdle()

    expect(chips(app)).toEqual(['spinach', 'cheddar cheese'])
    expect(app.screen.text()).not.toContain('Ready to cook')
    expect(ideas(app)[0]).toContain('To buy: eggs.')
  })

  it('splits two known names, explains what it cannot take, and names a food that is left out', async () => {
    const app = await renderApp({ seed: seed([]), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', '\u{1F95A}')
    expect(app.screen.getByText('No food name in that. Type one, for example "eggs".')).toBeTruthy()
    await app.submit('Add an ingredient')
    expect(fieldValue(app)).toBe('\u{1F95A}')

    await app.type('Add an ingredient', 'eggs and shrimp')
    await app.press('Show ideas')
    expect(chips(app)).toEqual(['eggs', 'shrimp'])
    expect(app.screen.getByText('Shrimp is left out by your food settings.')).toBeTruthy()
  })

  it('scrolls to the list and says it when it starts below the screen', async () => {
    const app = await renderApp({ seed: seed(STOCKED), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.press('eggs, not chosen')
    await app.press('Show ideas')
    app.natives.scrolls.length = 0
    app.natives.announcements.length = 0

    // Nothing is laid out here: report the screen's height and where the list starts, as the device would.
    type Laid = HTMLElement & { __onLayout?: (e: unknown) => void }
    const laidOut = (from: HTMLElement) => {
      let el = from.parentElement as Laid
      while (!el.__onLayout) el = el.parentElement as Laid
      return el
    }
    const list = laidOut(app.screen.getByLabel(ideas(app)[0]) as HTMLElement)
    const screen = laidOut(list)
    const put = (el: Laid, y: number, height: number) => act(async () => el.__onLayout!({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }))
    await put(screen, 0, 500)
    await put(list, 700, 900)
    await app.press('Show ideas')

    expect(app.natives.scrolls.map((c) => (c.args[0] as { y: number }).y)).toEqual([700])
    expect(app.natives.announcements).toEqual(['3 recipes listed below.'])
  })

  it('leaves out "Never suggest" and "Not tonight", and lists although suggestions are off', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed([])(ctx)
        const id = async (title: string) => (await ctx.repos.recipes.list((await ctx.repos.households.get())!.id)).find((r) => r.title === title)!.id
        await kvSet(ctx.driver, KV_KEYS.ideasEnabled, '0')
        await kvSet(ctx.driver, KV_KEYS.ideasNever, JSON.stringify([await id('Omelet')]))
        await kvSet(ctx.driver, KV_KEYS.ideasDismissed, JSON.stringify({ [await id('Skillet')]: '2026-10-14' }))
      },
      now: NOW,
    })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'eggs, chicken')
    await app.press('Show ideas')
    expect(ideas(app).map((l) => l.split('.')[0])).toEqual(['Pancakes'])

    // Only the two put aside use this: the screen does not claim that no recipe does.
    await app.press('eggs, chosen')
    await app.press('Show ideas')
    expect(app.screen.getByText('No recipe to list.')).toBeTruthy()
    expect(app.screen.getByText('Recipes set to "Never suggest" or "Not tonight" are not listed.')).toBeTruthy()
  })

  it('opens from the picker of an empty dinner, and only from that', async () => {
    const app = await renderApp({ seed: seed([]), now: NOW })
    await app.navigate('/meals')
    await app.press('Add Lunch for Wednesday 14 October')
    expect(app.screen.queryByLabel('What can I make?')).toBeNull()
    await app.press('Close')
    await app.press('Add Dinner for Wednesday 14 October')
    await app.press('What can I make?')
    expect(app.route().pathname).toBe('/recipe/ideas')
    await app.press('Back')
    expect(app.screen.queryByText('Or pick a recipe:')).toBeNull()
  })

  it('does not say that shopping is needed, or that it is ready, for a line that only a person can check', async () => {
    const app = await renderApp({ seed: seed([['eggs']], [['Nog', ['2 eggs', '½']], ['Custard', ['2 eggs', '2 cups']]]), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'eggs')
    await app.press('Show ideas')

    expect(app.screen.getByText('Check first')).toBeTruthy()
    expect(app.screen.getByText(/Not every ingredient is on hand\./)).toBeTruthy()
    expect(app.screen.getByText(/Not every line could be read\./)).toBeTruthy()
    for (const heading of ['Ready to cook', '1 to 3 things to buy']) expect(app.screen.queryByText(heading)).toBeNull()
  })

  it('says when the food settings leave nothing', async () => {
    const app = await renderApp({ seed: seed([], [RECIPES[3]]), now: NOW })
    await app.navigate('/recipe/ideas')
    await app.type('Add an ingredient', 'eggs')
    await app.press('Show ideas')

    expect(app.screen.getByText("None of your recipes fits the family's food settings.")).toBeTruthy()
    await app.press('Food settings')
    expect(app.route().pathname).toBe('/settings/meal-planning')
  })
})
