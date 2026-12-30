/**
 * The dinner and grocery tiles of the Today screen (docs/specs/today-screen.md 13, journeys 4 and 9, and the parts of
 * sections 3 and 6 that concern them). The clock starts on Tuesday, 1 December 2026, at 15:12 in America/New_York.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { layout } from '../../components/testing/rn-dom-mock'
import { exportJson, importBackup } from '../../lib/db/backup'
import { runMigrations } from '../../lib/db/migrations'
import { createRepos } from '../../lib/db/repos'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { saveTodaySettings, saveTodayTile } from '../../lib/today/store'
import { openNodeDriver } from '../../lib/db/testing/node-driver'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import type { SeedContext, SeedFn } from '../harness/seed'
import { DEVICES } from '../harness/world'

const drawn = vi.hoisted(() => ({ texts: [] as string[] }))
vi.mock('../../components/today/TodayText', async (original) => {
  const m = await original<typeof import('../../components/today/TodayText')>()
  return {
    ...m,
    TodayText: (props: Parameters<typeof m.TodayText>[0]) => {
      drawn.texts.push([props.children].flat().join(''))
      return m.TodayText(props)
    },
  }
})
/** What a list's add field asked of iOS with `autoFocus`, render by render. */
const addField = vi.hoisted(() => ({ autoFocus: [] as unknown[] }))
vi.mock('../../components/ui/Text', async (original) => {
  const m = await original<typeof import('../../components/ui/Text')>()
  const { createElement, forwardRef } = await import('react')
  const TextInput = forwardRef((props: Parameters<typeof m.TextInput>[0], ref) => {
    if (props.accessibilityLabel === 'Add item to list') addField.autoFocus.push(props.autoFocus)
    return createElement(m.TextInput, { ...props, ref } as never)
  })
  return { ...m, TextInput }
})
beforeEach(() => void ((drawn.texts = []), (addField.autoFocus = [])))

const MINUTE = 60_000
const AFTERNOON = '2026-12-01T15:12:00'
const TODAY = '2026-12-01'
const TOMORROW = '2026-12-02'

type Home = SeedContext & { hid: string }
const family =
  (more?: (home: Home) => Promise<unknown>, show = true): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: [
        { name: 'Ann', role: 'admin', color: MEMBER_COLORS[0] },
        { name: 'Mia', role: 'child', color: MEMBER_COLORS[1] },
      ],
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    await more?.({ repos, driver, hid })
    // The app opens on the calendar, so that the test decides when Today is drawn for the first time.
    if (show) await saveTodaySettings(driver, { show: true, start: false })
  }

const dishes = (...titles: string[]) => titles.map((title) => ({ title }))
/** A planned meal, with its event on the calendar when `linked`. */
async function meal({ repos, hid }: Home, date: string, meal_type: 'breakfast' | 'lunch' | 'dinner', titles: string[], linked = false) {
  const made = await repos.meals.upsertSlot({ household_id: hid, date, meal_type, title: titles[0], dishes: dishes(...titles) })
  if (linked) await repos.events.upsertForMeal(made.id)
  return made
}
const series = ({ repos, hid }: Home, meal_type: 'breakfast' | 'dinner', title: string, start_date = TODAY) =>
  repos.mealSeries.create({ household_id: hid, meal_type, dishes: dishes(title), recurrence: 'RRULE:FREQ=DAILY', start_date })
const list = async ({ repos, hid }: Home, name: string, open: string[], checked: string[] = [], list_type: 'shopping' | 'todo' = 'shopping') => {
  const made = await repos.lists.create({ household_id: hid, name, list_type })
  for (const text of open) await repos.listItems.create({ list_id: made.id, text })
  for (const text of checked) await repos.listItems.create({ list_id: made.id, text, checked: true })
  return made
}

/** The app on the Today tab. */
async function today(more?: (home: Home) => Promise<unknown>, options: RenderAppOptions = {}): Promise<App> {
  const app = await renderApp({ seed: family(more), now: AFTERNOON, ...options })
  await app.press('Today tab')
  expect(app.route().pathname).toBe('/today')
  return app
}

const measuredOnly = (el: Element) => el.closest('[data-important="no-hide-descendants"]') !== null
/** What stands on the screen from top to bottom, as VoiceOver reads it, without the tabs. */
const spoken = (app: App): string[] =>
  app.screen
    .getAllByLabel(/./)
    .filter((el) => !el.closest('[role=tablist]') && !measuredOnly(el) && !el.parentElement?.closest('[role=button]'))
    .map((el) => el.getAttribute('aria-label')!)
