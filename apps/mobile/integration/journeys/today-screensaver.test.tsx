/**
 * Today on the screensaver (docs/specs/today-screen.md 8, and journey 13 of section 13): the band with the next event
 * and dinner. The clock starts on Tuesday, 1 December 2026, at 15:12 in America/New_York, on a shared iPad whose
 * screensaver comes up after 5 minutes without a touch.
 */
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { layout } from '../../components/testing/rn-dom-mock'
import { touch } from '../../components/testing/rn-touch'
import { patchDeviceSettings } from '../../lib/external-calendar/device/settings'
import { saveDeviceMode } from '../../lib/device-mode-store'
import type { DeviceMode } from '../../lib/device-mode'
import { patchScreensaverSettings } from '../../lib/screensaver/persist'
import type { ScreensaverSettings } from '../../lib/screensaver/settings'
import { patchSleepSettings } from '../../lib/screensaver/sleep-persist'
import { saveTodaySettings, saveTodayTile, skipTodayNotice } from '../../lib/today/store'
import { DEVICE_EVENT, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedContext, type SeedFn } from '../harness/seed'
import { DEVICES, type AppStateName } from '../harness/world'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = '2026-12-01T15:12:00'
const TODAY = '2026-12-01'
const TOMORROW = '2026-12-02'

type Home = SeedContext & { hid: string }

const event = ({ repos, hid }: Pick<Home, 'repos' | 'hid'>, title: string, start: string, end: string, all_day = false) =>
  repos.events.create({ id: title, household_id: hid, title, start_time: `${start}:00`, end_time: `${end}:00`, all_day, location: 'North field', memberIds: [] })
const dinner = ({ repos, hid }: Pick<Home, 'repos' | 'hid'>, date: string, ...titles: string[]) =>
  repos.meals.upsertSlot({ household_id: hid, date, meal_type: 'dinner', title: titles[0], dishes: titles.map((title) => ({ title })) })

/** A piano lesson that is on, two events to come, one tomorrow, and dinner on both days. */
const PLANNED = async (home: Home) => {
  await event(home, 'Library books', `${TODAY}T00:00`, `${TODAY}T23:59`, true)
  await event(home, 'Piano lesson', `${TODAY}T15:00`, `${TODAY}T15:45`)
  await event(home, 'Soccer practice', `${TODAY}T16:00`, `${TODAY}T17:30`)
  await event(home, 'Swim class', `${TODAY}T18:00`, `${TODAY}T18:45`)
  await event(home, 'Vet', `${TOMORROW}T08:00`, `${TOMORROW}T09:00`)
  await dinner(home, TODAY, 'Vegetable lasagna', 'Green salad')
  await dinner(home, TOMORROW, 'Pizza')
}

interface Setup {
  mode?: DeviceMode
  saver?: Partial<ScreensaverSettings>
  plan?: (home: Home) => Promise<unknown>
  more?: (home: Home) => Promise<unknown>
}
const wall =
  ({ mode = 'shared', saver, plan = PLANNED, more }: Setup = {}): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id: hid } = (await ctx.repos.households.get())!
    await saveDeviceMode(ctx.driver, mode)
    await skipTodayNotice(ctx.driver)
    await patchScreensaverSettings(ctx.driver, { enabled: true, ...saver })
    await plan({ ...ctx, hid })
    await more?.({ ...ctx, hid })
  }
const open = (setup?: Setup, options: RenderAppOptions = {}) => renderApp({ seed: wall(setup), now: NOW, start: 'default', ...options })

