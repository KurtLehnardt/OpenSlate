/**
 * The Today tab with its agenda (docs/specs/today-screen.md 13, journeys 2 and 5 to 7 for the agenda), its switch, and
 * what it costs while it is on the wall. The clock starts on Tuesday, 1 December 2026, in America/New_York.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { layout } from '../../components/testing/rn-dom-mock'
import { providerEventsKey } from '../../lib/external-calendar/refresh'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { patchScreensaverSettings } from '../../lib/screensaver/persist'
import { saveTodaySettings } from '../../lib/today/store'
import { DEVICE_EVENT, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import type { SeedFn } from '../harness/seed'
import { DEVICES } from '../harness/world'

// Counters around the real things: every text drawn, every time the agenda is put together, every row of avatars.
const drawn = vi.hoisted(() => ({ texts: [] as string[], agendas: 0, avatars: 0 }))
vi.mock('../../components/today/TodayText', async (original) => {
  const m = await original<typeof import('../../components/today/TodayText')>()
  type Props = Parameters<typeof m.TodayText>[0]
  return {
    ...m,
    TodayText: (props: Props) => {
      drawn.texts.push([props.children].flat().join(''))
      return m.TodayText(props)
    },
  }
})
vi.mock('../../lib/today/agenda', async (original) => {
  const m = await original<typeof import('../../lib/today/agenda')>()
  return {
    ...m,
    buildAgenda: (...args: Parameters<typeof m.buildAgenda>) => {
      drawn.agendas += 1
      return m.buildAgenda(...args)
    },
  }
})
vi.mock('../../components/household/MemberAvatarStack', async (original) => {
  const m = await original<typeof import('../../components/household/MemberAvatarStack')>()
  return {
    ...m,
    MemberAvatarStack: (props: Parameters<typeof m.MemberAvatarStack>[0]) => {
      drawn.avatars += 1
      return m.MemberAvatarStack(props)
    },
  }
})
// The heights the last plan of the agenda was given.
const planned = vi.hoisted(() => ({ heights: [] as string[] }))
vi.mock('../../lib/today/units', async (original) => {
  const m = await original<typeof import('../../lib/today/units')>()
  return {
    ...m,
    agendaView: (input: Parameters<typeof m.agendaView>[0]) => {
      planned.heights = [...input.measured.keys()]
      return m.agendaView(input)
    },
  }
})
// Holds back the calendars of the device while a gate is set, or makes them fail.
const slow = vi.hoisted(() => ({ gate: null as Promise<void> | null, fail: false }))
vi.mock('../../lib/external-calendar/device/calendars', async (original) => {
  const m = await original<typeof import('../../lib/external-calendar/device/calendars')>()
  return { ...m, loadDeviceCalendars: async (...args: Parameters<typeof m.loadDeviceCalendars>) => {
    await slow.gate
    if (slow.fail) throw new Error('EventKit')
    return m.loadDeviceCalendars(...args)
  } }
})
// The order of the tab routes, hidden ones too: Back from another tab leads to the first.
const rail = vi.hoisted(() => ({ routes: [] as string[] }))
vi.mock('../../components/layout/RailTabBar', async (original) => {
  const m = await original<typeof import('../../components/layout/RailTabBar')>()
  return {
    ...m,
    RailTabBar: (props: Parameters<typeof m.RailTabBar>[0]) => {
      rail.routes = props.state.routeNames
      return m.RailTabBar(props)
    },
  }
})
const forget = () => void Object.assign(drawn, { texts: [], agendas: 0, avatars: 0 })
beforeEach(() => {
  forget()
  Object.assign(slow, { gate: null, fail: false })
})

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Planned {
  title: string
  start: string
  end: string
  all_day?: boolean
  location?: string
  for?: number[]
}
const on = (day: number, from: string, to: string) => ({ start: `2026-12-${String(day).padStart(2, '0')}T${from}:00`, end: `2026-12-${String(day).padStart(2, '0')}T${to}:00` })

/** Tuesday afternoon of a family of four, at 15:12. */
const AFTERNOON = '2026-12-01T15:12:00'
const PLANNED: Planned[] = [
  { title: 'Grandma is visiting', start: '2026-11-30T00:00:00', end: '2026-12-03T23:59:00', all_day: true },
  { title: 'Dentist', ...on(1, '09:00', '10:00') },
  { title: 'Piano lesson', ...on(1, '15:00', '15:30'), for: [3] },
  { title: 'Soccer practice', ...on(1, '16:00', '17:30'), location: 'North field', for: [2, 1] },
  { title: 'Swim class', ...on(1, '18:00', '18:45'), for: [3] },
  { title: 'Book club', ...on(1, '20:00', '21:00'), for: [0] },
  { title: 'Vet', ...on(2, '09:30', '10:00'), for: [0] },
  { title: 'Science fair', ...on(4, '13:00', '15:00'), for: [2] },
]

const family =
  (events: Planned[], show = true, timezone = 'America/New_York'): SeedFn =>
  async ({ repos, driver }) => {
    const names = ['Ann', 'Robin', 'Leo', 'Mia']
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone,
      members: names.map((name, i) => ({ name, role: i < 2 ? ('admin' as const) : ('child' as const), color: MEMBER_COLORS[i] })),
    })
    const [h] = await driver.all<{ id: string }>('SELECT id FROM households')
    const ids = await driver.all<{ id: string; name: string }>('SELECT id, name FROM members')
    for (const e of events) {
      await repos.events.create({
        household_id: h.id,
        title: e.title,
        start_time: e.start,
        end_time: e.end,
        all_day: e.all_day ?? false,
        location: e.location,
        memberIds: (e.for ?? []).map((i) => ids.find((m) => m.name === names[i])!.id),
      })
    }
    // The app opens on the calendar, so that the test decides when Today is drawn for the first time.
    if (show) await saveTodaySettings(driver, { show: true, start: false })
  }

/** The app on the Today tab. */
async function today(events: Planned[] = PLANNED, options: RenderAppOptions = {}): Promise<App> {
  const app = await renderApp({ seed: family(events), now: AFTERNOON, ...options })
  await app.press('Today tab')
  expect(app.route().pathname).toBe('/today')
  return app
}

/** A row that is drawn only to be measured: not to be seen, touched or read. */
const measuredOnly = (el: Element) => el.closest('[data-important="no-hide-descendants"]') !== null
const tabs = () => Array.from(document.querySelectorAll('[role=tablist] [aria-label]')).map((e) => e.getAttribute('aria-label'))
const FIVE = ['Calendar tab', 'Tasks tab', 'Lists tab', 'Meals tab', 'More options tab']
/** What stands on the screen from top to bottom, as VoiceOver reads it, without the tabs. */
function spoken(app: App): string[] {
  return app.screen
    .getAllByLabel(/./)
    // The tiles beside the agenda are in today-tiles.test.tsx.
    .filter((el) => !el.closest('[role=tablist], [data-testid=today-tiles]') && !measuredOnly(el) && !el.parentElement?.closest('[role=button]'))
    .map((el) => el.getAttribute('aria-label')!)
}
/** Every read that starts from now on. */
function readsFrom(app: App): string[] {
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.push(JSON.stringify(e.query.queryKey))
    })
  }
  return reads
}
/** From now on `each` runs ahead of every read of one kind of external calendar. */
async function readsOf(kind: 'ics' | 'meal_series', each: () => Promise<void>) {
  const { EXTERNAL_PROVIDERS } = await import('../../lib/external-calendar/providers')
  const provider = EXTERNAL_PROVIDERS.find((p) => p.kind === kind)!
  const list = provider.list.bind(provider)
  const before = { each }
  provider.list = async (range) => (await before.each(), list(range))
  return before
}
const mealsFail = () => Promise.reject(new Error('meals'))
const clockTimers = (app: App) => app.clock.pending().filter((t) => t.createdBy.includes('lib/today/clock'))