/** The rows of the agenda that name `words`. */
const inAgenda = (app: App, words: string) => spoken(app).filter((l) => l.includes(words) && !l.startsWith('Dinner') && !l.startsWith('Supper'))
/** The tiles' words, top to bottom: the headings and what can be tapped. */
const tiles = (app: App): string[] => {
  const column = app.screen.queryByTestId('today-tiles')
  if (!column) return []
  return Array.from(column.querySelectorAll('[role=header], [role=button]')).map((el) => el.getAttribute('aria-label') ?? el.textContent!)
}
const focused = () => document.activeElement?.getAttribute('aria-label') ?? null
function readsFrom(app: App): string[] {
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.push(String(e.query.queryKey[0]))
    })
  }
  return reads
}
/** A write from outside the UI, as household sync would make it. */
async function arrives(app: App, write: (home: Pick<Home, 'repos' | 'hid'>) => Promise<unknown>) {
  const repos = await app.repos()
  const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await write({ repos, hid })))
  await app.waitForIdle()
}
const BLUR = () => act(async () => (document.activeElement as HTMLElement).blur())

/** A week of meals: today's and tomorrow's dinner and a repeating one from Thursday, all on the calendar too. */
const WEEK = async (home: Home) => {
  await home.repos.households.patchSettings({ meal_plan: { add_to_calendar: true } })
  await meal(home, TODAY, 'dinner', ['Vegetable lasagna', 'green salad'], true)
  await meal(home, TOMORROW, 'dinner', ['Pizza'], true)
  await meal(home, TOMORROW, 'lunch', ['Soup'], true)
  await series(home, 'dinner', 'Taco night', '2026-12-03')
  await series(home, 'breakfast', 'Oats')
  await home.repos.events.create({ household_id: home.hid, title: 'Soccer practice', start_time: `${TODAY}T16:00:00`, end_time: `${TODAY}T17:30:00`, memberIds: [] })
}

