/**
 * "Suggested for tonight" on the Meals tab (docs/specs/recipe-ideas.md 5.1 and 13, journeys 1 to 3). The clock is on
 * Tuesday 1 December 2026, in America/New_York.
 */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { onHistoryRead, writeDuringHistoryRead } from '../harness/meal-history'
import { seedHousehold, type SeedFn } from '../harness/seed'

const TITLES = ['Rice bowl', 'Peanut noodles', 'Beef stew', 'Baked salmon']
const FOODS = ['rice', 'peanut butter', 'beef', 'salmon']

const seed =
  (count = 4, more?: (ctx: Parameters<SeedFn>[0], household_id: string) => Promise<void>): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id: household_id } = (await ctx.repos.households.get())!
    for (let i = 0; i < count; i++) {
      await ctx.repos.recipes.create({
        id: `r${i}`, household_id, title: TITLES[i]!, description: null, ingredients: [{ item: FOODS[i]!, quantity: '1', unit: 'cup' }], instructions: [], tags: [], source: 'manual',
      })
    }
    await more?.(ctx, household_id)
  }

const labels = () => Array.from(document.querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!)
/** The dish on the line, or null when there is no line. */
const line = (when = 'tonight') => {
  const start = `Suggested for ${when}. `
  const label = labels().find((l) => l.startsWith(start))
  return label === undefined ? null : label.slice(start.length).split('.')[0]!
}
const cards = () => labels().flatMap((l) => (l.startsWith('Plan it: ') ? [l.slice(9)] : []))
const dinners = (app: App) => app.db.all<{ date: string; title: string }>("SELECT date, title FROM meals WHERE meal_type = 'dinner' ORDER BY date")
/** Past the time in which a second tap counts as the first. */
const settle = (app: App) => app.advance(1100)

/** The calendar's read-ahead of the app's start ends. */
const started = (app: App) => app.advance(11_000)

const openMeals = async (from = seed(), now?: string) => {
  const app = await renderApp({ seed: from, ...(now ? { now } : {}) })
  await app.press('Meals tab')
  await started(app)
  return app
}

const choose = async (app: App, title: string, option: string) => {
  await app.press(`More for ${title}`)
  const sheet = app.natives.actionSheets.at(-1)!
  await act(async () => sheet.callback(sheet.options.options.indexOf(option)))
  await app.waitForIdle()
}

const writeSettings = async (app: App, settings: object) => {
  const { households } = await app.repos()
  await act(async () => void (await households.update({ settings: settings as never })))
  await app.waitForIdle()
}