async function appState(app: App, state: 'active' | 'inactive' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

/** An event written by something else than this screen, as household sync would. */
async function arrives(app: App, title: string, start_time: string, end_time: string) {
  const repos = await app.repos()
  const { id } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await repos.events.create({ household_id: id, title, start_time, end_time, memberIds: [] })))
  await app.waitForIdle()
}

describe('the switch', () => {
  it('off: the five tabs, the start on the calendar, and a link to Today opens the calendar', async () => {
    const app = await renderApp({ seed: family(PLANNED, false), now: AFTERNOON })
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
    expect([rail.routes[0], rail.routes.at(-1)]).toEqual(['calendar/index', 'today/index'])
    await app.press('Tasks tab')
    await app.openLink('/today')
    expect(app.route().pathname).toBe('/calendar')
    expect(drawn.texts).toEqual([])
    await app.unmount()

    const narrow = await renderApp({ seed: family(PLANNED, false), now: AFTERNOON, device: { ...DEVICES.ipad, width: 810, height: 1080 } })
    expect(tabs()).toEqual(FIVE)
    await narrow.unmount()
  })

  it('on, in Settings: the first tab at once and after a restart, only on this device; off again it is gone', async () => {
    const app = await renderApp({ seed: family(PLANNED, false), now: AFTERNOON })
    const synced = app.db.all('SELECT * FROM change_log')
    await app.navigate('/settings/menu/display')
    await app.press('Today screen')
    expect(app.screen.getByLabel('Show Today').getAttribute('aria-checked')).toBe('false')
    await app.press('Show Today')
    expect(app.db.all(`SELECT value FROM kv WHERE key = 'today.device'`)).toEqual([{ value: '{"show":true}' }])
    expect(app.db.all('SELECT * FROM change_log')).toEqual(synced)

    await app.relaunch()
    expect([app.route().pathname, tabs()]).toEqual(['/today', ['Today tab', ...FIVE]])
    expect(rail.routes.slice(0, 2)).toEqual(['today/index', 'calendar/index'])
    expect(app.screen.has('Soccer practice')).toBe(true)

    await app.navigate('/settings/today')
    await app.press('Show Today')
    await app.press('Back')
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
  })

  it('an iPhone is not offered it, whatever is stored', async () => {
    const app = await renderApp({ seed: family(PLANNED), now: AFTERNOON, device: 'iphone' })
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
    await app.navigate('/settings/menu/display')
    expect(app.screen.queryByLabel('Today screen')).toBeNull()
    await app.openLink('/today')
    expect(app.route().pathname).toBe('/calendar')
  })
})