describe('dinner', () => {
  it('shows today once: the tile says it, and no dinner stands in the agenda', async () => {
    const app = await today(WEEK)
    expect(tiles(app).slice(0, 2)).toEqual(['Dinner', expect.stringMatching(/^Dinner, .*: Vegetable lasagna and green salad\./)])
    expect(app.screen.has('with green salad')).toBe(true)
    expect(app.screen.getByText('Dinner').getAttribute('role')).toBe('header')
    for (const words of ['lasagna', 'Pizza', 'Taco night']) expect(inAgenda(app, words), words).toEqual([])
    // Other meals stay, linked and repeating.
    expect(inAgenda(app, 'Soup')).toHaveLength(1)
    expect(inAgenda(app, 'Oats').length).toBeGreaterThan(0)

    await app.press(/^Dinner, .*lasagna/)
    expect([app.route().pathname, app.route().params.week]).toEqual(['/meals', undefined])
    await app.press('Today tab')
    expect(app.route().pathname).toBe('/today')
  })

  /** Moves the calendar event of the dinner of `date` to the day `to`, as the event form does: the meal stays where it is. */
  async function movedOnCalendar(app: App, date: string, to: string) {
    const { id } = app.db.get<{ id: string }>('SELECT e.id FROM events e JOIN meals m ON m.id = e.meal_id WHERE m.date = ?', date)!
    await arrives(app, ({ repos }) => repos.events.update(id, { start_time: `${to}T17:00:00`, end_time: `${to}T18:30:00` }))
  }

  it("tomorrow's dinner event moved to today is listed: the tile does not show that meal", async () => {
    const app = await today((home) => meal(home, TOMORROW, 'dinner', ['Pizza'], true))
    expect(inAgenda(app, 'Pizza')).toEqual([])
    await movedOnCalendar(app, TOMORROW, TODAY)
    expect(tiles(app)[1]).toBe('Dinner: Not planned')
    expect(inAgenda(app, 'Pizza')).toHaveLength(1)
    expect(app.screen.has('Nothing planned today')).toBe(false)
  })

  it("today's dinner event moved to tomorrow is listed there, and the tile still names the meal", async () => {
    const app = await today((home) => meal(home, TODAY, 'dinner', ['Lasagna'], true))
    expect(inAgenda(app, 'Lasagna')).toEqual([])
    await movedOnCalendar(app, TODAY, TOMORROW)
    expect(tiles(app)[1]).toMatch(/: Lasagna\./)
    expect(inAgenda(app, 'Lasagna')).toHaveLength(1)
  })

  it.each([
    ['a place', { location: '12 Oak Street' }, '12 Oak Street'],
    ['a note', { description: 'Bring the folding chairs' }, 'Lasagna'],
    ['another title', { title: "Dinner at Grandma's" }, "Dinner at Grandma's"],
    ['another start', { start_time: `${TODAY}T16:30:00` }, '4:30'],
    ['another end', { end_time: `${TODAY}T20:00:00` }, '8:00'],
  ])("tonight's dinner event with %s is listed: the tile does not say that", async (_, change, words) => {
    const app = await today((home) => meal(home, TODAY, 'dinner', ['Lasagna'], true))
    expect(inAgenda(app, 'Lasagna')).toEqual([])
    const { id } = app.db.get<{ id: string }>('SELECT id FROM events')!
    await arrives(app, ({ repos }) => repos.events.update(id, change))
    expect(tiles(app)[1]).toMatch(/: Lasagna\./)
    expect(inAgenda(app, words)).toHaveLength(1)
    expect(app.screen.has('Nothing planned today')).toBe(false)
  })

  it('a dinner event that was only saved, or whose dishes or time of day changed with the meal, stays left out', async () => {
    const app = await today(async (home) => {
      await home.repos.households.patchSettings({ meal_plan: { meal_times: { dinner: '19:15' }, categories: { dinner: { name: 'Supper' } } } })
      await meal(home, TODAY, 'dinner', ['Vegetable lasagna', 'green salad'], true)
    })
    expect(inAgenda(app, 'lasagna')).toEqual([])
    const { id } = app.db.get<{ id: string }>('SELECT id FROM events')!
    await app.navigate(`/event/${id}`)
    await app.press('Edit event')
    await app.press('Save event')
    await app.navigate('/today')
    expect(inAgenda(app, 'lasagna')).toEqual([])
    const { id: mealId } = app.db.get<{ id: string }>('SELECT id FROM meals')!
    await arrives(app, ({ repos }) => repos.meals.addDish(mealId, { title: 'garlic bread' }))
    expect(app.db.get<{ title: string }>('SELECT title FROM events')!.title).toContain('garlic bread')
    expect(inAgenda(app, 'lasagna')).toEqual([])
  })

  it('switched off, the dinner events are in the agenda again, and there is no tile', async () => {
    const app = await today(WEEK)
    await app.navigate('/settings/today')
    expect(app.screen.getByLabel('Dinner').getAttribute('aria-checked')).toBe('true')
    await app.press('Dinner')
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
    expect(tiles(app).join()).not.toContain('Dinner')
    expect(inAgenda(app, 'lasagna')).toHaveLength(1)
    expect(inAgenda(app, 'Taco night').length).toBeGreaterThan(0)
  })

  it('a renamed category names the tile, and its repeating meals are still left out', async () => {
    const app = await today(async (home) => {
      await WEEK(home)
      await home.repos.households.patchSettings({ meal_plan: { categories: { dinner: { name: 'Supper' } } } })
    })
    expect(tiles(app)[0]).toBe('Supper')
    expect(inAgenda(app, 'Taco night')).toEqual([])
    expect(inAgenda(app, 'lasagna')).toEqual([])
  })

  it('a category renamed while the tile is shown: its repeating meals stay out of the agenda', async () => {
    const app = await today(WEEK)
    await arrives(app, ({ repos }) => repos.households.patchSettings({ meal_plan: { categories: { dinner: { name: 'Supper' } } } }))
    expect(tiles(app)[0]).toBe('Supper')
    expect(inAgenda(app, 'Taco night')).toEqual([])
  })

  it("today's lunch is not dinner", async () => {
    // In the morning, so that the lunch is still to come.
    const app = await today((home) => meal(home, TODAY, 'lunch', ['Soup'], true), { now: '2026-12-01T09:00:00' })
    expect(tiles(app)[1]).toBe('Dinner: Not planned')
    expect(inAgenda(app, 'Soup')).toHaveLength(1)
  })

  it('a hidden dinner category: no tile and no dinner event; shown again, both rules are back', async () => {
    const app = await today(async (home) => {
      await WEEK(home)
      await home.repos.households.patchSettings({ meal_plan: { categories: { dinner: { hidden: true } } } })
    })
    expect(tiles(app).join()).not.toMatch(/Dinner|Not planned/)
    for (const words of ['lasagna', 'Pizza', 'Taco night']) expect(inAgenda(app, words), words).toEqual([])
    expect(inAgenda(app, 'Soup')).toHaveLength(1)

    await arrives(app, ({ repos }) => repos.households.patchSettings({ meal_plan: { categories: { dinner: { hidden: null } } } } as never))
    expect(tiles(app)[0]).toBe('Dinner')
    expect(inAgenda(app, 'lasagna')).toEqual([])
  })

  it('no plan: "Not planned" and Plan, which opens the week; a meal planned elsewhere appears in place', async () => {
    const app = await today()
    expect(tiles(app).slice(0, 3)).toEqual(['Dinner', 'Dinner: Not planned', 'Plan Dinner'])
    await app.press('Plan Dinner')
    expect(app.route().pathname).toBe('/meals')
    await app.press('Today tab')
    await arrives(app, (home) => meal(home as Home, TODAY, 'dinner', ['Leftovers']))
    expect(tiles(app)[1]).toMatch(/^Dinner, .*: Leftovers\./)
    expect(app.screen.has('Not planned')).toBe(false)
  })

  it('a repeating dinner shows on its day, and a skipped day is not planned', async () => {
    let id = ''
    const app = await today(async (home) => void (id = (await series(home, 'dinner', 'Taco night', '2026-11-24')).id))
    expect(tiles(app)[1]).toMatch(/^Dinner, .*: Taco night\./)
    await arrives(app, ({ repos }) => repos.mealSeries.skipDay(id, TODAY))
    expect(tiles(app)[1]).toBe('Dinner: Not planned')
  })

  it('a planned meal and a repeating one on the same day are all named', async () => {
    const app = await today(async (home) => {
      await meal(home, TODAY, 'dinner', ['Soup'])
      await series(home, 'dinner', 'Bread')
      await series(home, 'dinner', 'Fruit')
    })
    // The planned meal first; repeating ones in the meal planner's order, which is that of their ids.
    expect(tiles(app)[1]).toMatch(/: Soup, (Bread and Fruit|Fruit and Bread)\./)
    // Another meal is not a side dish of the first.
    expect(app.screen.getByText(/^also (Bread|Fruit), 1 more$/)).toBeTruthy()
  })

  it("another meal is not counted among the first one's side dishes, and has a line's room", async () => {
    const app = await today(async (home) => {
      await meal(home, TODAY, 'dinner', ['Soup', 'fruit'])
      await series(home, 'dinner', 'Nuggets')
    })
    expect(app.screen.getByText('with fruit, also Nuggets').getAttribute('data-lines')).toBe('2')
    const { id } = app.db.get<{ id: string }>('SELECT id FROM meal_series')!
    await arrives(app, ({ repos }) => repos.mealSeries.skipDay(id, TODAY))
    expect(app.screen.getByText('with fruit').getAttribute('data-lines')).toBe('1')
  })

  it('shows and says who a dinner is for; one for everybody names nobody', async () => {
    const app = await today(async ({ repos, driver, hid }) => {
      const id = async (name: string) => (await driver.get<{ id: string }>('SELECT id FROM members WHERE name = ?', [name]))!.id
      await repos.meals.upsertSlot({ household_id: hid, date: TODAY, meal_type: 'dinner', title: 'Fish', dishes: dishes('Fish'), member_ids: [await id('Ann')] })
      await repos.mealSeries.create({ household_id: hid, meal_type: 'dinner', dishes: dishes('Nuggets'), recurrence: 'RRULE:FREQ=DAILY', start_date: TODAY, member_ids: [await id('Mia')] })
    })
    const who = () => app.screen.queryByTestId('today-tiles')!.querySelector('[aria-label^="Assigned to"]')
    expect([who()?.getAttribute('aria-label'), who()?.textContent]).toEqual(['Assigned to Ann and Mia', 'AM'])
    expect(tiles(app)[1]).toContain('For Ann and Mia.')
    expect(app.screen.has('also Nuggets')).toBe(true)

    const { id } = app.db.get<{ id: string }>('SELECT id FROM meals')!
    await arrives(app, ({ repos }) => repos.meals.setMembers(id, []))
    expect([who(), tiles(app)[1].includes('For ')]).toEqual([null, false])
  })

  it('midnight: the dinner of the new day', async () => {
    const app = await today(
      async (home) => {
        await meal(home, TODAY, 'dinner', ['Vegetable lasagna'])
        await meal(home, TOMORROW, 'dinner', ['Pizza'])
      },
      { now: '2026-12-01T23:58:30' }
    )
    expect(tiles(app)[1]).toContain('lasagna')
    await app.advance(90_000)
    expect(tiles(app)[1]).toContain('Pizza')
    await app.advance(10_000)
  })
})

