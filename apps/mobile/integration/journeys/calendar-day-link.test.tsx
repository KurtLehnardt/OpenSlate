/**
 * The link /calendar?day=YYYY-MM-DD (docs/specs/today-screen.md 4 and 14), through the real calendar screen. The
 * clock starts at 09:00 on Tuesday, 1 December, in America/New_York, the device's zone.
 */
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'
import { SEED_HOUSEHOLD, type SeedFn } from '../harness/seed'

// While `wait` is set the household is not known yet, as in the first moments of a start on a real device.
const slow = vi.hoisted(() => ({ wait: null as Promise<void> | null }))
vi.mock('../../lib/household/current-member', async (original) => {
  const real = await original<typeof import('../../lib/household/current-member')>()
  const loadHouseholdSnapshot: typeof real.loadHouseholdSnapshot = async (...args) => {
    const snapshot = await real.loadHouseholdSnapshot(...args)
    await slow.wait
    return snapshot
  }
  return { ...real, loadHouseholdSnapshot }
})

const DAY_HEADING = /^(Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, [A-Z][a-z]+ \d+$/
const MONTH_HEADING = /^[A-Z][a-z]+ 20\d\d$/

/** The day view's heading, or null when another view is shown. */
const day = (app: App) => app.screen.queryByText(DAY_HEADING)?.textContent ?? null
const month = (app: App) => app.screen.queryByText(MONTH_HEADING)?.textContent ?? null
const back = (app: App) => app.screen.queryByLabel(/^Back to /)?.getAttribute('aria-label') ?? null
const selectedView = (app: App) =>
  ['Month', 'Week', 'Day', 'Schedule'].find((v) => app.screen.getByLabel(`${v} view`).getAttribute('aria-selected') === 'true')
/** What the link's screen shows: the day, the way back, and that the parameter was used up. */
const shown = (app: App) => [app.route().pathname, day(app), back(app), app.route().params.day]
const opened = (heading: string, monthName: string) => ['/calendar', heading, `Back to ${monthName}`, undefined]

const link = (value: string) => `/calendar?day=${value}`

/** A link that reaches the running app from outside. */
async function open(app: App, href: Parameters<App['openLink']>[0]) {
  await app.openLink(href)
}

async function rotate(app: App) {
  const { width, height } = app.natives.device
  await act(async () => {
    app.natives.device = { ...app.natives.device, width: height, height: width }
    for (const listener of [...app.natives.windowListeners]) listener()
  })
  await app.waitForIdle()
}

async function appState(app: App, state: 'active' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

/** The app sleeps until `time`, and comes to the front again. What arrives `before` it is active, arrives first. */
async function wake(app: App, time: string, before?: () => Promise<void>) {
  await appState(app, 'background')
  vi.setSystemTime(new Date(time))
  await before?.()
  await appState(app, 'active')
}

/** A household in `timezone`, which need not be the device's. */
const household =
  (timezone: string, events: [title: string, start: string, end: string][] = []): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, { householdName: 'Home', timezone, members: SEED_HOUSEHOLD.members })
    const [h] = await driver.all<{ id: string }>('SELECT id FROM households')
    for (const [title, start_time, end_time] of events) {
      await repos.events.create({ household_id: h.id, title, start_time, end_time, memberIds: [] })
    }
  }

it.each(['ipad', 'iphone'] as const)('%s: the link opens the day with the way back to its month, and stores nothing', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  expect([month(app), back(app)]).toEqual(['December 2026', null])
  const stored = app.db.all('SELECT * FROM kv ORDER BY key')

  await open(app, link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))
  expect(selectedView(app)).toBe('Day')
  expect(app.screen.dialogs()).toEqual([])
  expect(app.db.all('SELECT * FROM kv ORDER BY key')).toEqual(stored)

  await app.press('Back to May')
  expect([month(app), back(app)]).toEqual(['May 2027', null])
  // May 13 is the selected day: its number has the weight of its own.
  const style = app.screen.getByLabel(/^May 13, /).firstElementChild!.getAttribute('data-style')!
  expect((JSON.parse(style) as { fontWeight: string }).fontWeight).toBe('700')
  await app.advance(30_000)
})

