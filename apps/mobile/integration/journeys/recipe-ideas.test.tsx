/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 4, next week is planned
 * on Sunday; journey 6, the heart; and a favorite in Plan my week. The clock is
 * in December 2026, in America/New_York.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const recipeSeed =
  (count: number, more?: (ids: string[], ctx: Parameters<SeedFn>[0], householdId: string) => Promise<void>): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const household = (await ctx.repos.households.get())!
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const r = await ctx.repos.recipes.create({
        id: `dish-${i}`, // fixed: the planner keys its draw by recipe id
        household_id: household.id,
        title: `Dish ${String(i).padStart(2, '0')}`,
        description: null,
        ingredients: [{ item: `thing${i}`, quantity: '1', unit: 'cup' }],
        instructions: [],
        tags: [],
        source: 'manual',
      })
      ids.push(r.id)
    }
    await more?.(ids, ctx, household.id)
  }

const tagsOf = (app: App, title: string): string[] => JSON.parse(app.db.get<{ tags: string }>('SELECT tags FROM recipes WHERE title = ?', title)!.tags)
const selected = (app: App, label: string) => app.screen.getByLabel(label).getAttribute('aria-selected')
const plannedAfter = (app: App, date: string) =>
  app.db.all<{ date: string; title: string }>('SELECT date, title FROM meals WHERE date > ? ORDER BY date', date)

describe('journey 4: next week is planned on Sunday', () => {
  // Seven of fourteen recipes were made or are planned this week, each in another way.
  const thisWeek = recipeSeed(14, async (ids, { repos, driver }, household_id) => {
    await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { no_repeat_days: 30 } })])
    const dinner = (date: string, title: string, dishes: { title: string; recipe_id: string | null }[]) =>
      repos.meals.upsertSlot({ household_id, date, meal_type: 'dinner', title, dishes })
    await dinner('2026-11-30', 'Dish 00', [{ title: 'Dish 00', recipe_id: ids[0] }])
    await dinner('2026-12-01', 'Dish 01', [{ title: 'Dish 01', recipe_id: ids[1] }, { title: 'Dish 02', recipe_id: ids[2] }]) // an extra dish
    await dinner('2026-12-02', 'dish03', [{ title: 'dish03', recipe_id: null }]) // typed
    await dinner('2026-12-03', 'Dish 04', [{ title: 'Dish 04', recipe_id: ids[4] }])
    await repos.mealSeries.create({ household_id, meal_type: 'lunch', dishes: [{ title: 'Dish 05', recipe_id: ids[5] }], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR', start_date: '2026-11-06', end_date: '2026-12-04' })
    await dinner('2026-12-06', 'Dish 06', [{ title: 'Dish 06', recipe_id: ids[6] }]) // tonight
  })

  it('repeats nothing of this week', async () => {
    const app = await renderApp({ seed: thisWeek, now: '2026-12-06T09:00:00' })
    await app.press('Meals tab')
    await app.press('Next week')
    await app.press('Plan my week')
    await app.press(/^Apply plan, 7 meals$/)

    const next = plannedAfter(app, '2026-12-06')
    expect(next.map((m) => m.title).sort()).toEqual(['Dish 07', 'Dish 08', 'Dish 09', 'Dish 10', 'Dish 11', 'Dish 12', 'Dish 13'])
  })
})

describe('a week further ahead', () => {
  // One dinner of seven dishes on 13 December: past the coming week, before the week that is planned.
  const nextWeek = recipeSeed(14, async (ids, { repos, driver }, household_id) => {
    await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { no_repeat_days: 30 } })])
    const dishes = ids.slice(0, 7).map((recipe_id, i) => ({ title: `Dish 0${i}`, recipe_id }))
    await repos.meals.upsertSlot({ household_id, date: '2026-12-13', meal_type: 'dinner', title: 'Dish 00', dishes })
  })

  it('repeats nothing of the weeks before it', async () => {
    const app = await renderApp({ seed: nextWeek, now: '2026-12-06T09:00:00' })
    await app.press('Meals tab')
    await app.press('Next week')
    await app.press('Next week')
    await app.press('Plan my week')
    await app.press(/^Apply plan, 7 meals$/)

    const planned = plannedAfter(app, '2026-12-13')
    expect(planned.map((m) => m.title).sort()).toEqual(['Dish 07', 'Dish 08', 'Dish 09', 'Dish 10', 'Dish 11', 'Dish 12', 'Dish 13'])
  })
})