describe('journey 1: an empty dinner', () => {
  it('has a line and three ideas; Plan it plans the dinner, and Undo takes it away', async () => {
    const app = await openMeals()
    const first = line()!
    expect(TITLES).toContain(first)
    await app.press('More ideas')
    expect(cards()).toHaveLength(3)
    expect(cards()[0]).toBe(first)

    await app.press(`Plan it: ${cards()[1]}`)
    expect(dinners(app)).toHaveLength(1)
    const [dinner] = dinners(app)
    expect(dinner!.date).toBe('2026-12-01')
    expect(cards()).toEqual([])
    expect(app.screen.getByText(`${dinner!.title} is planned for tonight.`)).toBeTruthy()
    expect(line()).toBeNull()

    await app.press('Undo')
    expect(dinners(app)).toEqual([])
    await settle(app)
    expect(line()).toBe(first)
  })

  it('two quick taps on the line plan one dinner, and not the one of tomorrow either', async () => {
    const app = await openMeals()
    const button = app.screen.getByLabel('Plan it') as HTMLElement
    await act(async () => {
      button.click()
      button.click()
    })
    await app.waitForIdle()
    expect(line('tomorrow')).not.toBeNull()
    await app.press('Plan it')
    expect(dinners(app).map((d) => d.date)).toEqual(['2026-12-01'])
    await settle(app)
    await app.press('Plan it')
    expect(dinners(app).map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02'])
    await settle(app)
    expect(line('tomorrow')).toBeNull()
  })

  it('the sheet leads to "What can I make?", and closes on the way', async () => {
    const app = await openMeals()
    await app.press('More ideas')
    await app.press('What can I make?')
    await settle(app)
    expect(app.route().pathname).toBe('/recipe/ideas')
    expect(cards()).toEqual([])
  })

  it('a dinner that arrives from another device takes the idea away, also from the open sheet', async () => {
    const app = await openMeals()
    await app.press('More ideas')
    const { meals } = await app.repos()
    const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    await act(async () => {
      await meals.upsertSlot({ household_id, date: '2026-12-02', meal_type: 'dinner', title: 'Pizza' })
      await meals.upsertSlot({ household_id, date: '2026-12-01', meal_type: 'dinner', title: 'Soup' })
    })
    await app.waitForIdle()
    await settle(app)
    expect(line()).toBeNull()
    expect(cards()).toEqual([])
    expect(app.screen.getByText('Dinner for tonight is planned already.')).toBeTruthy()
  })

  it('a dinner nobody told the screen about is not overwritten', async () => {
    const app = await openMeals()
    const { id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    const { getDb } = await import('../../lib/db/client')
    // Under the screen: no change is announced.
    await (await getDb()).run(
      "INSERT INTO meals (id, household_id, date, meal_type, title, created_at, updated_at) VALUES ('m', ?, '2026-12-01', 'dinner', 'Soup', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
      [id]
    )
    await app.press('Plan it')
    expect(dinners(app).map((d) => d.title)).toEqual(['Soup'])
    expect(app.screen.getByText('Dinner for tonight is planned already.')).toBeTruthy()
  })

  it('from 20:00 it is about tomorrow, and only the current week has the line', async () => {
    const app = await openMeals(seed(), '2026-12-01T19:58:00')
    expect(line()).not.toBeNull()
    await app.advance(3 * 60_000)
    await app.waitForIdle()
    await settle(app)
    expect(line()).toBeNull()
    expect(line('tomorrow')).not.toBeNull()
    await app.press('Next week')
    expect(line('tomorrow')).toBeNull()
    await app.press('Previous week')
    expect(line('tomorrow')).not.toBeNull()
  })

  const nobodySaidPlanned = (app: App) => expect(app.screen.queryByText(/is planned already/)).toBeNull()

  it('at 20:00 with a dinner tomorrow the open sheet closes, and does not say that tonight is planned', async () => {
    const app = await openMeals(
      seed(4, async ({ repos }, household_id) => void (await repos.meals.upsertSlot({ household_id, date: '2026-12-02', meal_type: 'dinner', title: 'Pizza' }))),
      '2026-12-01T19:58:00'
    )
    await app.press('More ideas')
    expect(cards()).toHaveLength(3)
    await app.advance(3 * 60_000)
    await app.waitForIdle()
    expect(cards()).toEqual([])
    nobodySaidPlanned(app)
  })

  it('at midnight the open sheet stays, now for tonight', async () => {
    const app = await openMeals(seed(), '2026-12-01T23:57:00')
    await app.press('More ideas')
    expect(app.screen.getAllByText('Suggested for tomorrow').length).toBeGreaterThan(0)
    await app.advance(5 * 60_000)
    await app.waitForIdle()
    await settle(app)
    expect(line()).not.toBeNull()
    expect(cards()).toHaveLength(3)
    nobodySaidPlanned(app)
  })

  it('when dinner is hidden the open sheet closes, and does not say that tonight is planned', async () => {
    const app = await openMeals()
    await app.press('More ideas')
    await writeSettings(app, { meal_plan: { categories: { dinner: { hidden: true } } } })
    expect([line(), ...cards()]).toEqual([null])
    nobodySaidPlanned(app)
  })

  it('a clock that is set back after a plan does not lock "Plan it"', async () => {
    const app = await openMeals()
    await app.press('Plan it')
    await settle(app)
    vi.setSystemTime(new Date(Date.now() - 3_600_000))
    await app.press('Plan it')
    expect(dinners(app).map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02'])
  })

  it('opens the recipe', async () => {
    const app = await openMeals()
    const title = line()!
    await app.press(new RegExp(`^Suggested for tonight\\. ${title}`))
    expect(app.route().pathname).toContain(`/recipe/r${TITLES.indexOf(title)}`)
  })
})

describe('journey 2: Not tonight', () => {
  it('is gone until tomorrow; when all are gone the sheet brings them back', async () => {
    const app = await openMeals(seed(2))
    const first = line()!
    await app.press('More ideas')
    await choose(app, first, 'Not tonight')
    expect(cards()).toHaveLength(1)
    expect(cards()).not.toContain(first)
    await choose(app, cards()[0]!, 'Not tonight')
    expect(app.screen.getByText('No more ideas for tonight.')).toBeTruthy()
    expect(line()).toBeNull()
    await app.press('Show them again')
    expect(cards()).toHaveLength(2)

    await choose(app, first, 'Not tonight')
    await app.press('Close')
    await app.relaunch()
    await app.press('Meals tab')
    await started(app)
    expect(line()).not.toBe(first)
    await app.advance(15 * 3_600_000 + 60_000) // past midnight
    await started(app)
    await app.press('More ideas')
    expect(cards()).toContain(first)
  })

  it('Never suggest stays, until Suggest again in the settings', async () => {
    const app = await openMeals(seed(2))
    const first = line()!
    await app.press('More ideas')
    await choose(app, first, 'Never suggest')
    await app.press('Close')
    expect(line()).not.toBe(first)
    await app.navigate('/settings/recipe-ideas')
    await app.press(`Suggest ${first} again`)
    expect(app.screen.queryByText(first)).toBeNull()
    await app.press('Back')
    await settle(app)
    await app.press('More ideas')
    expect(cards()).toContain(first)
  })

  it('Hide suggestions takes the line away, with Undo; the switch in the settings is the same', async () => {
    const app = await openMeals()
    await app.press('More ideas')
    await choose(app, cards()[0]!, 'Hide suggestions')
    await settle(app)
    expect(line()).toBeNull()
    await app.press('Undo')
    expect(line()).not.toBeNull()
    await app.navigate('/settings/recipe-ideas')
    await app.press('Suggest meals')
    await app.press('Back')
    expect(line()).toBeNull()
  })
})

describe('journey 3: an allergy', () => {
  it('takes the recipe from the line and the sheet in the drawing in which it arrives', async () => {
    const app = await openMeals(seed(2))
    await app.press('More ideas')
    expect(cards()).toContain('Peanut noodles')
    const drawn: string[][] = []
    const watch = new MutationObserver(() => drawn.push([...cards(), line() ?? '']))
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    await writeSettings(app, { meal_preferences: { dietary_restrictions: ['nut-free'] } })
    watch.disconnect()
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.flat()).not.toContain('Peanut noodles')
    expect(cards()).toEqual(['Rice bowl'])
    expect(app.screen.getByText(/^A convenience filter, not an allergy guarantee/)).toBeTruthy()
  })

  it('an idea whose recipe gets a peanut leaves too, and is not planned even when the screen does not know', async () => {
    const app = await openMeals(seed(1, async ({ driver }) => void (await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_preferences: { dietary_restrictions: ['nut-free'] } })]))))
    expect(line()).toBe('Rice bowl')
    const { getDb } = await import('../../lib/db/client')
    await (await getDb()).run('UPDATE recipes SET ingredients = ? WHERE id = ?', [JSON.stringify([{ item: 'peanuts', quantity: '1', unit: 'cup' }]), 'r0'])
    await app.press('Plan it')
    expect(dinners(app)).toEqual([])
    expect(app.screen.getByText('Rice bowl does not fit your food settings any more, so it was not planned.')).toBeTruthy()
    await settle(app)
    expect(line()).toBeNull()
  })

  it('says when every recipe is left out', async () => {
    const app = await openMeals(seed(2))
    await app.press('More ideas')
    await writeSettings(app, { meal_plan: { exclude_ingredients: ['rice', 'peanut'] } })
    expect(app.screen.getByText("None of your recipes fits the family's food settings.")).toBeTruthy()
    await app.press('Food settings')
    expect(app.route().pathname).toContain('/settings/meal-planning')
  })

  it('a diet nobody knows is said on the line and in the sheet', async () => {
    const app = await openMeals(seed(2, async ({ driver }) => void (await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_preferences: { dietary_restrictions: ['moon-free'] } })]))))
    expect(labels().some((l) => /^Suggested for tonight.*Check your food settings\.$/.test(l))).toBe(true)
    await app.press('More ideas')
    expect(app.screen.getByText(/moon-free/)).toBeTruthy()
  })
})