describe('the agenda', () => {
  it('says the day in order: date, all day, now, next, later, next days, footer', async () => {
    const app = await today()
    expect(spoken(app)).toEqual([
      'Tuesday, December 1, 3:12 PM',
      expect.stringMatching(/^Grandma is visiting, All day, day 2 of 4/),
      expect.stringMatching(/^Now, until 3:30 PM: Piano lesson, for Mia/),
      expect.stringMatching(/^Next, in 48 minutes: Soccer practice, 4:00 to 5:30 PM, North field, for (Leo and Robin|Robin and Leo)$/),
      expect.stringMatching(/^Swim class, 6:00 to 6:45 PM, .*Mia/),
      expect.stringMatching(/^Book club, 8:00 to 9:00 PM/),
      expect.stringMatching(/^Vet, 9:30 to 10:00 AM/),
      '1 earlier: see the whole day',
    ])
    expect(app.screen.getByText('Tomorrow').getAttribute('role')).toBe('header')
  })

  it('tapping the next event opens it, and closing it returns to Today (journey 2)', async () => {
    const app = await today()
    await app.press(/^Next, in 48 minutes: Soccer practice/)
    expect(app.route().pathname).toMatch(/^\/event\/.+/)
    expect(app.screen.has('Soccer practice')).toBe(true)
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
    expect(app.screen.has('Next, in 48 minutes')).toBe(true)
  })

  it('the footer opens the day in the calendar', async () => {
    const app = await today()
    await app.press(/see the whole day$/)
    expect(app.route().pathname).toBe('/calendar')
    expect(app.screen.getByText('Tuesday, December 1')).toBeTruthy()
    await app.press('Today tab')
    expect(app.route().pathname).toBe('/today')
  })

  it('the footer opens the day of Today, for everybody, whatever the calendar showed; a visit by its tab keeps the filter', async () => {
    const app = await today()
    const heading = () => app.screen.queryByText(/^[A-Z][a-z]+day, [A-Z][a-z]+ \d+$/)?.textContent
    const filtered = () => ['All members', /^Ann/, 'Leo'].map((chip) => app.screen.getByLabel(chip).getAttribute('aria-selected'))
    await app.press('Calendar tab')
    await app.press('Day view')
    await app.press('Next day')
    await app.press('Leo')
    expect([heading(), ...filtered()]).toEqual(['Wednesday, December 2', 'false', 'false', 'true'])
    expect(app.screen.queryByLabel(/^Vet, /)).toBeNull()

    await app.press('Today tab')
    await app.press('Calendar tab')
    expect([heading(), ...filtered()]).toEqual(['Wednesday, December 2', 'false', 'false', 'true'])

    await app.press('Today tab')
    await app.press(/see the whole day$/)
    expect([heading(), ...filtered()]).toEqual(['Tuesday, December 1', 'true', 'false', 'false'])
    expect(app.screen.getByLabel(/^Book club, /)).toBeTruthy()
  })

  it("an event of the device's own calendar stands among the others and opens its own screen", async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seedEverything(ctx)
        const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
        await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
        await saveTodaySettings(ctx.driver, { show: true })
      },
      natives: (w) => {
        withDeviceCalendar(w)
        w.fetchRoutes.push(({ url }) => (url === 'https://example.test/school.ics' ? new Response(null, { status: 304 }) : undefined))
      },
      now: '2026-12-04T09:00:00',
    })
    await app.press('Today tab')
    await app.press(new RegExp(`${DEVICE_EVENT.title}, 1:00 to 2:00 PM`))
    expect(app.route().pathname).toMatch(/^\/event\//)
    await app.press('Back')
    await app.advance(30_000)
  })

  it('an event ends: it leaves, the next one moves up and the footer counts it, without a query (journey 5)', async () => {
    const app = await today()
    await app.advance(10_000)
    const reads = readsFrom(app)
    await app.advance(18 * MINUTE)
    expect(app.screen.queryByLabel(/Piano lesson/)).toBeNull()
    expect(app.screen.getByLabel(/^Next, in 30 minutes: Soccer/)).toBeTruthy()
    expect(app.screen.getByLabel('2 earlier: see the whole day')).toBeTruthy()

    // Soccer starts: it is on now, and swimming is the next.
    await app.advance(30 * MINUTE)
    expect(app.screen.getByLabel(/^Now, until 5:30 PM: Soccer/)).toBeTruthy()
    expect(app.screen.getByLabel(/^Next, in 2 hours: Swim class/)).toBeTruthy()
    expect(reads.filter((key) => !key.includes('external-events'))).toEqual([])
  })

  it('nothing starts any more: the running event is the large card, then the day is over', async () => {
    const app = await today(PLANNED, { now: '2026-12-01T20:10:00' })
    expect(app.screen.getByLabel(/^Now, until 9:00 PM: Book club/)).toBeTruthy()
    await app.advance(50 * MINUTE)
    expect(app.screen.has('Nothing more today')).toBe(true)
    expect(app.screen.getByLabel('5 earlier: see the whole day')).toBeTruthy()
    expect(app.screen.getByText('Tomorrow')).toBeTruthy()
  })

  it('midnight: the date and the agenda are those of the new day (journey 6)', async () => {
    const app = await today(PLANNED, { now: '2026-12-01T23:58:30' })
    expect(spoken(app)[0]).toBe('Tuesday, December 1, 11:58 PM')
    await app.advance(90_000)
    expect(spoken(app)[0]).toBe('Wednesday, December 2, 12:00 AM')
    expect(app.screen.getByLabel(/^Grandma is visiting, All day, day 3 of 4/)).toBeTruthy()
    expect(app.screen.getByLabel(/^Next, in 9 hours 30 minutes: Vet/)).toBeTruthy()
    expect(app.screen.queryByText('Tomorrow')).toBeNull()
    expect(app.screen.getByText('Friday, December 4')).toBeTruthy()
    await app.advance(10_000)
  })

  it('an event another device added appears in its place (journey 7)', async () => {
    const app = await today()
    await arrives(app, 'Haircut', '2026-12-01T19:00:00', '2026-12-01T19:30:00')
    const rows = spoken(app)
    const at = (title: string) => rows.findIndex((r) => r.includes(title))
    expect(at('Haircut')).toBe(at('Swim class') + 1)
    expect(at('Book club')).toBe(at('Haircut') + 1)
    await arrives(app, 'Pick up the cake', '2026-12-01T15:45:00', '2026-12-01T15:50:00')
    expect(app.screen.getByLabel(/^Next, in 33 minutes: Pick up the cake/)).toBeTruthy()
  })

  it('a member who chose an emoji is shown with it, on the card and in the rows; the others with their initial', async () => {
    const app = await today(PLANNED, {
      seed: async (ctx) => {
        await family(PLANNED)(ctx)
        for (const [name, emoji] of [['Leo', '🦊'], ['Mia', '🐼']]) {
          const { id } = (await ctx.driver.get<{ id: string }>('SELECT id FROM members WHERE name = ?', [name]))!
          await ctx.repos.members.update(id, { avatar_url: `emoji:${emoji}` })
        }
      },
    })
    const people = (label: RegExp) => app.screen.getByLabel(label).querySelector('[aria-label^="Assigned to"]')!.textContent
    expect(people(/^Next, in 48 minutes: Soccer practice/)).toBe('🦊R')
    expect(people(/^Now, until 3:30 PM: Piano lesson/)).toBe('🐼')
    expect(people(/^Swim class/)).toBe('🐼')
    expect(people(/^Book club/)).toBe('A')
    // Read once, by name, in the label of the row.
    expect(spoken(app).join()).not.toMatch(/🦊|🐼/u)
  })

  it('no events at all: one calm card and the way to the calendar', async () => {
    const app = await today([])
    expect(spoken(app)).toEqual(['Tuesday, December 1, 3:12 PM', 'See the calendar'])
    expect(app.screen.has('Nothing planned today')).toBe(true)
  })

  it("the household's day and times, not the device's", async () => {
    // 15:12 in New York is 05:12 on Wednesday in Tokyo.
    const app = await renderApp({ seed: family([{ title: 'School run', ...on(2, '08:00', '08:30') }], true, 'Asia/Tokyo'), now: AFTERNOON, device: { ...DEVICES.ipad, width: 507, height: 1080 } })
    await app.press('Today tab')
    expect(spoken(app).slice(0, 2)).toEqual(['Wednesday, December 2, times at home, 5:12 AM', expect.stringMatching(/^Next, in 2 hours 48 minutes: School run, 8:00 to 8:30 AM/)])
    expect(app.screen.has('Times at home')).toBe(true)
  })

  it('more than fits: whole rows, and a footer that counts the rest', async () => {
    const many = Array.from({ length: 12 }, (_, i): Planned => ({ title: `Event ${i + 1}`, ...on(1, `${16 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}`, `${16 + Math.floor(i / 2)}:${i % 2 ? '45' : '15'}`) }))
    const app = await today(many)
    const rows = spoken(app).filter((l) => l.includes('Event ')).length
    expect(rows).toBeGreaterThan(4)
    expect(rows).toBeLessThan(12)
    expect(app.screen.getByLabel(`${12 - rows} more later: see the whole day`)).toBeTruthy()
    expect(app.screen.queryByText('Tomorrow')).toBeNull()

    // A row turns out to be three rows high: two others give way, and are counted.
    await act(async () => layout(app.screen.getByLabel(/^Event 2, /).parentElement!, 880, 180))
    await app.waitForIdle()
    expect(spoken(app).filter((l) => l.includes('Event '))).toHaveLength(rows - 2)
    expect(app.screen.getByLabel(`${12 - rows + 2} more later: see the whole day`)).toBeTruthy()
    // The ones that are only measured cannot be tapped either: below the last row there is nothing to see.
    const row = (n: number) => app.screen.getByLabel(new RegExp(`Event ${n}, `)).parentElement!
    const last = rows - 2
    expect([last, last + 1, last + 2].map((n) => [measuredOnly(row(n)), row(n).getAttribute('data-pointer-events')])).toEqual([
      [false, 'auto'],
      [true, 'none'],
      [true, 'none'],
    ])
  })

  it('the heights of events that are gone are forgotten', async () => {
    const app = await today(PLANNED, { now: '2026-12-01T17:00:00' })
    await act(async () => layout(app.screen.getByLabel(/^Book club, /).parentElement!, 880, 70))
    await app.waitForIdle()
    expect(planned.heights).toEqual([expect.stringMatching(/^later:.*T20:00:00$/)])
    await app.advance(17 * HOUR)
    await act(async () => layout(app.screen.getByLabel(/^Science fair, /).parentElement!, 880, 100))
    await app.waitForIdle()
    expect(planned.heights).toEqual([expect.stringMatching(/^first:.*2026-12-04T13:00:00$/)])
  })
})