const saverUp = (app: App) => app.screen.queryByTestId('screensaver-overlay') !== null
/** Nobody touches the display until the screensaver comes up. */
async function idle(app: App) {
  await app.advance(5 * MINUTE + 1_000)
  expect(saverUp(app)).toBe(true)
}
async function wake(app: App) {
  const cover = app.screen.getByTestId('screensaver-overlay')
  for (const type of ['touchstart', 'touchend'] as const) {
    await act(async () => touch(cover, type, 600, 400))
    await app.waitForIdle()
  }
  expect(saverUp(app)).toBe(false)
}
/** The words of the band, line by line; null without one. */
function band(app: App): string[] | null {
  const el = app.screen.queryByTestId('screensaver-today')
  return el && Array.from(el.querySelectorAll('[data-lines]')).map((line) => line.textContent!)
}
/** Everything the screensaver says, drawn or for VoiceOver. */
const everything = (app: App) => app.screen.getByTestId('screensaver-area').outerHTML
/** After "Screensaver", the time and the date. */
const spoken = (app: App) => app.screen.getByTestId('screensaver-overlay').getAttribute('aria-label')!.split('. ').slice(2).join('. ')

async function arrives(app: App, write: (home: Pick<Home, 'repos' | 'hid'>) => Promise<unknown>) {
  const repos = await app.repos()
  const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await write({ repos, hid })))
  await app.waitForIdle()
}
/** Counts what is asked of the device's calendars, and lets them answer after `ms`. */
function calendarReads(app: App, ms = 0): { count: number } {
  const reads = { count: 0 }
  const { calendars } = app.natives.calendar
  Object.defineProperty(app.natives.calendar, 'calendars', {
    configurable: true,
    get: () => ((reads.count += 1), ms ? new Promise((done) => setTimeout(() => done(calendars), ms)) : calendars),
  })
  return reads
}
async function appState(app: App, state: AppStateName) {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
const observers: MutationObserver[] = []
afterEach(() => observers.splice(0).forEach((o) => o.disconnect()))
/** What the band has said from now on, each change once; null for a moment in which it was not there. */
function watch(app: App): (string | null)[] {
  const seen: (string | null)[] = []
  const note = () => {
    const now = saverUp(app) ? (band(app)?.join(' | ') ?? null) : 'closed'
    if (seen.at(-1) !== now) seen.push(now)
  }
  note()
  const observer = new MutationObserver(note)
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  observers.push(observer)
  return seen
}

/** A choice as VoiceOver names it. */
const choice = (label: string) => `Today on the screensaver: ${label}`
const BOTH = ['Next, 4:00 PM', 'Soccer practice', 'Dinner', 'Vegetable lasagna']

describe('journey 13', () => {
  it('on a shared iPad the band shows the next event and dinner, and says no place and no person', async () => {
    const app = await open()
    await idle(app)
    expect(band(app)).toEqual(BOTH)
    expect(spoken(app)).toBe('Next: Soccer practice, 4:00 PM. Dinner: Vegetable lasagna')
    expect(everything(app)).not.toContain('North field')
    await wake(app)
    expect(app.route().pathname).toBe('/today')
  })

  it('"Times only" hides the title, and "Off" hides the band; both are chosen in Settings and survive a restart', async () => {
    const app = await open()
    const choose = async (label: string) => {
      await app.navigate('/settings/screensaver')
      await app.press(choice(label))
      expect(app.screen.getByLabel(choice(label)).getAttribute('aria-selected')).toBe('true')
      await app.press('Preview screensaver')
    }
    await app.navigate('/settings/today')
    await app.press('Today on the screensaver')
    expect(app.route().pathname).toBe('/settings/screensaver')
    expect(app.screen.getByLabel(choice('Times and titles')).getAttribute('aria-selected')).toBe('true')

    // What a parent has to know before choosing it for visitors.
    expect(app.screen.getByText(/Times only leaves out the event's title\. Dinner still shows its dish\./)).toBeTruthy()
    await choose('Times only')
    expect(band(app)).toEqual(['Next', '4:00 PM', 'Dinner', 'Vegetable lasagna'])
    expect(spoken(app)).toBe('Next: 4:00 PM. Dinner: Vegetable lasagna')
    expect(everything(app)).not.toContain('Soccer')
    await wake(app)

    await choose('Off')
    expect(band(app)).toBeNull()
    expect(spoken(app)).toBe('')
    await app.relaunch()
    await idle(app)
    expect(band(app)).toBeNull()
  })

  it('"Times only" never holds a title, whatever comes next', async () => {
    const app = await open({ saver: { today: 'times' } })
    await idle(app)
    const seen = watch(app)
    for (let i = 0; i < 18; i++) {
      await app.advance(30 * MINUTE)
      expect(everything(app)).not.toMatch(/Piano|Soccer|Swim|Vet|Library/)
    }
    expect(seen.map((s) => s!.split(' | Dinner | ')).map(([event]) => event)).toEqual(['Next | 4:00 PM', 'Next | 6:00 PM', 'Now | Until 6:45 PM', 'Tomorrow | 8:00 AM', 'Next | 8:00 AM'])
  })

  it('sleep mode never shows it', async () => {
    const app = await open({ more: ({ driver }) => patchSleepSettings(driver, { enabled: true, bedtime: '15:30', wakeTime: '06:00' }) })
    await idle(app)
    expect(band(app)).toEqual(BOTH)
    await app.advance(20 * MINUTE)
    expect(app.screen.queryByTestId('sleep-overlay')).not.toBeNull()
    expect(band(app)).toBeNull()
    expect(document.body.textContent).not.toContain('Dinner: Vegetable lasagna')
    expect(app.clock.pending().filter((t) => t.createdBy.includes('lib/today/clock'))).toEqual([])
  })
})

describe('until somebody chooses', () => {
  it.each([
    ['a personal iPad', 'personal', DEVICES.ipad],
    ['a personal iPhone', 'personal', DEVICES.iphone],
    ['an iPhone that is a shared display', 'shared', DEVICES.iphone],
  ] as const)('%s has no band, and can have one', async (_, mode, device) => {
    const app = await open({ mode }, { device })
    await idle(app)
    expect(band(app)).toBeNull()
    expect(spoken(app)).toBe('')
    await wake(app)
    await app.navigate('/settings/screensaver')
    expect(app.screen.getByLabel(choice('Off')).getAttribute('aria-selected')).toBe('true')
    await app.press(choice('Times and titles'))
    await app.press('Preview screensaver')
    expect(band(app)).toEqual(BOTH)
  })
})

describe('time passes', () => {
  it('each event gives way to the next, the last one to tomorrow, and midnight to the new day, without a blink', async () => {
    const app = await open()
    await idle(app)
    const seen = watch(app)
    await app.advance(18 * HOUR)
    expect(seen).toEqual([
      'Next, 4:00 PM | Soccer practice | Dinner | Vegetable lasagna',
      'Next, 6:00 PM | Swim class | Dinner | Vegetable lasagna',
      'Now, until 6:45 PM | Swim class | Dinner | Vegetable lasagna',
      'Tomorrow, 8:00 AM | Vet | Dinner | Vegetable lasagna',
      'Next, 8:00 AM | Vet | Dinner | Pizza',
      'Now, until 9:00 AM | Vet | Dinner | Pizza',
      'Dinner | Pizza',
    ])
  })

  it('a day later, back from the background, it is the new day', async () => {
    const app = await open()
    await appState(app, 'background')
    await app.advance(17 * HOUR)
    await appState(app, 'active')
    await idle(app)
    expect(band(app)).toEqual(['Now, until 9:00 AM', 'Vet', 'Dinner', 'Pizza'])
  })

  it("the household's day and times, also where the device is in another zone", async () => {
    const app = await open({
      plan: async (home) => {
        await home.repos.households.update({ timezone: 'Europe/Berlin' })
        // It is 21:12 in Berlin.
        await event(home, 'Call home', `${TODAY}T22:00`, `${TODAY}T22:30`)
        await dinner(home, TODAY, 'Soup')
        await dinner(home, TOMORROW, 'Pizza')
      },
    })
    await idle(app)
    expect(band(app)).toEqual(['Next, 10:00 PM', 'Call home', 'Dinner', 'Soup'])
    await app.advance(3 * HOUR)
    expect(band(app)).toEqual(['Dinner', 'Pizza'])
  })
})

describe('data changes', () => {
  it('what another device writes shows in its place, without a blink', async () => {
    const app = await open()
    await idle(app)
    const seen = watch(app)
    await arrives(app, (home) => event(home, 'Pick up Leo', `${TODAY}T15:30`, `${TODAY}T15:40`))
    await arrives(app, (home) => dinner(home, TODAY, 'Beef stew'))
    await arrives(app, ({ repos }) => repos.events.remove('Pick up Leo'))
    expect(seen).toEqual([
      BOTH.join(' | '),
      'Next, 3:30 PM | Pick up Leo | Dinner | Vegetable lasagna',
      'Next, 3:30 PM | Pick up Leo | Dinner | Beef stew',
      'Next, 4:00 PM | Soccer practice | Dinner | Beef stew',
    ])
  })

  it('a calendar of the device is part of it, and what is added there shows after the next poll', async () => {
    const appointment = { ...DEVICE_EVENT, title: 'Haircut', startDate: '2026-12-01T21:30:00.000Z', endDate: '2026-12-01T22:00:00.000Z' }
    const app = await open(
      { plan: async () => {}, more: ({ driver }) => patchDeviceSettings(driver, { selected: ['ek-work'] }) },
      { natives: (w) => (withDeviceCalendar(w), void w.calendar.events.push(appointment)) }
    )
    // Nothing under the screensaver reads the calendars on this screen.
    await app.press('Meals tab')
    await idle(app)
    expect(band(app)).toEqual(['Next, 4:30 PM', 'Haircut'])
    app.natives.calendar.events.push({ ...appointment, id: 'ek-2', title: 'School run', startDate: '2026-12-01T20:45:00.000Z', endDate: '2026-12-01T21:00:00.000Z' })
    await app.advance(5 * MINUTE + 1_000)
    expect(band(app)).toEqual(['Next, 3:45 PM', 'School run'])
  })
})

describe('when something is slow or broken', () => {
  it('a meal that cannot be read as one takes the band away, not the screensaver', async () => {
    // Without the Today screen, whose dinner tile reads the same row.
    const app = await open({ more: ({ driver }) => saveTodaySettings(driver, { show: false }) })
    app.allowConsoleError(/no meal|TodayBand|<Band>|reading 'map'/)
    const repos = await app.repos()
    repos.meals.listRange = (async () => [{ id: 'm', date: TODAY, meal_type: 'dinner', title: null, extra_dishes: null, member_ids: null }]) as never
    await idle(app)
    expect(band(app)).toBeNull()
    expect(document.body.textContent).not.toContain('Something went wrong')
    await wake(app)
  })

  it('the clock does not move while a slow calendar is read and no dinner is planned', async () => {
    const app = await open(
      {
        saver: { clockPosition: 'bottom-left' },
        plan: (home) => event(home, 'Vet', `${TOMORROW}T08:00`, `${TOMORROW}T09:00`),
        // Nothing under the screensaver has read the calendar before.
        more: async ({ driver }) => void (await patchDeviceSettings(driver, { selected: ['ek-work'] }), await saveTodaySettings(driver, { show: false })),
      },
      { natives: withDeviceCalendar, now: `${TODAY}T15:12:54` }
    )
    calendarReads(app, 9_000)
    for (let i = 0; i < 4_000 && !saverUp(app); i++) await act(async () => void (await vi.advanceTimersByTimeAsync(100)))
    act(() => {
      layout(app.screen.getByTestId('screensaver-area'), 1024, 768)
      layout(app.screen.getByTestId('screensaver-clock-box'), 600, 220)
    })
    const places = new Set<string>()
    for (let i = 0; i < 80; i++) {
      places.add(/"translateY":([-0-9.]+)/.exec(app.screen.getByTestId('screensaver-clock').getAttribute('data-style')!)![1]!)
      if (i === 60) expect(band(app)).toBeNull()
      // Past the full minute, when the clock is drawn again.
      await act(async () => void (await vi.advanceTimersByTimeAsync(i < 70 ? 100 : 1_000)))
    }
    expect([...places]).toHaveLength(1)
    expect(band(app)).toEqual(['Tomorrow, 8:00 AM', 'Vet'])
  })
})

describe('the same dinner and events as Today', () => {
  it('a repeating dinner is dinner, and not an event as well', async () => {
    const app = await open({
      plan: async (home) => {
        await home.repos.households.patchSettings({ meal_plan: { add_to_calendar: true } })
        await home.repos.mealSeries.create({ household_id: home.hid, meal_type: 'dinner', dishes: [{ title: 'Taco night' }], recurrence: 'RRULE:FREQ=DAILY', start_date: TODAY })
      },
    })
    await idle(app)
    expect(band(app)?.slice(0, 2)).not.toContain('Next, 6:00 PM')
    expect(band(app)?.slice(-2)).toEqual(['Dinner', 'Taco night'])
  })

  it('where Today has no dinner tile there is no dinner', async () => {
    const app = await open({ more: ({ driver }) => saveTodayTile(driver, 'dinner', false) })
    await idle(app)
    expect(band(app)).toEqual(BOTH.slice(0, 2))
  })

  it('while the dinner category is hidden there is no dinner either', async () => {
    const app = await open({ more: ({ repos }) => repos.households.patchSettings({ meal_plan: { categories: { dinner: { hidden: true } } } }) })
    await idle(app)
    expect(band(app)).toEqual(BOTH.slice(0, 2))
  })

  it('nothing planned: no band, and no dinner is suggested', async () => {
    const app = await open({
      plan: ({ repos, hid }) => repos.recipes.create({ household_id: hid, title: 'Beef stew', description: null, ingredients: [], instructions: [], tags: [], source: 'manual' }),
    })
    await idle(app)
    expect(band(app)).toBeNull()
    expect(everything(app)).not.toContain('Beef stew')
  })
})

describe('what it costs', () => {
  const clocks = (app: App) => app.clock.pending().filter((t) => t.createdBy.includes('lib/today/clock')).length
  const readsFrom = (app: App) => {
    const reads: string[] = []
    for (const client of app.natives.queryClients) {
      client.getQueryCache().subscribe((e) => {
        if (e.type === 'updated' && e.action.type === 'fetch') reads.push(String(e.query.queryKey[0]))
      })
    }
    return reads
  }

  it('one timer while it shows, none before and after, none in the background, and no read while nothing changes', async () => {
    const app = await open()
    await app.press('Meals tab')
    expect(clocks(app)).toBe(0)
    await idle(app)
    expect(clocks(app)).toBe(1)
    const reads = readsFrom(app)
    await app.advance(4 * MINUTE)
    expect(reads).toEqual([])
    await wake(app)
    expect(clocks(app)).toBe(0)
  })

  it.each([
    ['Today tab', 'titles'],
    ['Today tab', 'off'],
    ['Meals tab', 'titles'],
  ] as const)("on the %s, with the band on %s: the device's calendars are read every 5 minutes and no more, day after day", async (tab, today) => {
    const app = await open({ saver: { today }, more: ({ driver }) => patchDeviceSettings(driver, { selected: ['ek-work'] }) }, { natives: withDeviceCalendar })
    await app.press(tab)
    await app.advance(12 * MINUTE)
    const reads = calendarReads(app)
    for (const day of [1, 2]) {
      reads.count = 0
      await app.advance(24 * HOUR)
      // One each 5 minutes is 288. At midnight the new day is read, and once more yesterday's.
      expect(reads.count, `day ${day}`).toBeGreaterThan(270)
      expect(reads.count, `day ${day}`).toBeLessThanOrEqual(292)
    }
  })

  it('off: no timer and no read, as before', async () => {
    const app = await open({ saver: { today: 'off' } })
    await app.press('Meals tab')
    const reads = readsFrom(app)
    await idle(app)
    expect(clocks(app)).toBe(0)
    // The countdown below the clock, which was there before.
    expect(reads).toEqual(['countdowns-always'])
  })
})