describe('groceries', () => {
  const LISTS = async (home: Home) => {
    await list(home, 'Errands', ['Post'], [], 'todo')
    await list(home, 'Groceries', ['Milk', 'Bread'], ['Eggs'])
  }

  it('counts what is open on the shopping list, and follows it', async () => {
    const app = await today(LISTS)
    expect(tiles(app).slice(3)).toEqual(['Groceries', 'Groceries, 2 to buy', 'Add to Groceries'])
    const { id } = app.db.get<{ id: string }>(`SELECT id FROM lists WHERE name = 'Groceries'`)!
    await arrives(app, ({ repos }) => repos.listItems.create({ list_id: id, text: 'Rice' }))
    expect(tiles(app)).toContain('Groceries, 3 to buy')

    await app.press('Groceries, 3 to buy')
    expect(app.route().pathname).toBe(`/list/${id}`)
    expect(focused()).toBeNull()
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
  })

  it("the household's chosen list counts, not the first", async () => {
    const app = await today(async (home) => {
      await LISTS(home)
      const costco = await list(home, 'Costco', ['Coffee'])
      await home.repos.households.patchSettings({ meal_plan: { list_id: costco.id } })
    })
    expect(tiles(app).slice(3)).toEqual(['Costco', 'Costco, 1 to buy', 'Add to Costco'])
  })

  it('the heading and the labels name the list that is counted, and a long name moves Add below', async () => {
    /** How the words and Add stand to each other. */
    const layout = (app: App, heading: string) =>
      JSON.parse(app.screen.getByText(heading).parentElement!.parentElement!.parentElement!.getAttribute('data-style')!) as object
    const app = await today((home) => list(home, 'Groceries', ['Milk']))
    expect(layout(app, 'Groceries')).toMatchObject({ flexDirection: 'row' })

    const { id } = app.db.get<{ id: string }>('SELECT id FROM lists')!
    const name = 'Packing for summer camp'
    await arrives(app, ({ repos }) => repos.lists.update(id, { name }))
    expect(tiles(app).slice(3)).toEqual([name, `${name}, 1 to buy`, `Add to ${name}`])
    expect(app.screen.has('Groceries')).toBe(false)
    expect(layout(app, name)).toEqual({ alignItems: 'flex-start', gap: expect.any(Number) })
    await app.press(`Add to ${name}`)
    expect(app.route().pathname).toBe(`/list/${id}`)
  })

  it('Add opens the list with the field focused; the item is saved and Today shows one more (journey 4)', async () => {
    const app = await today(LISTS)
    const { id } = app.db.get<{ id: string }>(`SELECT id FROM lists WHERE name = 'Groceries'`)!
    await app.press('Add to Groceries')
    expect(app.route()).toMatchObject({ pathname: `/list/${id}`, stack: ['(tabs)', 'list/[id]'] })
    expect(focused()).toBe('Add item to list')
    // Read once: the same link works again, and nothing repeats it.
    expect(app.route().params.add).toBeUndefined()
    // iOS brings up the keyboard for a field that asks for it once its screen is on, which may be after the list is read
    // and the link is used up: the field goes on asking.
    expect([...new Set(addField.autoFocus)]).toEqual([true])

    await app.type('Add item to list', 'Coffee')
    await app.submit('Add item to list')
    expect(app.db.all('SELECT text FROM list_items WHERE list_id = ? AND checked = 0 ORDER BY sort_order', id)).toEqual([{ text: 'Milk' }, { text: 'Bread' }, { text: 'Coffee' }])
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
    expect(tiles(app)).toContain('Groceries, 3 to buy')
  })

  it('a link with ?add=1 focuses the field, also of a list already open, and adds nothing; other values do not', async () => {
    const app = await today(LISTS)
    const { id } = app.db.get<{ id: string }>(`SELECT id FROM lists WHERE name = 'Groceries'`)!
    const items = () => app.db.all('SELECT * FROM list_items')
    const before = items()
    for (const value of ['0', 'true', '', 'Coffee']) {
      await app.openLink(`/list/${id}?add=${value}`)
      expect(focused(), value).toBeNull()
    }
    await app.openLink(`/list/${id}`)
    expect(focused()).toBeNull()

    await app.openLink(`/list/${id}?add=1`)
    expect([focused(), app.route().params.add, app.route().stack]).toEqual(['Add item to list', undefined, ['(tabs)', 'list/[id]']])
    await BLUR()
    await app.openLink(`/list/${id}?add=1`)
    expect(focused()).toBe('Add item to list')
    expect(items()).toEqual(before)
    expect(app.db.all('SELECT * FROM lists')).toHaveLength(2)
  })

  it('a link that starts the app focuses too; one to a list that does not exist creates nothing', async () => {
    const app = await today(LISTS)
    const { id } = app.db.get<{ id: string }>(`SELECT id FROM lists WHERE name = 'Groceries'`)!
    await app.relaunch(`/list/${id}?add=1`)
    expect(focused()).toBe('Add item to list')
    await app.relaunch('/list/nothing?add=1')
    expect([focused(), app.route().params.add]).toEqual([null, undefined])
    expect(app.db.all('SELECT * FROM lists')).toHaveLength(2)
  })

  it('no shopping list: "Nothing to buy"; Add makes "Groceries" once and opens it', async () => {
    const app = await today((home) => list(home, 'Errands', ['Post'], [], 'todo'))
    expect(tiles(app).slice(3)).toEqual(['Groceries', 'Groceries, nothing to buy', 'Add to Groceries'])
    await app.press('Groceries, nothing to buy')
    expect(app.route().pathname).toBe('/lists')
    await app.press('Today tab')

    const add = app.screen.getByLabel('Add to Groceries')
    await act(async () => void (add.click(), add.click()))
    await app.waitForIdle()
    const made = app.db.all<{ id: string }>(`SELECT id FROM lists WHERE name = 'Groceries' AND list_type = 'shopping'`)
    expect(made).toHaveLength(1)
    expect(app.route()).toMatchObject({ pathname: `/list/${made[0].id}`, stack: ['(tabs)', 'list/[id]'] })
    expect(focused()).toBe('Add item to list')
    expect(app.db.all('SELECT * FROM list_items WHERE list_id = ?', made[0].id)).toEqual([])
  })
})