describe('a favorite in Plan my week', () => {
  it('a heart given on the recipe puts it in the plan, with the reason', async () => {
    const app = await renderApp({ seed: recipeSeed(30) })
    const id = app.db.get<{ id: string }>("SELECT id FROM recipes WHERE title = 'Dish 17'")!.id
    await app.navigate(`/recipe/${id}`)
    await app.press('Favorite')
    await app.press('Back')
    await app.press('Meals tab')
    await app.press('Plan my week')

    expect(app.screen.getByText('A favorite')).toBeTruthy()
    await app.press(/^Apply plan, \d meals$/)
    expect(plannedAfter(app, '2026-11-30').map((m) => m.title)).toContain('Dish 17')
  })
})

describe('a history that cannot be read', () => {
  it('leaves Plan my week working from the week alone', async () => {
    const app = await renderApp({ seed: recipeSeed(10) })
    const meals = (await app.repos()).meals
    const listRange = meals.listRange.bind(meals)
    // Only the history reads more than a week.
    meals.listRange = async (householdId, from, to) => {
      if (from < '2026-01-01') throw new Error('unreadable')
      return listRange(householdId, from, to)
    }
    // No second try: the harness cannot wait out the delay before it.
    const client = app.natives.queryClients[0]
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } })
    app.allowConsoleError(/unreadable/)
    await app.press('Meals tab')
    await app.press('Plan my week')
    await app.press(/^Apply plan, \d meals$/)

    expect(plannedAfter(app, '2026-11-30').length).toBeGreaterThan(0)
  })
})

describe('journey 6: the heart', () => {
  it('is given on the recipe and in the list, and a backup, a restore and an edit of the tags keep it', async () => {
    const app = await renderApp({
      seed: recipeSeed(3, async (ids, { repos }) => {
        await repos.recipes.update(ids[2], { tags: ['Dinner', 'FAVORITE'] }) // a tag of this kind was there before
      }),
    })
    const id = app.db.get<{ id: string }>("SELECT id FROM recipes WHERE title = 'Dish 00'")!.id

    await app.navigate('/recipe')
    expect(selected(app, 'Favorite: Dish 02')).toBe('true')
    expect(selected(app, 'Favorite: Dish 00')).toBe('false')
    const heart = JSON.parse(app.screen.getByLabel('Favorite: Dish 00').getAttribute('data-style')!) as { width: number; height: number }
    expect([heart.width, heart.height]).toEqual([44, 44])

    await app.press('Open recipe: Dish 00')
    expect(selected(app, 'Favorite')).toBe('false')
    await app.press('Favorite')
    expect(selected(app, 'Favorite')).toBe('true')
    expect(tagsOf(app, 'Dish 00')).toEqual(['Favorite'])
    await app.press('Favorite')
    expect(tagsOf(app, 'Dish 00')).toEqual([])
    await app.press('Back')

    // Turned on in the list while the recipe screen's copy is cached, then edited at once: the form has the heart.
    await app.press('Favorite: Dish 00')
    expect(selected(app, 'Favorite: Dish 00')).toBe('true')
    await app.press('Edit recipe: Dish 00')
    await app.type('Recipe title', 'Dish 00 again')
    await app.press('Save Recipe')
    expect(tagsOf(app, 'Dish 00 again')).toEqual(['Favorite'])

    // A backup, the recipe lost, and the backup restored (the functions the Data screen calls).
    const { getDb } = await import('../../lib/db/client')
    const { exportJson, importBackup } = await import('../../lib/db/backup')
    const file = JSON.parse(JSON.stringify(await exportJson(await getDb())))
    await (await app.repos()).recipes.remove(id)
    await act(async () => void (await importBackup(await getDb(), file)))
    await app.relaunch()

    await app.navigate('/recipe')
    expect(selected(app, 'Favorite: Dish 00 again')).toBe('true')
    expect(selected(app, 'Favorite: Dish 02')).toBe('true')

    // An older version has no heart: it shows a tag, and saving its form keeps it.
    await app.press('Edit recipe: Dish 02')
    await app.press('Save Recipe')
    // The form writes a tag in the spelling it first meets among all recipes, so only the case may change.
    expect(tagsOf(app, 'Dish 02').map((t) => t.toLowerCase())).toEqual(['dinner', 'favorite'])
    await app.press('Favorite: Dish 02')
    expect(tagsOf(app, 'Dish 02')).toEqual(['Dinner'])
  })
})