describe('reading', () => {
  /** Time passes while a read is held back; app.advance would wait for the read. */
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  /** Holds every read of OpenSlate's own events that starts from now on, or makes it fail. */
  async function events(app: App) {
    const repos = await app.repos()
    const real = repos.events.listRange.bind(repos.events)
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    return {
      hold: () => void (repos.events.listRange = (...args) => gate.then(() => real(...args))),
      fail: () => void (repos.events.listRange = () => Promise.reject(new Error('disk'))),
      async release() {
        repos.events.listRange = real
        open()
        await app.waitForIdle()
      },
    }
  }
  /** Presses without waiting for the reads that the press starts. */
  const tap = (app: App, label: string) => act(async () => void (app.screen.getByLabel(label).click(), await vi.advanceTimersByTimeAsync(0)))

  it('the first read: the header at once, a quiet shape after 300 ms, and never "Nothing planned today"', async () => {
    const app = await renderApp({ seed: family(PLANNED), now: AFTERNOON })
    await app.advance(10_000)
    const own = await events(app)
    own.hold()
    await tap(app, 'Today tab')
    expect(spoken(app)).toEqual(['Tuesday, December 1, 3:12 PM'])
    await pass(290)
    expect(spoken(app)).toEqual(['Tuesday, December 1, 3:12 PM'])
    await pass(20)
    expect(spoken(app)).toEqual(['Tuesday, December 1, 3:12 PM', 'Loading the calendar'])
    await own.release()
    expect(app.screen.queryByLabel('Loading the calendar')).toBeNull()
    expect(app.screen.has('Soccer practice')).toBe(true)
    expect(drawn.texts.filter((t) => t.startsWith('Nothing') && t !== 'Nothing to buy')).toEqual([])
    await app.advance(30_000)
  })

  /** Friday, 4 December, with an event only in a calendar of the device. */
  const deviceOnly = (show = true): RenderAppOptions & { seed: SeedFn } => ({
    seed: async (ctx) => {
      await family([], show)(ctx)
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
    },
    natives: withDeviceCalendar,
    now: '2026-12-04T09:00:00',
  })

  it('a slow external calendar: the day is not called free before it has answered', async () => {
    const app = await renderApp(deviceOnly())
    await app.advance(10_000)
    let answer = () => {}
    const gate = new Promise<void>((resolve) => (answer = resolve))
    slow.gate = gate
    await tap(app, 'Today tab')
    await pass(1000)
    expect(spoken(app)).toEqual(['Friday, December 4, 9:00 AM', 'Loading the calendar'])
    answer()
    slow.gate = null
    await app.waitForIdle()
    expect(app.screen.getByLabel(new RegExp(`^Next, in 4 hours: ${DEVICE_EVENT.title}`))).toBeTruthy()
    expect(drawn.texts.filter((t) => t.startsWith('Nothing') && t !== 'Nothing to buy')).toEqual([])
    await app.advance(30_000)
  })

  it('another screen read these days a moment ago: Today joins it and does not read the external calendars again', async () => {
    const app = await renderApp(deviceOnly())
    await app.advance(10_000)
    const range = { start: new Date('2026-12-04T00:00:00-05:00'), end: new Date('2026-12-12T00:00:00-05:00') }
    for (const kind of ['device', 'ics', 'meal_series']) app.natives.queryClients.at(-1)!.setQueryData(providerEventsKey(range, kind), [])
    const reads = readsFrom(app)
    await app.press('Today tab')
    expect(app.screen.has('Nothing planned today')).toBe(true)
    // Only which calendars are chosen, from this device's settings.
    expect(reads.filter((key) => key.includes('external-events'))).toEqual(['["external-events","selection"]'])
    expect(reads.filter((key) => key.startsWith('["events"'))).toHaveLength(1)
    await app.advance(30_000)
  })

  it.each([['in front', 'Today tab'], ['behind another tab', 'Tasks tab']])(
    'Today %s while an event is edited in Apple Calendar: shown on return, after one read of each external calendar',
    async (_, tab) => {
      const app = await renderApp(deviceOnly())
      await app.advance(10_000)
      await app.press('Today tab')
      expect(app.screen.getByLabel(new RegExp(`^Next, in 4 hours: ${DEVICE_EVENT.title}`))).toBeTruthy()
      await app.press(tab)
      await appState(app, 'background')
      app.natives.calendar.events.splice(0, 1, { ...DEVICE_EVENT, title: 'Moved dentist' })
      const reads = readsFrom(app)
      await appState(app, 'active')
      // The month of the calendar tab and the days of Today, each once.
      const external = reads.filter((key) => key.includes('external-events'))
      expect(external.filter((key) => key.endsWith('"device"]'))).toHaveLength(2)
      expect(external).toEqual([...new Set(external)])
      await app.press('Today tab')
      expect(app.screen.getByLabel(/^Next, in 4 hours: Moved dentist/)).toBeTruthy()
      expect(app.screen.queryByLabel(new RegExp(`: ${DEVICE_EVENT.title}`))).toBeNull()
      expect(reads.filter((key) => key.includes('external-events'))).toEqual(external)
      await app.advance(30_000)
    }
  )

  it("OpenSlate's own events cannot be read: said, although an external calendar answers, and Try again reads them", async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await family([{ title: 'Haircut', ...on(4, '10:00', '10:30') }])(ctx)
        const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
        await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
      },
      natives: withDeviceCalendar,
      now: '2026-12-04T09:00:00',
    })
    await app.advance(10_000)
    const own = await events(app)
    own.fail()
    await tap(app, 'Today tab')
    await app.advance(5_000)
    expect(spoken(app)).toEqual(['Friday, December 4, 9:00 AM', 'Try again'])
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    await own.release()
    // Try again reads the external calendars as well: what changed in them meanwhile shows.
    app.natives.calendar.events.splice(0, 1, { ...DEVICE_EVENT, title: 'Dentist, moved' })
    const reads = readsFrom(app)
    await app.press('Try again')
    expect(reads.filter((key) => key.endsWith('"device"]')).length).toBeGreaterThan(0)
    expect(app.screen.getByLabel(/^Next, in 1 hour: Haircut/)).toBeTruthy()
    expect(app.screen.getByLabel(/^Dentist, moved, 1:00 to 2:00 PM/)).toBeTruthy()
    await app.advance(30_000)
  })

  const LOADED = /^Next, in .*: Dentist, 1:00 to 2:00 PM/
  const nothingSaid = () => expect(drawn.texts.filter((t) => t.startsWith('Nothing') && t !== 'Nothing to buy')).toEqual([])
  /** The app sleeps, no timer running, and is in front again at `time`. */
  async function wake(app: App, time: string) {
    await appState(app, 'background')
    vi.setSystemTime(new Date(time))
    await act(async () => {
      app.natives.appState.current = 'active'
      for (const listener of [...app.natives.appState.listeners]) listener('active')
      await vi.advanceTimersByTimeAsync(0)
    })
  }

  it('a calendar that cannot be read is not an empty one: said, and Try again reads it', async () => {
    const app = await renderApp(deviceOnly())
    app.allowConsoleError(/EventKit/)
    await app.advance(10_000)
    slow.fail = true
    await app.press('Today tab')
    const failed = ['Friday, December 4, 9:00 AM', 'Try again', 'See the calendar']
    expect(spoken(app)).toEqual(failed)
    expect(app.screen.has('Could not load the calendar')).toBe(true)

    // It fails again: the words say that it was tried, and nothing else moves.
    let answer = () => {}
    slow.gate = new Promise<void>((resolve) => (answer = resolve))
    await tap(app, 'Try again')
    await pass(1000)
    expect([app.screen.has('Loading the calendar'), app.screen.getByLabel('Try again').getAttribute('aria-disabled')]).toEqual([true, 'true'])
    expect(spoken(app)).toEqual(failed)
    // The first words keep their room, unseen and unread, so that the button stays where it is.
    expect(measuredOnly(app.screen.getByText('Could not load the calendar'))).toBe(true)
    expect(JSON.parse(app.screen.getByText('Loading the calendar').getAttribute('data-style')!)).toMatchObject({ position: 'absolute', top: 0 })
    answer()
    await app.waitForIdle()
    expect(measuredOnly(app.screen.getByText('Could not load the calendar'))).toBe(false)
    expect([app.screen.has('Could not load the calendar'), app.screen.getByLabel('Try again').getAttribute('aria-disabled')]).toEqual([true, null])

    slow.fail = false
    await app.press('Try again')
    expect(app.screen.getByLabel(LOADED)).toBeTruthy()
    expect(app.screen.queryByLabel('Try again')).toBeNull()
    nothingSaid()
    await app.advance(30_000)
  })

  it('a calendar that hangs: loading, then said; the next poll finds it', async () => {
    const app = await renderApp(deviceOnly())
    app.allowConsoleError(/did not answer/)
    await app.advance(10_000)
    let answer = () => {}
    slow.gate = new Promise<void>((resolve) => (answer = resolve))
    await tap(app, 'Today tab')
    await pass(9_000)
    expect(spoken(app)).toEqual(['Friday, December 4, 9:00 AM', 'Loading the calendar'])
    await pass(2_000)
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    answer()
    slow.gate = null
    await app.advance(5 * MINUTE)
    expect(app.screen.getByLabel(LOADED)).toBeTruthy()
    nothingSaid()
    await app.advance(30_000)
  })

  it('a calendar that fails at midnight: its event of the new day was listed, so the day is not called free', async () => {
    const app = await renderApp({ ...deviceOnly(), now: '2026-12-03T23:58:30' })
    app.allowConsoleError(/EventKit/)
    await app.advance(5_000)
    await app.press('Today tab')
    expect([app.screen.has('Nothing planned today'), app.screen.queryByLabel(/^Dentist/) !== null]).toEqual([true, true])
    slow.fail = true
    forget()
    await app.advance(100_000)
    expect(spoken(app)[0]).toBe('Friday, December 4, 12:00 AM')
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    nothingSaid()
    slow.fail = false
    await app.advance(5 * MINUTE)
    expect(app.screen.getByLabel(LOADED)).toBeTruthy()
    nothingSaid()
    await app.advance(30_000)
  })

  it.each([
    ['two nights, over which its days still hold today', '2026-12-04T20:00:00', '2026-12-06T10:00:00'],
    ['a few hours of the same day', '2026-12-06T07:00:00', '2026-12-06T10:00:00'],
  ])('back after %s: an old answer does not say that the day is free', async (_, now, later) => {
    const app = await renderApp({ ...deviceOnly(), now })
    app.natives.calendar.events.length = 0
    app.allowConsoleError(/EventKit/)
    await app.advance(5_000)
    await app.press('Today tab')
    expect(app.screen.has('Nothing planned today')).toBe(true)
    await app.advance(30_000)

    app.natives.calendar.events.push({ ...DEVICE_EVENT, title: 'Birthday lunch', startDate: '2026-12-06T18:00:00.000Z', endDate: '2026-12-06T19:00:00.000Z' })
    let answer = () => {}
    slow.gate = new Promise<void>((resolve) => (answer = resolve))
    await wake(app, later)
    const quiet = ['Sunday, December 6, 10:00 AM']
    expect([spoken(app), app.screen.has('Nothing planned today')]).toEqual([quiet, false])
    await pass(1000)
    expect(spoken(app)).toEqual([...quiet, 'Loading the calendar'])
    // It cannot be read: the old answer still does not count.
    slow.fail = true
    answer()
    await pass(5_000)
    expect([app.screen.has('Could not load the calendar'), app.screen.has('Nothing planned today')]).toEqual([true, false])
    Object.assign(slow, { gate: null, fail: false })
    await app.press('Try again')
    expect(app.screen.getByLabel(/^Next, in 3 hours: Birthday lunch/)).toBeTruthy()
    await app.advance(30_000)
  })

  it('one failed poll says nothing: the last answer is still recent; when no poll succeeds, it is said', async () => {
    const app = await renderApp(deviceOnly())
    app.natives.calendar.events.length = 0
    app.allowConsoleError(/EventKit/)
    await app.press('Today tab')
    await app.advance(10_000)
    slow.fail = true
    forget()
    await app.advance(6 * MINUTE)
    expect([app.screen.has('Nothing planned today'), app.screen.queryByLabel('Try again')]).toEqual([true, null])
    expect(drawn.agendas).toBe(0)
    // Said within the minute after it is 15 minutes old, not when the next poll has failed.
    await app.advance(8 * MINUTE)
    expect(app.screen.has('Nothing planned today')).toBe(true)
    await app.advance(2 * MINUTE)
    expect([app.screen.has('Nothing planned today'), app.screen.has('Could not load the calendar')]).toEqual([false, true])
    await app.advance(30_000)
  })

  it('back from another tab: what is older than a poll is read again at once, once', async () => {
    const app = await renderApp(deviceOnly())
    // Its first visit writes to the settings table, which reads the external calendars again.
    await app.press('Tasks tab')
    await app.press('Today tab')
    await app.advance(10_000)
    const reads = readsFrom(app)
    const device = () => reads.filter((key) => key.endsWith('"device"]')).length
    await app.press('Tasks tab')
    await app.advance(MINUTE)
    await app.press('Today tab')
    expect(device()).toBe(0)
    await app.press('Tasks tab')
    await app.advance(20 * MINUTE)
    expect(device()).toBe(0)
    app.natives.calendar.events.splice(0, 1, { ...DEVICE_EVENT, title: 'Moved dentist' })
    await app.press('Today tab')
    expect(app.screen.getByLabel(/^Next, in .*: Moved dentist/)).toBeTruthy()
    // The month of the calendar tab and the days of Today, as with every poll.
    expect(device()).toBe(2)
    await app.advance(30_000)
  })

  it('some calendars could not be read: the events that could stay, with one quiet line that a failing poll does not touch', async () => {
    const options = deviceOnly()
    const app = await renderApp({
      ...options,
      seed: async (ctx) => {
        await options.seed(ctx)
        const { id } = (await ctx.driver.get<{ id: string }>('SELECT id FROM households'))!
        await ctx.repos.events.create({ household_id: id, title: 'Late dinner', start_time: '2026-12-04T19:00:00', end_time: '2026-12-04T20:00:00', memberIds: [] })
      },
    })
    app.allowConsoleError(/EventKit/)
    await app.advance(10_000)
    let answer = () => {}
    slow.gate = new Promise<void>((resolve) => (answer = resolve))
    await tap(app, 'Today tab')
    await pass(1000)
    // The first read still runs: nothing has failed yet.
    expect(spoken(app)).toEqual(['Friday, December 4, 9:00 AM', expect.stringMatching(/^Next, in 10 hours: Late dinner/), 'See the whole day'])
    expect(app.screen.has('Some calendars could not be loaded')).toBe(false)
    slow.fail = true
    answer()
    await app.waitForIdle()
    const withLine = [expect.stringMatching(/^Friday/), expect.stringMatching(/^Next, in .*: Late dinner/), 'Try again', 'See the whole day']
    expect(spoken(app)).toEqual(withLine)
    expect(app.screen.has('Some calendars could not be loaded')).toBe(true)

    // The polls fail as well: only the minute is drawn, as ever.
    const reads = readsFrom(app)
    forget()
    await app.advance(11 * MINUTE)
    expect(reads.filter((key) => key.endsWith('"device"]')).length).toBeGreaterThanOrEqual(2)
    expect(drawn.texts.filter((t) => !/^\d+:\d\d AM$|^Next, in /.test(t))).toEqual([])
    expect(drawn.agendas).toBe(0)

    slow.fail = false
    await app.press('Try again')
    expect(spoken(app)).toEqual([expect.stringMatching(/^Friday/), expect.stringMatching(LOADED), expect.stringMatching(/^Late dinner/), 'See the whole day'])
    expect(app.screen.has('Some calendars could not be loaded')).toBe(false)
    await app.advance(30_000)
  })

  /** Something is written that has nothing to do with calendars, as the forecast is each hour. */
  async function forecastSaved(text: string) {
    const [{ kvSet, KV_KEYS }, { getDb }] = await Promise.all([import('../../lib/db/kv'), import('../../lib/db/client')])
    await act(async () => void (await kvSet(await getDb(), KV_KEYS.weatherCache, text)))
  }
  const hold = () => {
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    return { gate, open }
  }

  it.each(['fails', 'hangs'])("a calendar of the device is turned on and its first read %s: the answer from before does not say that the day is free", async (how) => {
    const app = await renderApp({ ...deviceOnly(), seed: family([]) })
    app.allowConsoleError(/EventKit|did not answer/)
    await app.press('Today tab')
    await app.advance(10_000)
    expect(app.screen.has('Nothing planned today')).toBe(true)
    const held = hold()
    if (how === 'fails') slow.fail = true
    else slow.gate = held.gate
    const [{ patchDeviceSettings }, { getDb }] = await Promise.all([import('../../lib/external-calendar/device/settings'), import('../../lib/db/client')])
    await act(async () => void (await patchDeviceSettings(await getDb(), { selected: ['ek-work'] })))
    await pass(1000)
    expect(app.screen.has('Nothing planned today')).toBe(false)
    expect(spoken(app).slice(1)).toEqual(how === 'fails' ? ['Try again', 'See the calendar'] : ['Loading the calendar'])
    Object.assign(slow, { gate: null, fail: false })
    held.open()
    if (how === 'fails') await app.press('Try again')
    await app.advance(5_000)
    expect(app.screen.getByLabel(LOADED)).toBeTruthy()
    await app.advance(30_000)
  })

  const FEED = 'https://example.test/school.ics'
  const PLAY = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:play@example.test', 'DTSTART:20261201T230000Z', 'DTEND:20261202T000000Z', 'SUMMARY:School play', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')

  it('a subscribed calendar is turned on again: the day is not called free while its saved copy is read; a new copy of one that was on draws nothing blank', async () => {
    let sub = ''
    const app = await renderApp({
      seed: async (ctx) => {
        await family([])(ctx)
        const { id } = (await ctx.driver.get<{ id: string }>('SELECT id FROM households'))!
        const copy = { body: PLAY, etag: null, lastModified: null, at: '2026-12-01T20:05:00.000Z' }
        sub = (await ctx.repos.icsSubscriptions.create({ household_id: id, url: FEED, name: 'School', color: MEMBER_COLORS[2] }, copy)).id
        await ctx.repos.icsSubscriptions.update(sub, { enabled: false })
      },
      now: AFTERNOON,
    })
    await app.press('Today tab')
    await app.advance(10_000)
    expect(app.screen.has('Nothing planned today')).toBe(true)
    const repos = await app.repos()
    const copied = hold()
    const feeds = await readsOf('ics', () => copied.gate)
    await act(async () => void (await repos.icsSubscriptions.update(sub, { enabled: true })))
    await pass(1000)
    expect(spoken(app).slice(1)).toEqual(['Loading the calendar'])
    copied.open()
    await app.waitForIdle()
    expect(app.screen.getByLabel(/^Next, .*School play/)).toBeTruthy()

    // The next copy is empty, and the one after that is still being read: the calendars are the same, so the day stays free.
    const empty = { body: PLAY.replace(/BEGIN:VEVENT[^]*END:VEVENT\r\n/, ''), etag: null, lastModified: null }
    await act(async () => void (await repos.icsSubscriptions.saveSuccess(sub, { feed: empty, at: '2026-12-01T20:13:00.000Z' })))
    await app.waitForIdle()
    expect(app.screen.has('Nothing planned today')).toBe(true)
    const again = hold()
    feeds.each = () => again.gate
    await act(async () => void (await repos.icsSubscriptions.saveSuccess(sub, { feed: empty, at: '2026-12-01T20:14:00.000Z' })))
    await pass(1000)
    expect(app.screen.has('Nothing planned today')).toBe(true)
    again.open()
    await app.advance(30_000)
  })

  it('no external calendar, so nothing polls: what is written each hour does not blank the day', async () => {
    const app = await renderApp({ seed: family([{ title: 'Vet', ...on(2, '09:30', '10:00') }]), now: AFTERNOON })
    await app.press('Today tab')
    await app.advance(45 * MINUTE)
    const held = hold()
    let asked = 0
    await readsOf('meal_series', () => (asked++, held.gate))
    await forecastSaved('one')
    await pass(1000)
    expect(asked).toBeGreaterThan(0)
    expect(spoken(app).slice(1)).toEqual([expect.stringMatching(/^Vet/), 'See the calendar'])
    expect(app.screen.has('Nothing planned today')).toBe(true)
    held.open()
    await app.advance(30_000)
  })

  it('no external calendar: one failed read of the repeating meals is tried again like a poll, and then nothing polls', async () => {
    const app = await renderApp({ seed: family([]), now: AFTERNOON })
    app.allowConsoleError(/meals/)
    const meals = await readsOf('meal_series', mealsFail)
    await app.press('Today tab')
    await app.advance(2_000)
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    meals.each = async () => {}
    await app.advance(5 * MINUTE)
    expect([app.screen.has('Nothing planned today'), app.screen.queryByLabel('Try again')]).toEqual([true, null])
    const reads = readsFrom(app)
    await app.advance(6 * MINUTE)
    expect(reads).toEqual([])
    // Nor is anything late after a visit to another tab. The first visit writes to the settings table, which reads.
    await app.press('Tasks tab')
    await app.advance(6 * MINUTE)
    const before = reads.length
    await app.press('Today tab')
    expect(reads.slice(before)).toEqual([])
  })

  it('back on the calendar tab nothing is read again for the time that passed, as before', async () => {
    const app = await renderApp(deviceOnly(false))
    await app.press('Tasks tab')
    await app.press('Calendar tab')
    await app.advance(10_000)
    await app.press('Tasks tab')
    const reads = readsFrom(app)
    await app.advance(20 * MINUTE)
    await app.press('Calendar tab')
    expect(reads.filter((key) => key.endsWith('"device"]'))).toEqual([])
    await app.advance(30_000)
  })

  it("an external calendar failed while OpenSlate's own events are still read: loading, not an empty screen", async () => {
    const app = await renderApp(deviceOnly())
    app.allowConsoleError(/EventKit/)
    await app.advance(10_000)
    const own = await events(app)
    own.hold()
    slow.fail = true
    await tap(app, 'Today tab')
    await pass(5_000)
    expect(spoken(app)).toEqual(['Friday, December 4, 9:00 AM', 'Loading the calendar'])
    await own.release()
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    await app.advance(30_000)
  })

  it("OpenSlate's own events could not be read: that stays said while Try again reads them", async () => {
    const app = await renderApp({ seed: family([]), now: AFTERNOON })
    app.allowConsoleError(/disk/)
    await app.advance(10_000)
    const own = await events(app)
    own.fail()
    await tap(app, 'Today tab')
    await app.advance(5_000)
    const failed = ['Tuesday, December 1, 3:12 PM', 'Try again']
    expect(spoken(app)).toEqual(failed)
    own.hold()
    await tap(app, 'Try again')
    await pass(2_000)
    expect(spoken(app)).toEqual(failed)
    expect(app.screen.getByLabel('Try again').getAttribute('aria-disabled')).toBe('true')
    await own.release()
    expect(app.screen.has('Nothing planned today')).toBe(true)
    await app.advance(30_000)
  })

  it('Try again downloads a subscribed calendar that has no saved copy, and only that one; nothing else downloads sooner than before', async () => {
    const asked: string[] = []
    let reachable = false
    const NEW = 'https://example.test/new.ics'
    const app = await renderApp({
      seed: async (ctx) => {
        await family([])(ctx)
        const { id } = (await ctx.driver.get<{ id: string }>('SELECT id FROM households'))!
        const color = MEMBER_COLORS[2]
        const old = PLAY.replace(/202612/g, '202512')
        await ctx.repos.icsSubscriptions.create({ household_id: id, url: FEED, name: 'Copied', color }, { body: old, etag: null, lastModified: null, at: '2026-12-01T20:10:00.000Z' })
        await ctx.repos.icsSubscriptions.create({ household_id: id, url: NEW, name: 'New', color })
        const off = await ctx.repos.icsSubscriptions.create({ household_id: id, url: 'https://example.test/off.ics', name: 'Off', color })
        await ctx.repos.icsSubscriptions.update(off.id, { enabled: false })
      },
      natives: (w) => {
        w.fetchRoutes.push(({ url }) => {
          if (!url.endsWith('.ics')) return undefined
          asked.push(url)
          if (!reachable) throw new TypeError('Network request failed')
          return new Response(PLAY, { status: 200 })
        })
      },
      now: AFTERNOON,
    })
    app.allowConsoleError(/./)
    await app.press('Today tab')
    await app.advance(10_000)
    expect(asked).toEqual([NEW])
    expect(app.screen.has('Could not load the calendar')).toBe(true)
    await app.press('Try again')
    expect(asked).toEqual([NEW, NEW])
    expect([app.screen.has('Could not load the calendar'), app.screen.getByLabel('Try again').getAttribute('aria-disabled')]).toEqual([true, null])
    reachable = true
    await app.advance(6 * MINUTE)
    expect(asked).toEqual([NEW, NEW])
    await app.press('Try again')
    expect(asked).toEqual([NEW, NEW, NEW])
    expect(app.screen.getByLabel(/^Next, .*School play/)).toBeTruthy()
    expect(app.screen.queryByLabel('Try again')).toBeNull()
    await app.advance(30_000)
  })

  it.each([
    ['nothing else today', [], ['Tuesday, December 1, 3:12 PM', 'Try again', 'See the calendar'], 'Could not load the calendar'],
    ['other events today', [{ title: 'Swim class', ...on(1, '18:00', '18:45') }], ['Tuesday, December 1, 3:12 PM', expect.stringMatching(/^Next, .*Swim class/), 'Try again', 'See the whole day'], 'Some calendars could not be loaded'],
  ])('a subscribed calendar that was never fetched on this iPad, out of reach, with %s; once fetched it is in the list', async (_, events, says, words) => {
    let reachable = false
    const feed = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:play@example.test', 'DTSTART:20261201T230000Z', 'DTEND:20261202T000000Z', 'SUMMARY:School play', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
    const app = await renderApp({
      seed: async (ctx) => {
        await family(events)(ctx)
        const { id } = (await ctx.driver.get<{ id: string }>('SELECT id FROM households'))!
        await ctx.repos.icsSubscriptions.create({ household_id: id, url: 'https://example.test/school.ics', name: 'School', color: MEMBER_COLORS[2] })
      },
      natives: (w) => {
        w.fetchRoutes.push(({ url }) => {
          if (url !== 'https://example.test/school.ics') return undefined
          if (!reachable) throw new TypeError('Network request failed')
          return new Response(feed, { status: 200 })
        })
      },
      now: AFTERNOON,
    })
    await app.advance(10_000)
    forget()
    await app.press('Today tab')
    await app.advance(12_000)
    expect(spoken(app)).toEqual(says)
    expect(app.screen.has(words)).toBe(true)
    nothingSaid()
    reachable = true
    await app.advance(31 * MINUTE)
    expect(app.screen.getByLabel(/School play, 6:00 to 7:00 PM/)).toBeTruthy()
    expect(app.screen.queryByLabel('Try again')).toBeNull()
    await app.advance(30_000)
  })

  it("a change of OpenSlate's own events cannot be read: the list stays and says so, and it is tried again by itself", async () => {
    // No external calendar at all: nothing else polls.
    const app = await today()
    await app.advance(10_000)
    app.allowConsoleError(/disk/)
    const own = await events(app)
    own.fail()
    const repos = await app.repos()
    const { id } = app.db.get<{ id: string }>('SELECT id FROM households')!
    await act(async () => void (await repos.events.create({ household_id: id, title: 'Haircut', start_time: '2026-12-01T19:00:00', end_time: '2026-12-01T19:30:00', memberIds: [] })))
    await app.advance(5_000)
    expect(app.screen.getByLabel(/Soccer practice/)).toBeTruthy()
    expect([app.screen.has('Some calendars could not be loaded'), app.screen.queryByLabel(/^Haircut/)]).toEqual([true, null])
    await own.release()
    expect(app.screen.queryByLabel(/^Haircut/)).toBeNull()
    await app.advance(5 * MINUTE)
    expect(app.screen.getByLabel(/^Haircut, 7:00 to 7:30 PM/)).toBeTruthy()
    expect(app.screen.has('Some calendars could not be loaded')).toBe(false)
    // Then nothing polls any more.
    const reads = readsFrom(app)
    await app.advance(6 * MINUTE)
    expect(reads.filter((key) => key.startsWith('["events"'))).toEqual([])
  })

  it("midnight while the new day is still being read: neither yesterday's events nor an empty screen", async () => {
    const app = await today([...PLANNED, { title: 'Night train', ...on(1, '23:00', '23:59') }], { now: '2026-12-01T23:58:30' })
    await app.advance(10_000)
    const own = await events(app)
    own.hold()
    forget()
    await pass(80_000)
    expect(spoken(app)).toEqual([
      'Wednesday, December 2, 12:00 AM',
      expect.stringMatching(/^Grandma is visiting, All day, day 3 of 4/),
      expect.stringMatching(/^Next, in 9 hours 30 minutes: Vet/),
      expect.stringMatching(/^Science fair/),
      'See the whole day',
    ])
    await pass(MINUTE)
    expect(app.screen.getByLabel(/^Next, in 9 hours 29 minutes: Vet/)).toBeTruthy()
    expect(app.screen.queryByLabel('Loading the calendar')).toBeNull()
    expect(app.screen.queryByLabel(/Night train/)).toBeNull()
    await own.release()
    expect(app.screen.getByLabel(/^Next, in 9 hours 29 minutes: Vet/)).toBeTruthy()
    await app.advance(10_000)
  })

  it('back after two weeks: the old events say nothing about today, so it reads before it says the day is free', async () => {
    const app = await today([...PLANNED, { title: 'Carol singing', ...on(15, '18:00', '19:00') }])
    await app.advance(10_000)
    await appState(app, 'background')
    await app.advance(14 * 24 * HOUR)
    const own = await events(app)
    own.hold()
    forget()
    await act(async () => {
      app.natives.appState.current = 'active'
      for (const listener of [...app.natives.appState.listeners]) listener('active')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(spoken(app)).toEqual([expect.stringMatching(/^Tuesday, December 15, 3:12 PM/)])
    await pass(1000)
    expect(app.screen.getByLabel('Loading the calendar')).toBeTruthy()
    await own.release()
    expect(app.screen.getByLabel(/^Next, in 2 hours 48 minutes: Carol singing/)).toBeTruthy()
    expect(drawn.texts.filter((t) => t.startsWith('Nothing') && t !== 'Nothing to buy')).toEqual([])
    await app.advance(30_000)
  })
})