describe('a list that cannot be made', () => {
  it('Add says so and stays; the next tap makes it', async () => {
    const app = await today()
    app.allowConsoleError(/disk full/)
    const repos = await app.repos()
    const real = repos.lists.create
    repos.lists.create = () => Promise.reject(new Error('disk full'))
    await app.press('Add to Groceries')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not create the list', message: 'disk full' })
    expect(app.route().pathname).toBe('/today')
    await app.answerAlert('OK')
    repos.lists.create = real
    await app.press('Add to Groceries')
    expect([app.route().pathname.startsWith('/list/'), app.db.all('SELECT * FROM lists').length]).toEqual([true, 1])
  })
})

describe('below the agenda', () => {
  it('the agenda takes only the rows that fit above the tiles, as high as they are measured', async () => {
    const app = await today(
      async ({ repos, hid }) => {
        for (let i = 0; i < 14; i++) {
          const at = `${TODAY}T${16 + Math.floor(i / 3)}:${String((i % 3) * 20).padStart(2, '0')}:00`
          await repos.events.create({ household_id: hid, title: `Practice ${i + 1}`, start_time: at, memberIds: [] })
        }
      },
      { device: { ...DEVICES.ipad, width: 810, height: 1080 } }
    )
    const later = () => Number(app.screen.getByLabel(/more later/).getAttribute('aria-label')!.match(/^(\d+) more later/)![1])
    const before = later()
    const column = app.screen.queryByTestId('today-tiles')!.parentElement!
    await act(async () => layout(column, 762, 400))
    await app.waitForIdle()
    expect(later()).toBeGreaterThanOrEqual(before + 4)
  })
})