describe('no line and no work', () => {
  const yearReads = async (app: App) => {
    const reads: string[] = []
    await onHistoryRead(app, (from) => void reads.push(from))
    return reads
  }

  it.each([
    ['suggestions are off', seed(4, async ({ driver }) => void (await driver.run("INSERT INTO kv (key, value) VALUES ('ideas.enabled', '0')")))],
    ['dinner is hidden', seed(4, async ({ driver }) => void (await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { categories: { dinner: { hidden: true } } } })])))],
    ['there are no recipes', seed(0)],
    [
      'both dinners are planned',
      seed(4, async ({ repos }, household_id) => {
        for (const date of ['2026-12-01', '2026-12-02']) await repos.meals.upsertSlot({ household_id, date, meal_type: 'dinner', title: 'Soup' })
      }),
    ],
  ])('when %s', async (_why, from) => {
    const app = await renderApp({ seed: from })
    const reads = await yearReads(app)
    await app.press('Meals tab')
    await started(app)
    expect([line(), line('tomorrow')]).toEqual([null, null])
    expect(reads).toEqual([])
  })

  it('reads the year once, and calculates again only after a change, and only in front', async () => {
    const app = await renderApp({ seed: seed() })
    const reads = await yearReads(app)
    const { calendarTraceLines } = await import('../../lib/calendar-trace')
    const runs = () => calendarTraceLines().filter((l) => / ideas\b/.test(l)).length
    const before = runs()
    await app.press('Meals tab')
    await started(app)
    expect([line() !== null, runs() - before]).toEqual([true, 1])
    expect(reads).not.toEqual([])

    await app.press('Tasks tab')
    const { recipes } = await app.repos()
    await act(async () => void (await recipes.update('r0', { title: 'Rice pot' })))
    await app.waitForIdle()
    await settle(app)
    expect(runs() - before).toBe(1)
    await app.press('Meals tab')
    await settle(app)
    expect(runs() - before).toBe(2)
    const read = reads.length
    await app.press('Tasks tab')
    await app.press('Meals tab')
    await settle(app)
    expect(runs() - before).toBe(2)
    expect(reads.length).toBe(read)
  })

  it('a dinner written while the year is read counts', async () => {
    const app = await renderApp({ seed: seed(2) })
    const { mealSeries } = await app.repos()
    const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    await writeDuringHistoryRead(app, () =>
      mealSeries.create({ household_id, meal_type: 'lunch', dishes: [{ title: TITLES[0]!, recipe_id: 'r0' }], recurrence: 'RRULE:FREQ=DAILY', start_date: '2026-11-28', end_date: '2026-11-30' })
    )
    await app.press('Meals tab')
    await started(app)
    expect(app.db.get<{ n: number }>('SELECT count(*) AS n FROM meal_series')!.n).toBe(1)
    await app.press('More ideas')
    // Made yesterday, so inside the no-repeat window; it is only there because there are so few recipes.
    expect(labels().filter((l) => l.startsWith(`${TITLES[0]}.`))).toEqual([expect.stringContaining('Made yesterday.')])
  })

  it('a history that cannot be read leaves the screen as it was, without a line', async () => {
    const app = await renderApp({ seed: seed() })
    await onHistoryRead(app, () => {
      throw new Error('unreadable')
    })
    const client = app.natives.queryClients[0]
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } })
    app.allowConsoleError(/unreadable/)
    await app.press('Meals tab')
    await started(app)
    expect(line()).toBeNull()
    expect(app.screen.getByLabel('Plan week')).toBeTruthy()
  })
})
