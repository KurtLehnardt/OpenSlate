/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 4, next week is planned
 * on Sunday; journey 6, the heart; and a favorite in Plan my week. The clock is
 * in December 2026, in America/New_York.
 */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { onHistoryRead, writeDuringHistoryRead } from '../harness/meal-history'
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

/** The Swap buttons of the sheet: one for each proposal, naming its day and dish. */
const proposals = () =>
  Array.from(document.querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!).filter((l) => l.startsWith('Swap '))

/** A second of the app's clock in small steps: React draws between them, as on a device (app.advance draws once, at the end). */
const inSteps = async () => {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
      await new Promise((resolve) => setImmediate(resolve))
    })
  }
}

/** No second try of a failed read: the harness cannot wait out the delay before it. */
const noRetry = (app: App) => {
  const client = app.natives.queryClients[0]
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } })
}

const noRepeatMonth = async ({ driver }: Parameters<SeedFn>[0]) => {
  await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { no_repeat_days: 30 } })])
}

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
    await app.press('Plan week')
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
    await app.press('Plan week')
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
    await app.press('Plan week')

    expect(app.screen.getByText(/^A favorite\./)).toBeTruthy()
    await app.press(/^Apply plan, \d meals$/)
    expect(plannedAfter(app, '2026-11-30').map((m) => m.title)).toContain('Dish 17')
  })
})