describe('reading', () => {
  /** Makes a read fail or wait, from now on, until released. */
  async function reads(app: App, repo: 'meals' | 'lists', method: 'listRange' | 'listWithItems') {
    const repos = await app.repos()
    const target = repos[repo] as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
    const real = target[method]
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    return {
      hold: () => void (target[method] = (...args) => gate.then(() => real(...args))),
      fail: () => void (target[method] = () => Promise.reject(new Error('disk'))),
      /** Lets reads through again; `app.waitForIdle()` once everything is released. */
      release() {
        target[method] = real
        open()
      },
    }
  }
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const tap = (app: App, label: string) => act(async () => void (app.screen.getByLabel(label).click(), await vi.advanceTimersByTimeAsync(0)))
  const never = (app: App) => expect(app.screen.text()).not.toMatch(/Not planned|Nothing to buy/)

  it('while reading: no words of an empty day, a quiet shape after a moment, then the answer', async () => {
    const app = await renderApp({ seed: family(), now: AFTERNOON })
    await app.advance(10_000)
    const meals = await reads(app, 'meals', 'listRange')
    const lists = await reads(app, 'lists', 'listWithItems')
    meals.hold()
    lists.hold()
    await tap(app, 'Today tab')
    never(app)
    expect(app.screen.queryByLabel('Loading dinner')).toBeNull()
    await pass(310)
    never(app)
    expect(app.screen.getByLabel('Loading dinner')).toBeTruthy()
    expect(app.screen.getByLabel('Loading the list')).toBeTruthy()
    // Nothing is created while the lists are unknown.
    expect(app.screen.getByLabel('Add to Groceries').getAttribute('aria-disabled')).toBe('true')
    meals.release()
    lists.release()
    await app.waitForIdle()
    expect(tiles(app)).toEqual(['Dinner', 'Dinner: Not planned', 'Plan Dinner', 'Groceries', 'Groceries, nothing to buy', 'Add to Groceries'])
    await app.advance(30_000)
  })

  it('a failed read says so, never an empty day; Try again reads it', async () => {
    const app = await renderApp({ seed: family(), now: AFTERNOON })
    app.allowConsoleError(/disk/)
    const meals = await reads(app, 'meals', 'listRange')
    const lists = await reads(app, 'lists', 'listWithItems')
    meals.fail()
    lists.fail()
    await tap(app, 'Today tab')
    await pass(5_000)
    never(app)
    expect(app.screen.has('Could not load dinner')).toBe(true)
    expect(app.screen.has('Could not load the list')).toBe(true)
    expect(app.screen.queryByLabel('Add to Groceries')).toBeNull()
    expect(app.screen.queryByLabel('Plan Dinner')).toBeNull()

    meals.release()
    lists.release()
    await app.press('Try loading dinner again')
    await app.press('Try loading the list again')
    expect(tiles(app)).toEqual(['Dinner', 'Dinner: Not planned', 'Plan Dinner', 'Groceries', 'Groceries, nothing to buy', 'Add to Groceries'])
    await app.advance(30_000)
  })

  it('Try again keeps its place while it reads, and says again that it could not', async () => {
    const app = await renderApp({ seed: family(), now: AFTERNOON })
    app.allowConsoleError(/disk/)
    const meals = await reads(app, 'meals', 'listRange')
    meals.fail()
    await tap(app, 'Today tab')
    await pass(5_000)
    const button = () => app.screen.getByLabel('Try loading dinner again')

    await tap(app, 'Try loading dinner again')
    await pass(5_000)
    expect([app.screen.has('Loading dinner'), app.screen.has('Could not load dinner'), button().getAttribute('aria-disabled')]).toEqual([false, true, null])

    meals.release()
    const slow = await reads(app, 'meals', 'listRange')
    slow.hold()
    await tap(app, 'Try loading dinner again')
    await pass(1_000)
    expect([app.screen.has('Loading dinner'), button().getAttribute('aria-disabled')]).toEqual([true, 'true'])
    // The first words keep their room, unseen and unread, so that the button stays where it is.
    expect(measuredOnly(app.screen.getByText('Could not load dinner'))).toBe(true)
    expect(JSON.parse(app.screen.getByText('Loading dinner').getAttribute('data-style')!)).toMatchObject({ position: 'absolute', top: 0 })
    slow.release()
    await app.waitForIdle()
    expect([app.screen.has('Could not load dinner'), app.screen.has('Not planned')]).toEqual([false, true])
    await app.advance(30_000)
  })

  it('a change that cannot be read does not turn into "Nothing to buy"', async () => {
    const app = await today((home) => list(home, 'Groceries', []))
    app.allowConsoleError(/disk/)
    const lists = await reads(app, 'lists', 'listWithItems')
    lists.fail()
    const { id } = app.db.get<{ id: string }>('SELECT id FROM lists')!
    const repos = await app.repos()
    await act(async () => void (await repos.listItems.create({ list_id: id, text: 'Rice' })))
    await pass(5_000)
    expect(app.screen.has('Nothing to buy')).toBe(false)
    expect(app.screen.has('Could not load the list')).toBe(true)
    lists.release()
    await app.press('Try loading the list again')
    expect(tiles(app)).toContain('Groceries, 1 to buy')
    await app.advance(30_000)
  })

  it('a tile that could not be read is read again by itself, on a wall that nobody touches', async () => {
    const app = await today((home) => list(home, 'Groceries', []))
    app.allowConsoleError(/disk/)
    const lists = await reads(app, 'lists', 'listWithItems')
    lists.fail()
    const { id } = app.db.get<{ id: string }>('SELECT id FROM lists')!
    const repos = await app.repos()
    await act(async () => void (await repos.listItems.create({ list_id: id, text: 'Rice' })))
    await pass(5_000)
    expect(app.screen.has('Could not load the list')).toBe(true)
    lists.release()
    await app.advance(5 * MINUTE)
    expect(tiles(app)).toContain('Groceries, 1 to buy')
    // Read, so nothing is polled any more.
    const after = readsFrom(app)
    await app.advance(10 * MINUTE)
    expect(after.filter((k) => k === 'lists' || k === 'meals')).toEqual([])
  })
})