describe('the heights of what could not be read', () => {
  it.each([
    ['the card', [] as Planned[], 'Could not load the calendar', ['unread-card']],
    ['the line', [{ title: 'Swim class', ...on(1, '18:00', '18:45') }], 'Some calendars could not be loaded', ['unread-line']],
  ])('%s is measured under its own name', async (_, events, words, keys) => {
    const app = await renderApp({ seed: family(events), now: AFTERNOON })
    app.allowConsoleError(/meals/)
    const meals = await readsOf('meal_series', mealsFail)
    await app.press('Today tab')
    await app.advance(2_000)
    let box: HTMLElement = app.screen.getByText(words)
    while (!(box as { __onLayout?: unknown }).__onLayout) box = box.parentElement!
    await act(async () => layout(box, 880, 300))
    await app.waitForIdle()
    expect(planned.heights).toEqual(keys)
    meals.each = async () => {}
    await app.advance(5 * MINUTE)
  })
})

describe('what it costs on the wall', () => {
  it('a minute draws the clock and the countdown, nothing else, and reads nothing', async () => {
    const app = await today()
    await app.advance(10_000)
    const reads = readsFrom(app)
    for (const [time, minutes] of [['3:13 PM', 47], ['3:14 PM', 46], ['3:15 PM', 45]] as const) {
      forget()
      await app.advance(MINUTE)
      expect(drawn).toEqual({ texts: expect.arrayContaining([time, `Next, in ${minutes} minutes`]), agendas: 0, avatars: 0 })
      expect(drawn.texts).toHaveLength(2)
      expect(clockTimers(app)).toHaveLength(1)
    }
    expect(reads).toEqual([])
  })

  it('on another tab nothing runs; back on Today the time is right at once', async () => {
    const app = await today()
    await app.press('Tasks tab')
    forget()
    expect(clockTimers(app)).toEqual([])
    await app.advance(10 * MINUTE)
    expect(drawn).toEqual({ texts: [], agendas: 0, avatars: 0 })
    await app.press('Today tab')
    expect(spoken(app)[0]).toBe('Tuesday, December 1, 3:22 PM')
    expect(app.screen.getByLabel(/^Next, in 38 minutes/)).toBeTruthy()
  })

  it('in the background nothing runs, and a day later it is the new day', async () => {
    const app = await today()
    await appState(app, 'inactive')
    expect(clockTimers(app)).toHaveLength(1)
    await appState(app, 'background')
    expect(clockTimers(app)).toEqual([])
    forget()
    await app.advance(18 * HOUR)
    expect(drawn.texts).toEqual([])
    await appState(app, 'active')
    expect(spoken(app)[0]).toBe('Wednesday, December 2, 9:12 AM')
    expect(app.screen.getByLabel(/^Next, in 18 minutes: Vet/)).toBeTruthy()
    await app.advance(30_000)
  })

  it.each([
    ['the screensaver', '/settings/screensaver', 'Enable screensaver', 5 * MINUTE + 2_000, 10 * MINUTE],
    ['sleep mode', '/settings/sleep', 'Enable sleep mode', 7 * HOUR, HOUR],
  ])('under %s nothing runs', async (_, screen, enable, until, during) => {
    // The screensaver's band has a clock of its own (today-screensaver.test.tsx).
    const seed: SeedFn = async (ctx) => {
      await family(PLANNED)(ctx)
      await patchScreensaverSettings(ctx.driver, { today: 'off' })
    }
    const app = await renderApp({ seed, now: AFTERNOON })
    await app.navigate(screen)
    await app.press(enable)
    await app.press('Back')
    await app.press('Today tab')
    expect(clockTimers(app)).toHaveLength(1)
    await app.advance(until)
    expect(app.screen.dialogs().length + (app.screen.queryByLabel(/^Sleep mode/) ? 1 : 0)).toBeGreaterThan(0)
    expect(clockTimers(app)).toEqual([])
    forget()
    await app.advance(during)
    expect(drawn.texts).toEqual([])
  })
})
