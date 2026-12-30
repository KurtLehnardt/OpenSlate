/**
 * The suggestion on the dinner tile of Today (docs/specs/recipe-ideas.md 5.1, step 4 of section 14). The clock starts on
 * Tuesday, 1 December 2026, at 15:12 in America/New_York.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { capturesTouch, frameLayout } from '../../components/testing/rn-dom-mock'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { saveTodaySettings } from '../../lib/today/store'
import { renderApp, type App } from '../harness/app'
import { onHistoryRead } from '../harness/meal-history'
import type { SeedContext, SeedFn } from '../harness/seed'

const AFTERNOON = '2026-12-01T15:12:00'
const TODAY = '2026-12-01'
const DISHES: [title: string, food: string][] = [
  ['Rice bowl', 'rice'],
  ['Peanut noodles', 'peanut butter'],
  ['Beef stew', 'beef'],
  ['Baked salmon', 'salmon'],
]

type Home = SeedContext & { hid: string }
const home =
  (dishes = DISHES, more?: (h: Home) => Promise<unknown>): SeedFn =>
  async (ctx) => {
    const { repos, driver } = ctx
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: [
        { name: 'Ann', role: 'admin', color: MEMBER_COLORS[0] },
        { name: 'Mia', role: 'child', color: MEMBER_COLORS[1] },
      ],
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    for (const [i, [title, food]] of dishes.entries()) {
      await repos.recipes.create({
        id: `r${i}`, household_id: hid, title, description: null, ingredients: food ? [{ item: food, quantity: '1', unit: 'cup' }] : [], instructions: [], tags: [], source: 'manual',
      })
    }
    await more?.({ ...ctx, hid })
    await saveTodaySettings(driver, { show: true })
  }

const open = async (tab: 'Today' | 'Meals', seed = home(), now = AFTERNOON) => {
  const app = await renderApp({ seed, now })
  // With nobody stored a shared display asks who is using it, before any tab; the person closes that.
  if (app.screen.queryByLabel('Done')) await app.press('Done')
  await app.press(`${tab} tab`)
  // The calendar's read-ahead of the app's start ends.
  await app.advance(11_000)
  return app
}

const tiles = (app: App) => app.screen.queryByTestId('today-tiles')!
const inTiles = (app: App) => Array.from(tiles(app).querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!)
/** The headings of the tiles and what can be tapped in them, as VoiceOver reads them. */
const read = (app: App) => Array.from(tiles(app).querySelectorAll('[role=header], [role=button]'), (e) => e.getAttribute('aria-label') ?? e.textContent!)
/** The words of the suggestion, which follow its heading; undefined without one. */
const idea = (app: App) => {
  const all = read(app)
  const at = all.indexOf('Suggested for tonight')
  return at < 0 ? undefined : all[at + 1]
}
/** The dish the tile suggests, or null. */
const suggested = (app: App) => idea(app)?.split('.')[0] ?? null
/** The dish on the line of the Meals tab, or null. */
const onMeals = (app: App) =>
  app.screen
    .queryByTestId('suggested-line')
    ?.querySelector('[aria-label^="Suggested for tonight."]')
    ?.getAttribute('aria-label')
    ?.match(/^Suggested for tonight\. ([^.]+)\./)?.[1] ?? null
const dinners = (app: App) => app.db.all<{ date: string; title: string }>("SELECT date, title FROM meals WHERE meal_type = 'dinner' ORDER BY date")
/** Since the app started: its trace begins anew with each start. */
async function calculations(): Promise<number> {
  const { calendarTraceLines } = await import('../../lib/calendar-trace')
  return calendarTraceLines().filter((l) => / ideas\b/.test(l)).length
}
/** A write from outside the UI, as household sync would make it. */
async function arrives(app: App, write: (repos: Awaited<ReturnType<App['repos']>>, hid: string) => Promise<unknown>) {
  const repos = await app.repos()
  const { id } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await write(repos, id)))
  await app.waitForIdle()
}