describe('the switches', () => {
  it('are stored for the backup, not for sync; with both off the agenda has the whole width and nothing is read', async () => {
    const app = await today((home) => list(home, 'Groceries', ['Milk']))
    const synced = app.db.all('SELECT * FROM change_log')
    await app.navigate('/settings/today')
    await app.press('Dinner')
    await app.press('Groceries')
    expect(app.db.all(`SELECT value FROM kv WHERE key = 'today.tiles'`)).toEqual([{ value: '{"dinner":false,"groceries":false}' }])
    expect(app.db.all('SELECT * FROM change_log')).toEqual(synced)

    await app.relaunch()
    const reads = readsFrom(app)
    await app.press('Today tab')
    expect(app.screen.queryByTestId('today-tiles')).toBeNull()
    expect(reads.filter((key) => key === 'meals' || key === 'lists')).toEqual([])
  })

  it('a backup carries them into a new install; the Today tab follows the device (journey 9)', async () => {
    /** The backup of a household's wall iPad with two tiles switched off and Today on. */
    const backup = async () => {
      const wall = openNodeDriver()
      await runMigrations(wall)
      await family()({ repos: createRepos(wall), driver: wall })
      await saveTodayTile(wall, 'dinner', false)
      await saveTodayTile(wall, 'groceries', false)
      const json = JSON.stringify(await exportJson(wall))
      wall.close()
      return json
    }
    const app = await renderApp({ seed: async ({ driver }) => void (await importBackup(driver, await backup())), now: AFTERNOON })
    // "Show Today" is this device's own choice: a new install has not made it.
    expect([app.route().pathname, app.screen.queryByLabel('Today tab')]).toEqual(['/calendar', null])
    await app.navigate('/settings/today')
    expect(['Show Today', 'Dinner', 'Groceries'].map((l) => app.screen.getByLabel(l).getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    await app.press('Show Today')
    await app.press('Back')
    await app.press('Today tab')
    expect(app.screen.queryByTestId('today-tiles')).toBeNull()
  })
})

describe('cost', () => {
  it('with Today off, neither meals nor lists nor the switches are read', async () => {
    const app = await renderApp({ seed: family(undefined, false), now: AFTERNOON })
    const keys = app.natives.queryClients.flatMap((c) => c.getQueryCache().getAll().map((q) => q.queryKey[0]))
    expect(keys.filter((k) => k === 'today-tiles' || k === 'lists')).toEqual([])
    const reads = readsFrom(app)
    await app.openLink('/today')
    expect(drawn.texts).toEqual([])
    expect(reads.filter((k) => k === 'today-tiles' || k === 'lists')).toEqual([])
  })

  it('at rest the tiles are not drawn again and nothing is read, in front or behind another tab', async () => {
    const app = await today(async (home) => {
      await meal(home, TODAY, 'dinner', ['Vegetable lasagna'])
      await list(home, 'Groceries', ['Milk'])
    })
    await app.advance(10_000)
    const reads = readsFrom(app)
    const tileTexts = () => drawn.texts.filter((t) => /Dinner|lasagna|Groceries|to buy|Add/.test(t))
    drawn.texts = []
    await app.advance(5 * MINUTE)
    expect([tileTexts(), reads]).toEqual([[], []])
    await app.press('Lists tab')
    drawn.texts = []
    await app.advance(5 * MINUTE)
    expect([drawn.texts, reads.filter((k) => k !== 'list-detail')]).toEqual([[], []])
  })
})
