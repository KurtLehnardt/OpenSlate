/**
 * Leftovers (docs/specs/recipe-ideas.md 3.3 and 13, journey 5): saved, offered first, planned and used up, and never an
 * ingredient. The clock is on Tuesday 1 December 2026, in America/New_York.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { saveTodaySettings } from '../../lib/today/store'
import { saveIdeasEnabled } from '../../lib/recipe-ideas/store'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedContext, type SeedFn } from '../harness/seed'

const TODAY = '2026-12-01'
const YESTERDAY = '2026-11-30'
const RECIPES: [title: string, lines: string[]][] = [
  ['Beef stew', ['1 lb beef', '3 carrots']],
  ['Rice pudding', ['1 cup rice', '1 cup milk']],
  ['Peanut noodles', ['noodles', 'peanut butter']],
]

type Home = SeedContext & { hid: string }
const home =
  (more?: (h: Home) => Promise<unknown>, settings?: object): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id: hid } = (await ctx.repos.households.get())!
    if (settings) await ctx.repos.households.update({ settings: settings as never })
    for (const [i, [title, lines]] of RECIPES.entries()) {
      await ctx.repos.recipes.create({
        id: `r${i}`, household_id: hid, title, description: null, ingredients: lines.map((item) => ({ item, quantity: '', unit: '' })), instructions: [], tags: [], source: 'manual',
      })
    }
    await more?.({ ...ctx, hid })
  }
const leftovers = (h: Home, dish: string, expires_on: string) => h.repos.pantry.upsert({ household_id: h.hid, name: `${dish} (leftovers)`, category: 'Leftovers', expires_on })
const cooked = (h: Home, title: string, recipe_id: string | null, date = YESTERDAY) =>
  h.repos.meals.upsertSlot({ household_id: h.hid, date, meal_type: 'dinner', title, recipe_id })

const labels = () => Array.from(document.querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!)
/** What the line says, without its heading; null when there is none. */
const line = (when = 'tonight') => {
  const start = `Suggested for ${when}. `
  return labels().find((l) => l.startsWith(start))?.slice(start.length) ?? null
}
const pantry = (app: App) => app.db.all<{ name: string; category: string | null; expires_on: string | null }>('SELECT name, category, expires_on FROM pantry_items ORDER BY name')
const meals = (app: App) => app.db.all<{ date: string; title: string; recipe_id: string | null }>('SELECT date, title, recipe_id FROM meals ORDER BY date')
const settle = (app: App) => app.advance(1100)
/** Two taps before anything has happened. */
async function doubleTap(app: App, label: string) {
  const button = app.screen.getByLabel(label) as HTMLElement
  await act(async () => {
    button.click()
    button.click()
  })
  await app.waitForIdle()
}

const openMeals = async (seed: SeedFn) => {
  const app = await renderApp({ seed })
  await app.press('Meals tab')
  // The calendar's read-ahead of the app's start ends.
  await app.advance(11_000)
  return app
}

/** The meal of a day of the week, opened by its cell. */
const openMeal = async (app: App, title: string) => {
  await app.press(new RegExp(`Dinner.*${title}`))
}