describe('a history that cannot be read', () => {
  it('leaves Plan my week working from the week alone', async () => {
    const app = await renderApp({ seed: recipeSeed(10) })
    await onHistoryRead(app, () => {
      throw new Error('unreadable')
    })
    noRetry(app)
    app.allowConsoleError(/unreadable/)
    await app.press('Meals tab')
    await app.press('Plan week')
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

describe('the history of an open or reopened sheet', () => {
  it('is waited for before the first plan, with Planning on screen', async () => {
    const app = await renderApp({ seed: recipeSeed(10) })
    // The suggestion above the week has read its own history by now.
    await app.press('Meals tab')
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await onHistoryRead(app, () => held)
    // Not app.press: it waits for every read, and the history read is held.
    await act(async () => (app.screen.getByLabel('Plan week') as HTMLElement).click())
    await inSteps()
    expect(app.screen.getByLabel('Planning')).toBeTruthy()
    expect(proposals()).toEqual([])

    await act(async () => release())
    await app.waitForIdle()
    expect(proposals().length).toBeGreaterThan(0)
    await app.advance(11_000) // the calendar's read-ahead of app start ends
  })

  it('does not undo a swap when it is built again and says the same', async () => {
    const app = await renderApp({ seed: recipeSeed(14) })
    await app.press('Meals tab')
    await app.press('Plan week')
    const first = proposals()
    await app.press(first[0])
    await app.press(document.querySelector<HTMLElement>('[aria-label^="Use Dish"]')!)
    const swapped = proposals()
    expect(swapped).not.toEqual(first)

    const { recipes } = await app.repos()
    await act(async () => void (await recipes.update('dish-0', { description: 'edited on another device' })))
    await inSteps()
    expect(proposals()).toEqual(swapped)
    await app.advance(11_000) // the calendar's read-ahead of app start ends
  })

  it('has a repeating meal that is written while it is read', async () => {
    const app = await renderApp({ seed: recipeSeed(14, async (_ids, ctx) => noRepeatMonth(ctx)) })
    await app.press('Meals tab')
    const { mealSeries } = await app.repos()
    const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    const dishes = Array.from({ length: 6 }, (_, i) => ({ title: `Dish 0${i}`, recipe_id: `dish-${i}` }))
    await writeDuringHistoryRead(app, () =>
      mealSeries.create({ household_id, meal_type: 'lunch', dishes, recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO', start_date: '2026-11-16', end_date: '2026-11-23' })
    )
    await app.press('Plan week')
    await inSteps()
    await app.advance(11_000) // the calendar's read-ahead of app start ends
    expect(app.db.get<{ n: number }>('SELECT count(*) AS n FROM meal_series')!.n).toBe(1)
    expect(proposals().length).toBeGreaterThan(0)
    expect(proposals().filter((p) => /Dish 0[0-5]/.test(p))).toEqual([])
  })

  it('is read again when the sheet is opened again: no plan from the old one', async () => {
    const app = await renderApp({ seed: recipeSeed(14, async (_ids, ctx) => noRepeatMonth(ctx)) })
    await app.press('Meals tab')
    await app.press('Plan week')
    await app.press('Cancel')
    const { meals } = await app.repos()
    const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    // Six dinners of the week before, written while the sheet is closed.
    await act(async () => {
      for (let i = 0; i < 6; i++) await meals.upsertSlot({ household_id, date: `2026-11-2${i}`, meal_type: 'dinner', title: 'x', recipe_id: `dish-${i}` })
    })
    await app.waitForIdle()

    const drawn = new Set<string>()
    const watch = new MutationObserver(() => proposals().forEach((p) => drawn.add(p)))
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    await app.press('Plan week')
    watch.disconnect()

    expect(drawn.size).toBeGreaterThan(0)
    expect([...drawn].filter((p) => /Dish 0[0-5]/.test(p))).toEqual([])
  })

  it('does not come from the suggestions, which read the same days and stop reading in another week', async () => {
    const app = await renderApp({ seed: recipeSeed(14), now: '2026-12-06T09:00:00' })
    await app.press('Meals tab')
    await app.advance(11_000)
    expect(app.screen.getByLabel('More ideas')).toBeTruthy()
    // The week after next: Plan my week and the suggestions both look at the days up to 13 December.
    await app.press('Next week')
    await app.press('Next week')
    const { meals } = await app.repos()
    const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    const dishes = Array.from({ length: 7 }, (_, i) => ({ title: `Dish 0${i}`, recipe_id: `dish-${i}` }))
    await act(async () => void (await meals.upsertSlot({ household_id, date: '2026-12-13', meal_type: 'dinner', title: 'Dish 00', dishes })))
    await app.waitForIdle()

    const drawn = new Set<string>()
    const watch = new MutationObserver(() => proposals().forEach((p) => drawn.add(p)))
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    // The reading takes longer than drawing a plan, as on a device.
    await onHistoryRead(app, () => new Promise((resolve) => setTimeout(resolve, 100)))
    await act(async () => (app.screen.getByLabel('Plan week') as HTMLElement).click())
    await inSteps()
    watch.disconnect()

    expect(drawn.size).toBeGreaterThan(0)
    // Within the seven days in which nothing is repeated.
    expect([...drawn].filter((p) => /^Swap (Mon 14|Tue 15|Wed 16|Thu 17|Fri 18|Sat 19) dinner, Dish 0[0-6]/.test(p))).toEqual([])
  })
})

describe('the edit form and a change that arrived by sync', () => {
  /** The recipe is opened once, so it is cached, and then written behind the screens. */
  const opened = async () => {
    const app = await renderApp({ seed: recipeSeed(2) })
    await app.navigate('/recipe')
    await app.press('Open recipe: Dish 00')
    await app.press('Back')
    const { recipes } = await app.repos()
    await act(async () => void (await recipes.update('dish-0', { tags: ['Dinner', 'Favorite'], description: 'from the phone' })))
    await app.waitForIdle()
    return app
  }

  it('fills from the stored recipe, so Save keeps the change', async () => {
    const app = await opened()
    await app.press('Edit recipe: Dish 00')
    await app.press('Save Recipe')
    expect(tagsOf(app, 'Dish 00')).toEqual(['Dinner', 'Favorite'])
    expect(app.db.get<{ description: string }>("SELECT description FROM recipes WHERE id = 'dish-0'")!.description).toBe('from the phone')
  })

  it('fills from the cached copy when the recipe cannot be read again', async () => {
    const app = await opened()
    const { recipes } = await app.repos()
    recipes.get = async () => {
      throw new Error('unreadable')
    }
    noRetry(app)
    app.allowConsoleError(/unreadable/)
    await app.press('Edit recipe: Dish 00')
    expect((app.screen.getByLabel('Recipe title') as HTMLInputElement).value).toBe('Dish 00')
  })
})

describe('the heart, tapped', () => {
  it.each([
    ['/recipe', 'Favorite: Dish 00'],
    ['/recipe/dish-0', 'Favorite'],
  ])('twice at once ends off again (%s)', async (route, label) => {
    const app = await renderApp({ seed: recipeSeed(2) })
    await app.navigate(route)
    const heart = app.screen.getByLabel(label) as HTMLElement
    await act(async () => {
      heart.click()
      heart.click()
    })
    await app.waitForIdle()
    expect(tagsOf(app, 'Dish 00')).toEqual([])
    expect(selected(app, label)).toBe('false')
    await app.press(label)
    expect(tagsOf(app, 'Dish 00')).toEqual(['Favorite'])
  })

  it('reads the list of recipes once', async () => {
    const app = await renderApp({ seed: recipeSeed(3) })
    await app.navigate('/recipe')
    const { recipes } = await app.repos()
    const list = vi.spyOn(recipes, 'list')
    await app.press('Favorite: Dish 00')
    expect(selected(app, 'Favorite: Dish 00')).toBe('true')
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('shows in the list from what was written, before the list is read again', async () => {
    const app = await renderApp({ seed: recipeSeed(3) })
    await app.navigate('/recipe')
    const { recipes } = await app.repos()
    recipes.list = async () => {
      throw new Error('unreadable')
    }
    noRetry(app)
    app.allowConsoleError(/unreadable/)
    await app.press('Favorite: Dish 00')
    expect(selected(app, 'Favorite: Dish 00')).toBe('true')
  })

  it('says so when the recipe is gone', async () => {
    const app = await renderApp({ seed: recipeSeed(2) })
    await app.navigate('/recipe/dish-0')
    const { getDb } = await import('../../lib/db/client')
    await (await getDb()).run("DELETE FROM recipes WHERE id = 'dish-0'") // under the screen: no change is announced
    await app.press('Favorite')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not change the favorite', message: 'Recipe not found' })
    await app.answerAlert('OK')
  })
})