it('the link replaces whatever view was open, also for the month it opened from', async () => {
  const app = await renderApp({ seed: 'household' })
  for (const [view, value, heading, monthName] of [
    ['Week view', '2027-05-13', 'Thursday, May 13', 'May'],
    ['Schedule view', '2027-06-01', 'Tuesday, June 1', 'June'],
    ['Day view', '2026-11-30', 'Monday, November 30', 'November'],
    ['Month view', '2026-12-25', 'Friday, December 25', 'December'],
  ]) {
    await app.press(view)
    await open(app, link(value))
    expect(shown(app)).toEqual(opened(heading, monthName))
  }
  // The month view after it, by its tab, is the day's month.
  await open(app, link('2027-08-02'))
  await app.press('Month view')
  expect([month(app), back(app)]).toEqual(['August 2027', null])
  await app.advance(30_000)
})

it('the linked day shows everybody, whoever the calendar was filtered to', async () => {
  const app = await renderApp({ seed: 'household' })
  const all = () => app.screen.getByLabel('All members').getAttribute('aria-selected')
  await app.press(SEED_HOUSEHOLD.members[1].name)
  expect(all()).toBe('false')
  await app.press('Tasks tab')
  await app.press('Calendar tab')
  expect(all()).toBe('false')
  await open(app, link('2027-05-13'))
  expect([all(), ...shown(app)]).toEqual(['true', ...opened('Thursday, May 13', 'May')])
  // A filter chosen on that day stays.
  await app.press(SEED_HOUSEHOLD.members[1].name)
  await app.press('Next day')
  expect(all()).toBe('false')
  await app.advance(30_000)
})

it('from another tab, by a link and by the app itself', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('Meals tab')
  await open(app, link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))

  // What another tab of the app does (the Today screen's footer): a push.
  await app.press('Tasks tab')
  await app.navigate(link('2027-05-14'))
  expect(shown(app)).toEqual(opened('Friday, May 14', 'May'))
  expect(app.route().stack).toEqual(['(tabs)'])
})

it('with a screen pushed on top: the link takes it away, and there is one calendar', async () => {
  const app = await renderApp({ seed: seedEverything })
  await app.navigate('/list/list-groceries')
  expect(app.route().stack).toEqual(['(tabs)', 'list/[id]'])
  await open(app, link('2026-12-02'))
  expect(app.route().stack).toEqual(['(tabs)'])
  expect(shown(app)).toEqual(opened('Wednesday, December 2', 'December'))
  expect(app.screen.getByLabel(/^Soccer, /)).toBeTruthy()
  await app.advance(30_000)
})

it('the linked day shows what the calendar shows: its own events and the external ones', async () => {
  const app = await renderApp({
    seed: async (ctx) => {
      await seedEverything(ctx)
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
    },
    natives: withDeviceCalendar,
  })
  await open(app, link('2026-12-04'))
  expect(app.screen.getByLabel(/^Dentist, /)).toBeTruthy()
  await open(app, link('2026-12-03'))
  expect(app.screen.getByLabel(/^Book fair, /)).toBeTruthy()
  await app.advance(30_000)
})

it.each(['ipad', 'iphone'] as const)('%s: a cold start through the link opens the day at once, without reading a month', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  await app.relaunch(link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))
  const ranges = app.natives.queryClients.flatMap((c) => c.getQueryCache().findAll({ queryKey: ['events'] })).map((q) => q.queryKey.slice(2, 4))
    .filter(([from]) => String(from).includes('T'))
  expect(ranges).toEqual([['2027-05-13T00:00:00', '2027-05-14T00:00:00']])

  // A start without the link is as always: the month, on today.
  await app.relaunch()
  expect([app.route().pathname, month(app), back(app)]).toEqual(['/calendar', 'December 2026', null])
  await app.advance(30_000)
})