describe('journey 5: leftovers', () => {
  it('saved from a meal, offered first, planned once, used up and brought back', async () => {
    const app = await openMeals(home((h) => cooked(h, 'Beef stew', 'r0')))
    await openMeal(app, 'Beef stew')
    await app.press('Save leftovers')

    // The day of the meal plus 3 days, and the one fixed line.
    expect((app.screen.getByLabel('Name of the leftovers') as HTMLInputElement).value).toBe('Beef stew')
    expect(app.screen.getByText('Use by: Thursday, December 3')).toBeTruthy()
    expect(app.screen.getByText('FDA advice: use leftovers from the refrigerator within 3 to 4 days.')).toBeTruthy()
    await app.press('Save')
    expect(pantry(app)).toEqual([{ name: 'Beef stew (leftovers)', category: 'Leftovers', expires_on: '2026-12-03' }])
    expect(app.screen.getByText('Beef stew saved. Use by Thursday.')).toBeTruthy()

    expect(line()).toBe('Leftovers: Beef stew. Use by Thursday.')
    await doubleTap(app, 'Plan it')
    const planned = { date: TODAY, title: 'Beef stew (leftovers)', recipe_id: null }
    expect(meals(app)).toEqual([{ date: YESTERDAY, title: 'Beef stew', recipe_id: 'r0' }, planned])
    // They stay until "Used up", and are not offered for tomorrow while they are tonight's dinner.
    expect(pantry(app)).toHaveLength(1)
    await settle(app)
    expect(line('tomorrow')).not.toBeNull()
    expect(line('tomorrow')).not.toContain('Leftovers')

    await app.press('Undo')
    await settle(app)
    expect(line()).toBe('Leftovers: Beef stew. Use by Thursday.')

    await doubleTap(app, 'Used up')
    expect(pantry(app)).toEqual([])
    expect(app.screen.getByText('Beef stew is used up.')).toBeTruthy()
    await settle(app)
    expect(line()).not.toContain('Leftovers')
    await app.press('Undo')
    expect(pantry(app)).toEqual([{ name: 'Beef stew (leftovers)', category: 'Leftovers', expires_on: '2026-12-03' }])
    await settle(app)
    expect(line()).toBe('Leftovers: Beef stew. Use by Thursday.')
  })

  it('a double tap on "Used up" takes one of two, not both', async () => {
    const app = await openMeals(
      home(async (h) => {
        await leftovers(h, 'Chili', TODAY)
        await leftovers(h, 'Soup', '2026-12-03')
      })
    )
    expect(line()).toContain('Leftovers: Chili. Use by today.')
    await doubleTap(app, 'Used up')
    await app.press('Used up')
    expect(pantry(app).map((p) => p.name)).toEqual(['Soup (leftovers)'])
  })

  it('the sheet lists them above the ideas, and after their date they are not offered', async () => {
    const app = await openMeals(
      home(async (h) => {
        await leftovers(h, 'Chili', TODAY)
        await leftovers(h, 'Old pie', YESTERDAY)
      })
    )
    await app.press('More ideas')
    expect(labels().filter((l) => l.startsWith('Plan it: '))[0]).toBe('Plan it: Leftovers: Chili')
    expect(app.screen.text()).not.toContain('Old pie')
    await app.press('Used up: Chili')
    expect(pantry(app).map((p) => p.name)).toEqual(['Old pie (leftovers)'])
    expect(app.screen.getByText('Chili is used up.')).toBeTruthy()

    // The pantry shows the old one as expired, as it does for everything.
    await app.navigate('/pantry')
    expect(app.screen.text()).toContain('Old pie (leftovers)')
    expect(app.screen.text()).toContain('Expired yesterday')
  })

  it('are never an ingredient: not on the recipe screen, not for the week’s shopping list', async () => {
    const app = await openMeals(
      home(async (h) => {
        await h.repos.pantry.upsert({ household_id: h.hid, name: 'Rice', category: 'Leftovers', expires_on: '2026-12-03', is_staple: true })
        await h.repos.pantry.upsert({ household_id: h.hid, name: 'milk' })
        await cooked(h, 'Rice pudding', 'r1', TODAY)
        await h.repos.lists.create({ household_id: h.hid, name: 'Groceries', list_type: 'shopping' })
      })
    )
    await app.press('Add to list')
    await app.press(/^Add 1 item/)
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['1 cup rice'])

    await app.navigate('/recipe/r1')
    expect(app.screen.getByLabel('1 cup rice, missing')).toBeTruthy()

    // "What can I make?" does not offer them as a chip.
    await app.navigate('/recipe/ideas')
    expect(app.screen.queryByLabel('Rice, not chosen')).toBeNull()
    expect(app.screen.queryByLabel('Rice, chosen')).toBeNull()
    await app.press('From the pantry')
    expect(app.screen.queryByLabel('milk, not chosen')).toBeTruthy()
    expect(app.screen.queryByLabel('Rice, not chosen')).toBeNull()
  })

  it('starts with the earlier date of an older portion, and a date set by hand is used', async () => {
    const app = await openMeals(
      home(async (h) => {
        await leftovers(h, 'Beef stew', '2026-12-02')
        await cooked(h, 'Beef stew', 'r0', TODAY)
      })
    )
    await openMeal(app, 'Beef stew')
    await app.press('Save leftovers')
    expect(app.screen.getByText('Use by: Wednesday, December 2')).toBeTruthy()
    await app.press('Sat, Dec 5, 2026')
    await app.press('Save')
    expect(pantry(app)).toEqual([{ name: 'Beef stew (leftovers)', category: 'Leftovers', expires_on: '2026-12-05' }])
    expect(app.screen.getByText('Beef stew saved. Use by Saturday.')).toBeTruthy()
    await app.press('Undo')
    expect(pantry(app)).toEqual([{ name: 'Beef stew (leftovers)', category: 'Leftovers', expires_on: '2026-12-02' }])
    expect(app.screen.getByText('Beef stew (leftovers) is as before.')).toBeTruthy()
  })

  it('asks before it takes over an item of the pantry with their name', async () => {
    const app = await openMeals(home((h) => h.repos.pantry.upsert({ household_id: h.hid, name: 'Turkey leftovers', quantity: '3', unit: 'lb', category: 'Frozen', expires_on: '2027-03-01' })))
    await app.navigate('/recipe/ideas')
    await app.press('Save leftovers')
    await app.type('Name of the leftovers', 'Turkey')
    expect(app.screen.text()).toContain('“Turkey leftovers” is already in the pantry. Replace it?')
    expect(app.screen.queryByLabel('Save')).toBeNull()
    await app.press('Replace')
    expect(app.db.all('SELECT name, quantity, unit, category, expires_on FROM pantry_items')).toEqual([
      { name: 'Turkey leftovers', quantity: '3', unit: 'lb', category: 'Leftovers', expires_on: '2026-12-04' },
    ])
    await app.press('Undo')
    expect(app.db.all('SELECT name, quantity, unit, category, expires_on FROM pantry_items')).toEqual([
      { name: 'Turkey leftovers', quantity: '3', unit: 'lb', category: 'Frozen', expires_on: '2027-03-01' },
    ])
  })

  it('keep the food warning of their dish, on the line and on the planned meal', async () => {
    const app = await openMeals(home((h) => cooked(h, 'Peanut noodles', 'r2'), { meal_plan: { exclude_ingredients: ['peanuts'] } }))
    await openMeal(app, 'Peanut noodles')
    await app.press('Save leftovers')
    await app.press('Save')
    expect(line()).toMatch(/^Leftovers: Peanut noodles\. Use by Thursday\. Possibly contains peanuts/)

    await app.press('Plan it')
    await openMeal(app, 'Peanut noodles \\(leftovers\\)')
    expect(app.screen.text()).toContain('Possibly contains peanuts')
    // Leftovers of leftovers are not saved: the date would start again.
    expect(app.screen.queryByLabel('Save leftovers')).toBeNull()
  })

  it('say "not known" for a dish without a recipe, and are saved on "What can I make?" too', async () => {
    const app = await openMeals(home(undefined, { meal_plan: { exclude_ingredients: ['peanuts'] } }))
    await app.navigate('/recipe/ideas')
    await app.press('Save leftovers')
    expect(app.screen.getByLabel('Save').getAttribute('aria-disabled')).toBe('true')
    await app.type('Name of the leftovers', 'Takeout curry')
    await app.press('Save')
    expect(pantry(app)).toEqual([{ name: 'Takeout curry (leftovers)', category: 'Leftovers', expires_on: '2026-12-04' }])
    expect(app.screen.text()).toContain('Leftovers: Takeout curry')
    expect(app.screen.text()).toContain('Ingredients not known.')
    await app.press('Used up: Takeout curry')
    expect(pantry(app)).toEqual([])
    await app.press('Undo')
    expect(pantry(app)).toHaveLength(1)
  })

  const bare =
    (off: boolean): SeedFn =>
    async (ctx) => {
      await seedHousehold(ctx)
      const { id: hid } = (await ctx.repos.households.get())!
      await leftovers({ ...ctx, hid }, 'Chili', TODAY)
      if (off) await saveIdeasEnabled(ctx.driver, false)
    }

  it('are offered without any recipe', async () => {
    await openMeals(bare(false))
    expect(line()).toBe('Leftovers: Chili. Use by today.')
  })

  it('are not offered with suggestions off', async () => {
    await openMeals(bare(true))
    expect(line()).toBeNull()
  })

  it('are the same first suggestion on Today as on Meals', async () => {
    const app = await renderApp({
      seed: home(async (h) => {
        await leftovers(h, 'Chili', TODAY)
        await saveTodaySettings(h.driver, { show: true })
      }),
    })
    if (app.screen.queryByLabel('Done')) await app.press('Done')
    await app.press('Today tab')
    await app.advance(11_000)
    const tiles = () => app.screen.queryByTestId('today-tiles')!
    expect(tiles().textContent).toContain('Leftovers: Chili')
    expect(tiles().textContent).toContain('Use by today.')
    await app.press('Meals tab')
    await app.waitForIdle()
    expect(line()).toBe('Leftovers: Chili. Use by today.')
    await app.press('Today tab')
    await settle(app)

    // "Another idea" steps on to the recipes, which have no "Used up".
    await app.press('Another idea')
    expect(tiles().textContent).not.toContain('Leftovers: Chili')
    expect(app.screen.queryByLabel('Used up')).toBeNull()
  })

  it('are planned and used up on Today, with Undo', async () => {
    const app = await renderApp({
      seed: home(async (h) => {
        await leftovers(h, 'Chili', TODAY)
        await saveTodaySettings(h.driver, { show: true })
      }),
    })
    if (app.screen.queryByLabel('Done')) await app.press('Done')
    await app.press('Today tab')
    await app.advance(11_000)

    await doubleTap(app, 'Used up')
    expect(pantry(app)).toEqual([])
    await app.press('Undo')
    expect(pantry(app)).toHaveLength(1)
    await settle(app)

    await doubleTap(app, 'Plan it')
    expect(meals(app)).toEqual([{ date: TODAY, title: 'Chili (leftovers)', recipe_id: null }])
    expect(app.screen.getByText('Chili (leftovers) is planned for tonight.')).toBeTruthy()
  })
})
