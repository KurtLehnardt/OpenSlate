/**
 * The countdown tile and the weather chip of the Today screen (docs/specs/today-screen.md 3.3 to 3.5, 4, 6, 10, 12),
 * and the calendar's chip, which stays as it was. The clock starts on Tuesday, 1 December 2026, at 15:12 in
 * America/New_York.
 */
import { act } from 'react'
import { Dimensions } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { layout } from '../../components/testing/rn-dom-mock'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { saveTextDisplay } from '../../lib/text-size-store'
import { saveTodaySettings, saveTodayTile } from '../../lib/today/store'
import { saveWeatherCache, type WeatherCache } from '../../lib/weather/cache'
import type { ForecastDay } from '../../lib/weather/parse'
import { saveWeatherSettings, type WeatherSettings } from '../../lib/weather/settings'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import type { SeedContext, SeedFn } from '../harness/seed'
import { DEVICES, type World } from '../harness/world'

const drawn = vi.hoisted(() => ({ texts: [] as string[], icons: [] as { code: number; size: number }[], bar: new Map<string, unknown>() }))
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
vi.mock('../../components/weather/WeatherIcon', async (original) => {
  const m = await original<typeof import('../../components/weather/WeatherIcon')>()
  return {
    ...m,
    WeatherIcon: (props: Parameters<typeof m.WeatherIcon>[0]) => {
      drawn.icons.push({ code: props.code, size: props.size })
      return m.WeatherIcon(props)
    },
  }
})
/** The style and limit that the calendar header's chip is written with. */
vi.mock('../../components/ui/Text', async (original) => {
  const m = await original<typeof import('../../components/ui/Text')>()
  return {
    ...m,
    Text: (props: Parameters<typeof m.Text>[0]) => {
      const words = [props.children].flat().join('')
      if (/°|^Weather$/.test(words)) drawn.bar.set(words, { style: props.style, max: props.maxFontSizeMultiplier })
      return m.Text(props)
    },
  }
})
beforeEach(() => {
  drawn.texts = []
  drawn.icons = []
  drawn.bar.clear()
})

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const AFTERNOON = '2026-12-01T15:12:00'
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`

interface Entry {
  title: string
  start: string
  end?: string
  all_day?: boolean
  rule?: string
}
const allDay = (title: string, from: string, to = from): Entry => ({ title, start: `${from}T00:00:00`, end: `${to}T23:59:59`, all_day: true })
const timed = (title: string, date: string, from: string, to: string): Entry => ({ title, start: `${date}T${from}:00`, end: `${date}T${to}:00` })

type Home = SeedContext & { hid: string }
interface Family {
  countdowns?: Entry[]
  people?: number
  weather?: Partial<WeatherSettings> | null
  cache?: Partial<WeatherCache> | null
  timezone?: string
  more?: (home: Home) => Promise<unknown>
  show?: boolean
}

const PLACE = { name: 'Springfield', lat: 40, lon: -75 }
const forecast = (date: string, code = 0, high = 54, low = 38): ForecastDay => ({ date, code, high, low })
const WEEK = [forecast(day(1)), forecast(day(2), 61, 48, 39), forecast(day(3), 3, 45, 30)]
const cacheOf = (more: Partial<WeatherCache> = {}): WeatherCache => ({
  fetchedAt: new Date(2026, 11, 1, 15, 0).getTime(),
  lat: PLACE.lat,
  lon: PLACE.lon,
  unit: 'f',
  days: WEEK,
  zone: { name: 'America/New_York', offsetSeconds: -18_000 },
  ...more,
})
const WEATHER_ON: Partial<Family> = { weather: {}, cache: {} }

const family =
  ({ countdowns = [], people = 2, weather = null, cache = null, timezone = 'America/New_York', more, show = true }: Family): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone,
      members: ['Ann', 'Mia', 'Leo', 'Robin', 'Bo', 'Sam'].slice(0, people).map((name, i) => ({ name, role: i ? ('child' as const) : ('admin' as const), color: MEMBER_COLORS[i]! })),
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    for (const e of countdowns) {
      await repos.events.create({ household_id: hid, title: e.title, start_time: e.start, end_time: e.end, all_day: e.all_day ?? false, recurrence_rule: e.rule, countdown: true, memberIds: [] })
    }
    if (weather) await saveWeatherSettings(driver, { enabled: true, unit: 'f', place: PLACE, ...weather })
    if (cache) await saveWeatherCache(driver, cacheOf(cache))
    await more?.({ repos, driver, hid })
    // The app opens on the calendar, so that the test decides when Today is drawn for the first time.
    if (show) await saveTodaySettings(driver, { show: true, start: false })
  }

/** No network: what is asked for fails as it does without a connection. */
const offline = (w: World) => void w.fetchRoutes.push(() => Promise.reject(new TypeError('Network request failed')))

async function start(setup: Family, options: RenderAppOptions = {}): Promise<App> {
  return renderApp({ seed: family(setup), now: AFTERNOON, natives: offline, ...options })
}
/** The app on the Today tab. */
async function today(setup: Family, options: RenderAppOptions = {}): Promise<App> {
  const app = await start(setup, options)
  await app.press('Today tab')
  expect(app.route().pathname).toBe('/today')
  return app
}

const todayScreen = (app: App) => app.screen.getByTestId('today-tiles')
const onToday = (app: App, label: RegExp) => app.screen.getAllByLabel(/./).filter((el) => label.test(el.getAttribute('aria-label')!))
/** The countdown tile's rows, top to bottom. */
const counted = (app: App): string[] => onToday(app, /^Countdown: /).filter((el) => todayScreen(app).contains(el)).map((el) => el.getAttribute('aria-label')!.replace('Countdown: ', ''))
const hasTile = (app: App) => app.screen.queryByTestId('today-tiles')?.textContent?.includes('Countdowns') ?? false
function readsFrom(app: App): unknown[][] {
  const reads: unknown[][] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.push([...e.query.queryKey])
    })
  }
  return reads
}
const countdownReads = (reads: unknown[][]) => reads.filter((key) => key[2] === 'countdowns')
/** A write from outside the UI, as household sync would make it. */
async function arrives(app: App, write: (home: Pick<Home, 'repos' | 'hid'>) => Promise<unknown>) {
  const repos = await app.repos()
  const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await write({ repos, hid })))
  await app.waitForIdle()
}
const forecastSheetUp = (app: App) => app.screen.dialogs().length > 0

describe('countdowns', () => {
  it('counts what is to come, nearest first, after the other tiles; a tap opens the event and Back returns', async () => {
    const app = await today({
      countdowns: [allDay('Christmas', day(25)), allDay("Grandma's birthday", day(2)), timed('School concert', day(1), '18:00', '19:00'), allDay('Last week', '2026-11-24')],
    })
    expect(counted(app)).toEqual(['School concert, today', "Grandma's birthday, tomorrow"])
    expect(app.screen.getByText('Countdowns').getAttribute('role')).toBe('header')
    expect(todayScreen(app).textContent!.indexOf('Countdowns')).toBeGreaterThan(todayScreen(app).textContent!.indexOf('Groceries'))
    expect(app.screen.getByLabel("Countdown: Grandma's birthday, tomorrow").getAttribute('data-hint')).toBe('Opens the event')

    await app.press("Countdown: Grandma's birthday, tomorrow")
    expect(app.route().pathname).toMatch(/^\/event\//)
    expect(app.screen.getByText("Grandma's birthday")).toBeTruthy()
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
  })

  it('no tile without a countdown; one appears when a countdown arrives and goes when its event is deleted', async () => {
    const app = await today({ more: ({ repos, hid }) => repos.events.create({ household_id: hid, title: 'Vet', start_time: `${day(2)}T09:00:00`, memberIds: [] }) })
    expect(hasTile(app)).toBe(false)
    let id = ''
    await arrives(app, async ({ repos, hid }) => (id = (await repos.events.create({ household_id: hid, title: 'Trip', start_time: `${day(4)}T00:00:00`, all_day: true, countdown: true, memberIds: [] })).id))
    expect(counted(app)).toEqual(['Trip, in 3 days'])
    await arrives(app, ({ repos }) => repos.events.remove(id))
    expect(hasTile(app)).toBe(false)
  })

  it('a timed one that is over is never shown, and goes at its end without a read; the next day starts at midnight', async () => {
    const app = await today({
      countdowns: [
        timed('Dentist this morning', day(1), '09:00', '10:00'),
        timed('Playdate', day(1), '15:00', '16:00'),
        allDay('Science fair', day(2)),
      ],
    })
    expect(counted(app)).toEqual(['Playdate, today', 'Science fair, tomorrow'])
    const reads = readsFrom(app)
    await app.advance(48 * MINUTE - SECOND)
    expect(counted(app)).toEqual(['Playdate, today', 'Science fair, tomorrow'])
    await app.advance(SECOND)
    expect(counted(app)).toEqual(['Science fair, tomorrow'])
    expect(countdownReads(reads)).toEqual([])
    await app.advance(8 * HOUR)
    expect(counted(app)).toEqual(['Science fair, today'])
    await app.advance(24 * HOUR)
    expect(hasTile(app)).toBe(false)
  })

  it('an all-day event of several days is on across midnight, and gone after its last day', async () => {
    const app = await today({ countdowns: [allDay('Winter camp', '2026-11-30', day(2))] })
    expect(counted(app)).toEqual(['Winter camp, on now'])
    await app.advance(9 * HOUR)
    expect(counted(app)).toEqual(['Winter camp, on now'])
    await app.advance(24 * HOUR)
    expect(hasTile(app)).toBe(false)
  })

  it('a yearly birthday counts to the next one, and a daily time that has passed today counts to tomorrow', async () => {
    const app = await today({
      countdowns: [
        { ...allDay('Birthday', '2020-12-04'), rule: 'RRULE:FREQ=YEARLY' },
        { ...timed('Morning walk', day(1), '08:00', '09:00'), rule: 'RRULE:FREQ=DAILY' },
      ],
    })
    expect(counted(app)).toEqual(['Morning walk, tomorrow', 'Birthday, in 3 days'])
    // On the calendar the band still says what it said before: today's walk.
    await app.press('Calendar tab')
    expect(app.screen.getByLabel('Countdown: Birthday, in 3 days')).toBeTruthy()
    expect(app.screen.getByLabel('Countdown: Morning walk, today')).toBeTruthy()
  })

  const MANY = [allDay('One', day(3)), allDay('Two', day(4)), allDay('Three', day(5)), allDay('Four', day(6))]

  it.each([
    ['two lines', {}, {}, ['One, in 2 days', 'Two, in 3 days']],
    ['two lines with three people', { people: 3 }, {}, ['One, in 2 days', 'Two, in 3 days']],
    ['one line from four people up', { people: 4 }, {}, ['One, in 2 days']],
    ['one line below the agenda', {}, { device: { ...DEVICES.ipad, width: 810, height: 1080 } }, ['One, in 2 days']],
  ] as const)('%s', async (_what, setup, options, expected) => {
    const app = await today({ countdowns: MANY, ...setup }, options)
    expect(counted(app)).toEqual(expected)
  })

  it('a long title takes up to two lines, and VoiceOver says all of it', async () => {
    const title = 'Kindergarten graduation with Grandma and Grandpa in the old gymnasium by the river'
    const app = await today({ countdowns: [allDay(title, day(3))] })
    expect(counted(app)).toEqual([`${title}, in 2 days`])
    // The calendar's band, behind Today, names it too.
    const lines = Array.from(todayScreen(app).querySelectorAll('[data-lines]')).filter((el) => el.textContent === title)
    expect(lines.map((el) => el.getAttribute('data-lines'))).toEqual(['2'])
  })

  it('follows the household when it moves to another zone', async () => {
    const app = await today({ countdowns: [allDay('Trip', day(2))] })
    expect(counted(app)).toEqual(['Trip, tomorrow'])
    // 15:12 in New York is 09:12 on the 2nd in Auckland.
    await arrives(app, ({ repos }) => repos.households.update({ timezone: 'Pacific/Auckland' }))
    expect(counted(app)).toEqual(['Trip, today'])
  })

  /** How many parts of the app follow the countdowns; the calendar's band, behind Today, is one. */
  const followers = (app: App) =>
    app.natives.queryClients.flatMap((c) => c.getQueryCache().findAll()).filter((q) => q.queryKey[2] === 'countdowns').flatMap((q) => q.observers).filter((o) => o.options.enabled !== false).length

  it('switched off in Settings there is no tile and nothing follows the countdowns; "Always show countdowns" has no say', async () => {
    const app = await today({ countdowns: MANY, more: ({ driver }) => saveTodayTile(driver, 'countdowns', false) })
    expect(hasTile(app)).toBe(false)
    expect(followers(app)).toBe(1)

    await app.navigate('/settings/today')
    expect(app.screen.getByLabel('Countdowns').getAttribute('aria-checked')).toBe('false')
    await app.press('Countdowns')
    await app.press('Back')
    expect(counted(app)).toEqual(['One, in 2 days', 'Two, in 3 days'])
    expect(followers(app)).toBeGreaterThan(1)
    expect(app.db.get(`SELECT value FROM kv WHERE key = 'countdowns.always'`)).toBeUndefined()
  })

  it('sets no timer of its own: with the tile the app has the same timers as without', async () => {
    const app = await today({ countdowns: [timed('Playdate', day(1), '17:00', '18:00')] })
    /** The timers that the app's own code set, without the query cache's. */
    const timers = () => app.clock.pending().map((t) => t.createdBy).filter((by) => /apps\/mobile\/(components|hooks|lib|contexts)\//.test(by) && !by.includes('prefetch')).sort()
    await app.advance(30 * MINUTE)
    const withTile = timers()
    expect(withTile.length).toBeGreaterThan(0)
    await app.navigate('/settings/today')
    await app.press('Countdowns')
    await app.press('Back')
    await app.advance(30 * MINUTE)
    expect(hasTile(app)).toBe(false)
    expect(timers()).toEqual(withTile)
  })

  it("one that the agenda leaves out, as tonight's dinner, still goes at its end", async () => {
    const app = await today({
      more: async ({ repos, hid }) => {
        await repos.households.patchSettings({ meal_plan: { add_to_calendar: true } })
        const meal = await repos.meals.upsertSlot({ household_id: hid, date: day(1), meal_type: 'dinner', title: 'Feast', dishes: [{ title: 'Feast' }] })
        const event = (await repos.events.upsertForMeal(meal.id))!
        // Only the countdown is added: at the meal's own time (6:00 to 6:45 PM) the event is left out of the agenda.
        await repos.events.update(event.id, { countdown: true })
      },
    })
    expect(counted(app)).toEqual(['Feast, today'])
    // The dinner tile and the countdown name it; the agenda does not.
    expect(app.screen.getAllByLabel(/Feast/)).toHaveLength(2)
    await app.advance(3 * HOUR + 33 * MINUTE)
    expect(hasTile(app)).toBe(false)
  })

  it('a device clock that is set back brings one back', async () => {
    const app = await today({ countdowns: [timed('Playdate', day(1), '15:00', '16:00')] })
    await app.advance(HOUR)
    expect(hasTile(app)).toBe(false)
    vi.setSystemTime(new Date(2026, 11, 1, 15, 30))
    await app.advance(MINUTE)
    expect(counted(app)).toEqual(['Playdate, today'])
  })

  /** Time passes without the wait for the reads to answer, for one that never does. */
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  /** As `arrives`, while the countdowns cannot be read: a failed read is tried again a second later. */
  async function arrivesUnread(app: App, title: string, date: string) {
    const repos = await app.repos()
    const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
    await act(async () => void (await repos.events.create({ household_id: hid, title, start_time: `${date}T00:00:00`, all_day: true, countdown: true, memberIds: [] })))
    await app.advance(2 * SECOND)
  }

  /** From now on the countdowns cannot be read, until `mend` is called. `hang` leaves the next reads unanswered. */
  async function breakReads(app: App) {
    app.allowConsoleError(/countdowns are locked/)
    const repos = await app.repos()
    const real = repos.events.listCountdowns.bind(repos.events)
    const locked = () => Promise.reject(new Error('countdowns are locked'))
    const read = vi.spyOn(repos.events, 'listCountdowns').mockImplementation(locked)
    return {
      read,
      mend: () => void read.mockImplementation(real),
      hang() {
        const waiting: (() => void)[] = []
        read.mockImplementation(() => new Promise((_resolve, reject) => waiting.push(() => reject(new Error('countdowns are locked')))))
        /** The reads that hang fail now, and so do the later ones. */
        return async () => {
          read.mockImplementation(locked)
          await act(async () => waiting.forEach((fail) => fail()))
          // A read is tried once more a second after it failed.
          await app.advance(2 * SECOND)
        }
      },
    }
  }

  it('a new day that cannot be read keeps the rows, counted from that day, through every new try', async () => {
    const app = await today({ countdowns: MANY })
    const { read, mend, hang } = await breakReads(app)
    const rows = ['One, tomorrow', 'Two, in 2 days']
    await app.advance(9 * HOUR)
    expect(counted(app)).toEqual(rows)
    expect(app.screen.has('Could not load countdowns')).toBe(false)
    // While the next try is under way, and after it has failed too.
    const fail = hang()
    const tries = read.mock.calls.length
    await pass(5 * MINUTE)
    expect(read.mock.calls.length).toBeGreaterThan(tries)
    expect(counted(app)).toEqual(rows)
    await fail()
    expect(counted(app)).toEqual(rows)
    // The calendar's band is as it was: nothing while the day cannot be read.
    await app.press('Calendar tab')
    expect(onToday(app, /^Countdown: /).filter((el) => !todayScreen(app).contains(el))).toEqual([])
    await app.press('Today tab')
    await arrivesUnread(app, 'Sooner', day(2))
    expect(counted(app)).toEqual(rows)
    mend()
    await app.advance(5 * MINUTE)
    expect(counted(app)).toEqual(['Sooner, today', 'One, tomorrow'])
  })

  it('a failed read with nothing left to show says so, steadily, and can be tried again', async () => {
    const app = await today({ countdowns: [timed('Playdate', day(1), '17:00', '18:00')] })
    const { read, mend, hang } = await breakReads(app)
    await app.advance(9 * HOUR)
    expect(app.screen.has('Could not load countdowns')).toBe(true)
    expect(counted(app)).toEqual([])
    const fail = hang()
    const tries = read.mock.calls.length
    await pass(5 * MINUTE)
    expect(read.mock.calls.length).toBeGreaterThan(tries)
    expect(app.screen.has('Could not load countdowns')).toBe(true)
    await fail()
    expect(app.screen.has('Could not load countdowns')).toBe(true)
    await arrivesUnread(app, 'Trip', day(3))
    mend()
    await app.press('Try loading countdowns again')
    expect(counted(app)).toEqual(['Trip, tomorrow'])
  })

  it('with large text the days that do not fit beside the title stand below it', async () => {
    const app = await today({
      countdowns: [allDay('Soon', day(2)), allDay('Far off', '2027-12-12')],
      more: ({ driver }) => saveTextDisplay(driver, { textSize: 'large', spacing: 'compact' }),
    })
    const direction = (label: string) => JSON.parse(onToday(app, new RegExp(label)).find((el) => todayScreen(app).contains(el))!.getAttribute('data-style')!).flexDirection
    expect(direction('^Countdown: Soon, ')).toBe('row')
    expect(direction('^Countdown: Far off, in 376 days')).toBeUndefined()
  })
})

describe('weather on Today', () => {
  const chip = /^Today, /

  it.each([
    ['weather never turned on', {}],
    ['turned off, with a forecast still saved', { weather: { enabled: false }, cache: {} }],
    ['on without a place', { weather: { place: null }, cache: {} }],
    ['on before a forecast was saved', { weather: {} }],
    ['on, with a forecast of another place', { weather: {}, cache: { lat: 10 } }],
  ] as [string, Family][])('%s: no chip, and nothing is asked of the network', async (_what, setup) => {
    const app = await today(setup)
    expect(onToday(app, chip)).toEqual([])
    expect(app.screen.queryByLabel('Weather unavailable')).toBeNull()
    if (!setup.weather || setup.weather.enabled === false || setup.weather.place === null) expect(app.natives.fetchCalls).toEqual([])
  })

  it('shows the high and low in the larger size, opens the forecast, and asks nothing of the network', async () => {
    const app = await today(WEATHER_ON)
    const label = 'Today, sunny, high 54, low 38'
    expect(app.screen.getByLabel(label).getAttribute('data-hint')).toBe('Opens the 7 day forecast')
    expect(drawn.texts).toContain('54°/38°')
    expect(drawn.icons.at(-1)).toEqual({ code: 0, size: 32 })
    await app.press(label)
    expect(forecastSheetUp(app)).toBe(true)
    expect(app.screen.has('Springfield')).toBe(true)
    await app.press('Close forecast')
    expect(forecastSheetUp(app)).toBe(false)
    expect(app.route().pathname).toBe('/today')
    expect(app.natives.fetchCalls).toEqual([])
  })

  it('shows the unit that was chosen, converted here', async () => {
    const app = await today({ weather: { unit: 'c' }, cache: {} })
    expect(app.screen.getByLabel('Today, sunny, high 12, low 3')).toBeTruthy()
  })

  it('a code it does not know is still shown, as unknown', async () => {
    const app = await today({ weather: {}, cache: { days: [forecast(day(1), 42)] } })
    expect(app.screen.getByLabel('Today, unknown, high 54, low 38')).toBeTruthy()
  })

  it('an update that fails mutes the chip; without a forecast for the day there is none, while the calendar says so', async () => {
    const app = await today({ weather: {}, cache: { fetchedAt: new Date(2026, 10, 29).getTime(), days: WEEK.slice(0, 1) } })
    expect(app.screen.getByLabel('Today, sunny, high 54, low 38, not up to date')).toBeTruthy()
    await app.advance(9 * HOUR)
    expect(onToday(app, chip)).toEqual([])
    expect(app.screen.queryByLabel('Weather unavailable')).toBeNull()
    await app.press('Calendar tab')
    expect(app.screen.getByLabel('Weather unavailable')).toBeTruthy()
  })

  it('an old forecast that does not reach today is not shown', async () => {
    const app = await today({ weather: {}, cache: { fetchedAt: new Date(2026, 10, 20).getTime(), days: [forecast('2026-11-20'), forecast('2026-11-21')] } })
    expect(onToday(app, /54/)).toEqual([])
    expect(app.screen.queryByLabel('Weather unavailable')).toBeNull()
  })

  it("moves to the next day at the place's midnight, which is not the household's", async () => {
    const app = await today({ weather: {}, cache: { zone: { name: 'Europe/London', offsetSeconds: 0 } } })
    // 15:12 in New York is 20:12 in London.
    expect(app.screen.getByLabel(/^Today, sunny/)).toBeTruthy()
    await app.advance(4 * HOUR)
    expect(app.screen.getByLabel('Today, light rain, high 48, low 39, not up to date')).toBeTruthy()
  })

  it('a minute redraws the clock and no chip or countdown, and there is no interval or read of their own', async () => {
    const app = await start({ ...WEATHER_ON, countdowns: [allDay('Trip', day(9))] })
    const intervals = vi.spyOn(globalThis, 'setInterval')
    await app.press('Today tab')
    expect(intervals.mock.calls.filter(([, ms]) => ms === MINUTE)).toEqual([])
    const reads = readsFrom(app)
    drawn.texts = []
    drawn.icons = []
    await app.advance(3 * MINUTE)
    expect(drawn.texts.filter((t) => !/^\d+:\d\d [AP]M$|^Next, in |^Trip$|^in \d+ days$/.test(t))).toEqual([])
    expect(drawn.texts.filter((t) => t === 'Trip' || t.includes('°'))).toEqual([])
    expect(drawn.icons.filter((i) => i.size !== 20)).toEqual([])
    expect(countdownReads(reads)).toEqual([])
    intervals.mockRestore()
  })

  it('a header that the forecast makes higher leaves the agenda less room', async () => {
    const app = await today({
      ...WEATHER_ON,
      more: async ({ repos, hid }) => {
        for (let i = 10; i < 22; i++) await repos.events.create({ household_id: hid, title: `Event ${i}`, start_time: `${day(1)}T16:${i}:00`, end_time: `${day(1)}T20:00:00`, memberIds: [] })
      },
    })
    const later = () => Number(/(\d+) more later/.exec(app.screen.getByLabel(/more later/).getAttribute('aria-label')!)![1])
    const before = later()
    const header = app.screen.getByText('Tuesday, December 1').closest('[role=header]')!.parentElement!.parentElement!.parentElement!
    await act(async () => layout(header, 700, 240))
    expect(later()).toBeGreaterThan(before)
  })

  const weatherSettings = async (app: App, more: Partial<WeatherSettings>) => {
    // The app's own database and change bus: each launch has a module graph of its own.
    const driver = await (await import('../../lib/db/client')).getDb()
    const settings = await import('../../lib/weather/settings')
    await act(async () => void (await settings.saveWeatherSettings(driver, { enabled: true, unit: 'f', place: PLACE, ...more })))
    await app.waitForIdle()
  }

  it('a chip that goes away takes its sheet with it: it is not open again when the chip comes back', async () => {
    const app = await today(WEATHER_ON)
    await app.press('Today, sunny, high 54, low 38')
    expect(forecastSheetUp(app)).toBe(true)
    await weatherSettings(app, { enabled: false })
    expect(onToday(app, chip)).toEqual([])
    await weatherSettings(app, { enabled: true })
    expect(app.screen.getByLabel('Today, sunny, high 54, low 38')).toBeTruthy()
    expect(forecastSheetUp(app)).toBe(false)
  })

  it('the icon grows with Dynamic Type alone, as the words do', async () => {
    // A device of its own: its window is changed here.
    const app = await start(WEATHER_ON, { device: { ...DEVICES.ipad } })
    Dimensions.get('window').fontScale = 1.353
    await app.press('Today tab')
    expect(drawn.icons.at(-1)).toEqual({ code: 0, size: 43 })
  })

  /** The date as it is drawn; VoiceOver's label of it has the long form and the time. */
  const header = (app: App) => app.screen.getByLabel(/^Tuesday, December 1, /)
  /** Where the chip stands: beside the date, or on a line below it. */
  const chipStands = (app: App) => (JSON.parse(header(app).parentElement!.getAttribute('data-style')!).flexDirection === 'row' ? 'beside' : 'below')
  const at = async (width: number, more?: Family['more']) => {
    const app = await start({ ...WEATHER_ON, more }, { device: { ...DEVICES.ipad, width, height: 1080 } })
    await app.press('Today tab')
    return app
  }
  const extraLarge: Family['more'] = ({ driver }) => saveTextDisplay(driver, { textSize: 'xlarge', spacing: 'compact' })

  it.each([
    ['beside the date on the wall', 1080, undefined, 'beside'],
    ['below it in the narrow form, which has no clock', 551, undefined, 'below'],
    ['below it on the wall where the date would not fit between it and the clock', 640, extraLarge, 'below'],
  ] as const)('the chip stands %s', async (_what, width, more, where) => {
    expect(chipStands(await at(width, more))).toBe(where)
  })

  it('the date is written shorter where the chip beside it leaves less room', async () => {
    const written = async (setup: Partial<Family>) => {
      const app = await start(setup, { device: { ...DEVICES.ipad, width: 768, height: 1024 } })
      await app.press('Today tab')
      const words = header(app).textContent
      await app.unmount()
      return words
    }
    expect(await written({})).toBe('Tuesday, December 1')
    expect(await written(WEATHER_ON)).toBe('Tue, Dec 1')
  })

  it('tiles beside the agenda get the room below the header as it is measured', async () => {
    const app = await today(WEATHER_ON)
    const tiles = app.screen.getByTestId('today-tiles').parentElement!
    const agenda = () => JSON.parse(tiles.parentElement!.previousElementSibling!.getAttribute('data-style')!)
    const head = app.screen.getByText('Tuesday, December 1').closest('[role=header]')!.parentElement!.parentElement!.parentElement!
    await act(async () => layout(tiles, 332, 600))
    expect(agenda().maxHeight).toBeUndefined()
    await act(async () => layout(head, 936, 240))
    expect(agenda().maxHeight).toBeLessThan(600)
  })

  it('in the narrow form the chip is smaller', async () => {
    const app = await start(WEATHER_ON, { device: { ...DEVICES.ipad, width: 551, height: 810 } })
    await app.press('Today tab')
    expect(drawn.icons.at(-1)).toEqual({ code: 0, size: 22 })
  })
})

describe("the calendar's chip", () => {
  it("moves to the next day at the place's midnight, which is not the household's", async () => {
    const app = await start({ weather: {}, cache: { zone: { name: 'Europe/London', offsetSeconds: 0 } }, show: false })
    expect(app.screen.getByLabel('Today, sunny, high 54, low 38')).toBeTruthy()
    await app.advance(4 * HOUR)
    expect(app.screen.getByLabel('Today, light rain, high 48, low 39, not up to date')).toBeTruthy()
  })

  it.each([
    ['with a forecast it looks at the time each minute', WEATHER_ON, 1],
    ['without weather it sets no timer', {}, 0],
  ] as [string, Partial<Family>, number][])('%s', async (_what, setup, expected) => {
    const app = await start({ ...setup, show: false })
    await app.advance(MINUTE)
    expect(app.clock.pending().filter((t) => t.createdBy.includes('/WeatherChip.tsx'))).toHaveLength(expected)
  })

  it('looks as before', async () => {
    const app = await start({ ...WEATHER_ON, show: false })
    expect(app.screen.getByLabel('Today, sunny, high 54, low 38')).toBeTruthy()
    expect(drawn.icons.at(-1)).toEqual({ code: 0, size: 20 })
    expect(drawn.bar.get('54°/38°')).toEqual({ style: expect.objectContaining({ fontSize: 14, fontWeight: '600' }), max: 1.4 })
  })
})