it('once used, the link does not come back: tabs, rotating and a restart leave what the person chose', async () => {
  const app = await renderApp({ seed: 'household' })
  await open(app, link('2027-05-13'))
  await app.press('Next day')
  await rotate(app)
  expect([day(app), back(app)]).toEqual(['Friday, May 14', 'Back to May'])

  await app.press('Week view')
  await app.press('Tasks tab')
  await app.press('Calendar tab')
  await rotate(app)
  expect([selectedView(app), back(app), app.route().params.day]).toEqual(['Week', null, undefined])

  // The same link again works again.
  await open(app, link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))
  await app.press('Next day')
  await open(app, link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))

  await app.relaunch()
  expect([month(app), back(app)]).toEqual(['December 2026', null])
  await app.advance(30_000)
})

// 12:00 on 1 December here is 02:00 on 2 December in Tokyo, the household's zone.
const TOKYO_NOW = '2026-12-01T12:00:00'

it.each([
  ['empty', ''],
  ['a word', 'tomorrow'],
  ['an impossible day', '2027-02-29'],
  ['a month that is not', '2027-13-01'],
  ['not zero padded', '2027-5-3'],
])('a broken value (%s) opens today, the household’s day, while running and at a cold start', async (_name, value) => {
  const app = await renderApp({ seed: household('Asia/Tokyo'), now: TOKYO_NOW })
  await open(app, link(value))
  expect(shown(app)).toEqual(opened('Wednesday, December 2', 'December'))
  await app.relaunch(link(value))
  expect(shown(app)).toEqual(opened('Wednesday, December 2', 'December'))
  await app.advance(30_000)
})

/** A cold start through the link, where the calendar is drawn before the household, and with it its zone, is known. */
async function startBeforeHousehold(app: App, value: string): Promise<string | null> {
  let known = () => {}
  slow.wait = new Promise((resolve) => (known = resolve))
  try {
    await app.relaunch(link(value))
    return day(app)
  } finally {
    await act(async () => known())
    slow.wait = null
    await app.waitForIdle()
  }
}

it.each([
  // Until the household is known, today is the device's.
  ['Asia/Tokyo', TOKYO_NOW, '2026-12-01', 'Tuesday, December 1'],
  ['Asia/Tokyo', TOKYO_NOW, '2026-12-02', 'Wednesday, December 2'],
  ['America/Denver', '2026-12-02T00:30:00', '2026-12-02', 'Wednesday, December 2'],
  ['America/Denver', '2026-12-02T00:30:00', '2026-12-01', 'Tuesday, December 1'],
  ['America/New_York', TOKYO_NOW, '2026-12-01', 'Tuesday, December 1'],
])('a cold start, the household in %s and %s here: the link to %s opens that day', async (timezone, now, value, heading) => {
  const app = await renderApp({ seed: household(timezone), now })
  expect(await startBeforeHousehold(app, value)).toBe(heading)
  expect(shown(app)).toEqual(opened(heading, 'December'))
  await app.advance(30_000)
  expect(day(app)).toBe(heading)
})

it.each([
  // The household's midnight, as the device's clock has it.
  ['Asia/Tokyo', TOKYO_NOW, '2026-12-02', '2026-12-02T10:01:00', 'Thursday, December 3'],
  ['America/Denver', '2026-12-02T00:30:00', '2026-12-01', '2026-12-02T02:01:00', 'Wednesday, December 2'],
  ['America/New_York', TOKYO_NOW, '2026-12-01', '2026-12-02T00:01:00', 'Wednesday, December 2'],
  // Tomorrow, asked for while it is still tomorrow there, is today after it, and no day further.
  ['America/Denver', '2026-12-02T00:30:00', '2026-12-02', '2026-12-02T02:01:00', 'Wednesday, December 2'],
])('after a cold start, the household in %s and %s here: the link to %s, at the midnight there', async (timezone, now, value, midnight, heading) => {
  const app = await renderApp({ seed: household(timezone), now })
  await startBeforeHousehold(app, value)
  await wake(app, midnight)
  expect(day(app)).toBe(heading)
  await app.advance(30_000)
})