describe('the suggestion on Today', () => {
  it('is the one of Meals, from one calculation, whichever screen is opened first', async () => {
    const app = await open('Meals')
    const dish = onMeals(app)!
    expect(await calculations()).toBe(1)
    await app.press('Today tab')
    await app.advance(1100)
    expect(suggested(app)).toBe(dish)
    await app.press('Meals tab')
    await app.advance(1100)
    expect([onMeals(app), await calculations()]).toEqual([dish, 1])
  })

  it('opened first, it calculates once for both', async () => {
    const app = await open('Today')
    const dish = suggested(app)!
    expect(DISHES.map(([title]) => title)).toContain(dish)
    await app.press('Meals tab')
    await app.advance(1100)
    expect([onMeals(app), await calculations()]).toEqual([dish, 1])
  })

  it('"Another idea" steps through three and starts again; "Plan it" plans the one shown, and Undo takes it back', async () => {
    const app = await open('Today')
    const first = suggested(app)!
    const seen = [first]
    for (let i = 0; i < 2; i++) {
      await app.press('Another idea')
      seen.push(suggested(app)!)
      expect(app.natives.announcements.at(-1)).toBe(`${seen.at(-1)}.`)
    }
    expect(new Set(seen).size).toBe(3)
    await app.press('Another idea')
    expect(suggested(app)).toBe(first)
    await app.press('Another idea')

    await app.press('Plan it')
    expect(dinners(app)).toEqual([{ date: TODAY, title: seen[1] }])
    expect(suggested(app)).toBeNull()
    expect(inTiles(app).find((l) => l.startsWith('Dinner, '))).toContain(`: ${seen[1]}.`)
    expect(app.screen.getByText(`${seen[1]} is planned for tonight.`)).toBeTruthy()
    await app.press('Meals tab')
    await app.advance(1100)
    expect(onMeals(app)).toBeNull()

    await app.press('Today tab')
    await app.advance(100)
    await app.press('Undo')
    expect(dinners(app)).toEqual([])
    await app.advance(1100)
    expect(suggested(app)).not.toBeNull()
  })

  it('a double tap plans once, and one on Undo takes it back without another word', async () => {
    const app = await open('Today')
    const twice = async (label: string) => {
      const button = app.screen.getByLabel(label) as HTMLElement
      await act(async () => {
        button.click()
        button.click()
      })
      await app.waitForIdle()
    }
    await twice('Plan it')
    expect(dinners(app)).toHaveLength(1)
    const said = app.natives.announcements.length
    await twice('Undo')
    expect(dinners(app)).toEqual([])
    expect(app.natives.announcements.slice(said)).toEqual([expect.stringMatching(/ is not planned any more\.$/)])
  })

  it('"Not planned" does not come up between the suggestion and the planned dinner', async () => {
    const app = await open('Today')
    const drawn = new Set<string>()
    const watch = new MutationObserver(() => inTiles(app).forEach((l) => drawn.add(l)))
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    await app.press('Plan it')
    watch.disconnect()
    expect(inTiles(app).find((l) => l.startsWith('Dinner, '))).toBeDefined()
    expect([...drawn]).not.toContain('Dinner: Not planned')
  })

  it('a tap on the words opens the week on Meals', async () => {
    const app = await open('Today')
    await app.press(/^(Rice bowl|Peanut noodles|Beef stew|Baked salmon)\. /)
    expect(app.route().pathname).toBe('/meals')
  })

  // A touch is not stopped by the test's DOM, so the pause is asked for what it would take.
  it('for half a second after a tile moved or changed its height, the tiles take no touch', async () => {
    const app = await open('Today')
    const column = tiles(app)
    // Each tile stands in a view of its own that takes no room.
    expect(Array.from(column.children, (c) => c.getAttribute('data-style'))).toEqual(Array.from(column.children, () => null))
    const dinner = column.firstElementChild as HTMLElement
    const report = (height: number) => act(async () => frameLayout(dinner, { x: 0, y: 0, width: 332, height }))

    expect(capturesTouch(column)).toBe(false)
    await report(254)
    expect(capturesTouch(column)).toBe(true)
    await app.advance(600)
    expect(capturesTouch(column)).toBe(false)
    await report(254)
    expect(capturesTouch(column)).toBe(false)
    // The minute clock moves nothing.
    await app.advance(3 * 60_000)
    expect(capturesTouch(column)).toBe(false)
    await report(196)
    expect(capturesTouch(column)).toBe(true)
  })

  it('a dinner that arrives from another device replaces it', async () => {
    const app = await open('Today')
    expect(suggested(app)).not.toBeNull()
    await arrives(app, (repos, household_id) => repos.meals.upsertSlot({ household_id, date: TODAY, meal_type: 'dinner', title: 'Soup' }))
    expect(suggested(app)).toBeNull()
    expect(inTiles(app).find((l) => l.startsWith('Dinner, '))).toContain(': Soup.')
  })

  it.each([
    ['nobody has chosen a profile', null],
    ['a child is chosen', 'Mia'],
  ])('plans without a PIN on a shared display when %s, as Meals does', async (_, current) => {
    const app = await open(
      'Today',
      home(DISHES, async ({ driver }) => {
        await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', 'shared')`)
        if (current) await driver.run(`UPDATE kv SET value = (SELECT id FROM members WHERE name = ?) WHERE key = 'current_member_id'`, [current])
        else await driver.run(`DELETE FROM kv WHERE key = 'current_member_id'`)
      })
    )
    await app.press('Plan it')
    expect(dinners(app)).toHaveLength(1)
    expect([app.screen.queryByLabel('Unlock'), app.screen.dialogs()]).toEqual([null, []])
    const chosen = app.db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'current_member_id'`)
    expect(chosen === undefined).toBe(current === null)
  })
})

describe('the warnings of the suggestion', () => {
  const LONG = 'Grandmother’s slow cooked chicken and sweet potato casserole with a crispy parmesan and herb crust'

  it('are all there under a long title, which gets three lines', async () => {
    const app = await open(
      'Today',
      // No ingredients, and a diet that nobody knows.
      home([[LONG, '']], async ({ driver }) => void (await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_preferences: { dietary_restrictions: ['moon-free'] } })])))
    )
    expect(app.screen.getByText(LONG).getAttribute('data-lines')).toBe('3')
    for (const text of ['Check your food settings.', 'Ingredients not known.']) {
      expect(app.screen.getByText(text).getAttribute('data-lines'), text).toBeNull()
      expect(idea(app)).toContain(text)
    }
    expect(app.screen.queryByLabel('Another idea')).toBeNull()
  })

  it('an allergy that arrives takes the dish away', async () => {
    const app = await open('Today', home([DISHES[1]!, DISHES[0]!]))
    if (suggested(app) !== 'Peanut noodles') await app.press('Another idea')
    expect(suggested(app)).toBe('Peanut noodles')
    await arrives(app, (repos) => repos.households.update({ settings: { meal_preferences: { dietary_restrictions: ['nut-free'] } } as never }))
    await app.advance(1100)
    expect(suggested(app)).toBe('Rice bowl')
    expect(app.screen.queryByText('Peanut noodles')).toBeNull()
  })
})

describe('the tile as it was, and nothing calculated', () => {
  const settings = (value: object) => async ({ driver }: Home) => void (await driver.run('UPDATE households SET settings = ?', [JSON.stringify(value)]))

  /** Today, with what was read of the year's meals and how often ideas were calculated. */
  async function quiet(seed: SeedFn, now = AFTERNOON) {
    const app = await renderApp({ seed, now })
    const reads: string[] = []
    await onHistoryRead(app, (from) => void reads.push(from))
    app.natives.sql!.start()
    await app.press('Today tab')
    await app.advance(11_000)
    // The recipe list, not the recipes of planned meals.
    const recipes = app.natives.sql!.stop().filter((s) => /FROM recipes\b/i.test(s.sql) && !/ IN \(/.test(s.sql)).length
    return { app, reads, recipes, calculated: await calculations() }
  }

  it.each([
    ['suggestions are switched off', home(DISHES, async ({ driver }) => void (await driver.run("INSERT INTO kv (key, value) VALUES ('ideas.enabled', '0')"))), AFTERNOON],
    ['there are no recipes', home([]), AFTERNOON],
    ['it is past 20:00', home(), '2026-12-01T20:05:00'],
  ])('when %s', async (_, seed, now) => {
    const { app, reads, calculated } = await quiet(seed, now)
    expect(inTiles(app).slice(0, 2)).toEqual(['Dinner: Not planned', 'Plan Dinner'])
    expect([reads, calculated]).toEqual([[], 0])
  })

  it('reads no recipes past 20:00', async () => {
    expect((await quiet(home(), '2026-12-01T20:05:00')).recipes).toBe(0)
  })

  it('when the food rules leave out every recipe', async () => {
    const { app } = await quiet(home(DISHES, settings({ meal_plan: { exclude_ingredients: ['rice', 'peanut', 'beef', 'salmon'] } })))
    expect(inTiles(app).slice(0, 2)).toEqual(['Dinner: Not planned', 'Plan Dinner'])
  })

  it('when tonight is planned, though tomorrow is not', async () => {
    const { app, reads, calculated } = await quiet(home(DISHES, ({ repos, hid }) => repos.meals.upsertSlot({ household_id: hid, date: TODAY, meal_type: 'dinner', title: 'Soup' })))
    expect(inTiles(app).find((l) => l.startsWith('Dinner, '))).toContain(': Soup.')
    expect([suggested(app), reads, calculated]).toEqual([null, [], 0])
  })

  it('at 20:00 the suggestion goes', async () => {
    const app = await open('Today', home(), '2026-12-01T19:58:00')
    expect(suggested(app)).not.toBeNull()
    await app.advance(3 * 60_000)
    await app.waitForIdle()
    expect(inTiles(app).slice(0, 2)).toEqual(['Dinner: Not planned', 'Plan Dinner'])
  })
})