it('a value given twice opens today', async () => {
  const app = await renderApp({ seed: household('Asia/Tokyo'), now: TOKYO_NOW })
  await open(app, { pathname: '/calendar', params: { day: ['2027-05-13', '2027-05-14'] } })
  expect(shown(app)).toEqual(opened('Wednesday, December 2', 'December'))
})

it('the day is the household’s: its events are on it, whatever zone the device is in', async () => {
  const app = await renderApp({
    seed: household('Asia/Tokyo', [
      ['Early', '2027-05-13T00:30:00', '2027-05-13T01:00:00'],
      ['Late', '2027-05-13T23:00:00', '2027-05-13T23:30:00'],
      ['Other day', '2027-05-14T09:00:00', '2027-05-14T10:00:00'],
    ]),
  })
  await open(app, link('2027-05-13'))
  expect(shown(app)).toEqual(opened('Thursday, May 13', 'May'))
  expect([app.screen.queryByLabel(/^Early, /), app.screen.queryByLabel(/^Late, /), app.screen.queryByLabel(/^Other day, /)].map(Boolean)).toEqual([true, true, false])
})

it.each([
  ['America/New_York', '2027-03-14', 'Sunday, March 14'],
  ['America/New_York', '2027-11-07', 'Sunday, November 7'],
  ['America/Havana', '2027-03-14', 'Sunday, March 14'],
  ['America/Havana', '2027-11-07', 'Sunday, November 7'],
])('the clock change in %s on %s', async (timezone, value, heading) => {
  const app = await renderApp({
    seed: household(timezone, [
      ['Night', `${value}T00:30:00`, `${value}T01:00:00`],
      ['Evening', `${value}T23:00:00`, `${value}T23:30:00`],
    ]),
  })
  await open(app, link(value))
  expect(day(app)).toBe(heading)
  expect(app.screen.getByLabel(/^Night, /)).toBeTruthy()
  expect(app.screen.getByLabel(/^Evening, /)).toBeTruthy()
})

it('a link on a new install leads to the welcome screen and does no harm', async () => {
  const app = await renderApp({ seed: 'fresh' })
  await app.relaunch(link('nonsense'))
  expect(app.route().pathname).toBe('/onboarding')
})

it('a link to yesterday that arrives before the app is active again stays on yesterday', async () => {
  const app = await renderApp({ seed: 'household', now: '2026-11-30T09:00:00' })
  // The app still takes 30 November for today when the link reaches it.
  await wake(app, '2026-12-01T00:00:30', () => open(app, link('2026-11-30')))
  expect(shown(app)).toEqual(opened('Monday, November 30', 'November'))
  await app.press('Month view')
  expect(month(app)).toBe('November 2026')

  // A day the person goes to afterwards follows the date as any other.
  await app.press('Day view')
  await app.press('Next day')
  await wake(app, '2026-12-02T00:00:30')
  expect(day(app)).toBe('Wednesday, December 2')
  await app.advance(30_000)
})

it('a linked today moves on at midnight, also one linked before the app knew it was today', async () => {
  const app = await renderApp({ seed: 'household' })
  await open(app, link('2026-12-01'))
  await wake(app, '2026-12-02T00:00:30')
  expect(day(app)).toBe('Wednesday, December 2')

  await wake(app, '2026-12-03T00:00:30', () => open(app, link('2026-12-03')))
  expect(day(app)).toBe('Thursday, December 3')
  await wake(app, '2026-12-04T00:00:30')
  expect(day(app)).toBe('Friday, December 4')
  await app.advance(30_000)
})

it('a linked tomorrow behaves as one chosen on the screen: it moves on once it has been today', async () => {
  const app = await renderApp({ seed: 'household' })
  await open(app, link('2026-12-02'))
  await wake(app, '2026-12-02T00:00:30')
  expect(day(app)).toBe('Wednesday, December 2')
  await wake(app, '2026-12-03T00:00:30')
  expect(day(app)).toBe('Thursday, December 3')
  await app.advance(30_000)
})
