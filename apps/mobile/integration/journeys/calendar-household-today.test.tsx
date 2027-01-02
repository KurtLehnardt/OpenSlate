/**
 * The calendar's today on a device in another time zone than the household's (#622): every view, the Today button, the
 * new event and the midnight that moves what showed today follow the household. The device is in New York.
 */
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { parseWallClock } from '../../lib/wallclock'
import { renderApp, type App } from '../harness/app'
import { typeLong } from '../harness/long-text'
import { SEED_HOUSEHOLD, type SeedFn } from '../harness/seed'

const household =
  (timezone: string): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, { householdName: 'Home', timezone, members: SEED_HOUSEHOLD.members })
  }

const MONTH_HEADING = /^[A-Z][a-z]+ 20\d\d$/
const month = (app: App) => app.screen.getByText(MONTH_HEADING).textContent
/** The days that a list or the day view heads, in order; a list says "Today" beside one of them. */
const headed = () =>
  Array.from(document.querySelectorAll('[data-app-root] *'))
    .filter((el) => el.childElementCount === 0 && /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+$/.test(el.textContent ?? ''))
    .map((el) => (el.parentElement!.textContent === `${el.textContent}Today` ? `${el.textContent} (today)` : el.textContent!))
const field = (app: App, name: string) => app.screen.getByLabel(new RegExp(`^${name}: `)).getAttribute('aria-label')!.slice(name.length + 2)

/** The day and the hour that the "+" menu's new event starts with; the form is closed again. */
async function offered(app: App) {
  await app.press('Add to calendar')
  await app.answerAlert('New event')
  const start = [field(app, 'Start date'), field(app, 'Start time')]
  await app.press('Cancel')
  return start
}

/** The app sleeps until `instant`, and comes to the front again. */
async function wake(app: App, instant: number) {
  const turn = async (state: 'active' | 'background') => {
    await act(async () => {
      app.natives.appState.current = state
      for (const listener of [...app.natives.appState.listeners]) listener(state)
    })
    await app.waitForIdle()
  }
  await turn('background')
  vi.setSystemTime(new Date(instant))
  await turn('active')
}

it.each([
  // [household, the clock here, its month and day, the new event, the day after its midnight, and that day's month]
  ['Asia/Tokyo', '2026-12-01T12:00:00', 'December 2026', 'Wednesday, December 2', ['Wed, Dec 2, 2026', '2:00 AM'], '2026-12-03', 'Thursday, December 3', 'December 2026'],
  ['America/Denver', '2026-12-01T00:30:00', 'November 2026', 'Monday, November 30', ['Mon, Nov 30, 2026', '10:30 PM'], '2026-12-01', 'Tuesday, December 1', 'December 2026'],
  ['Asia/Kolkata', '2026-11-30T15:00:00', 'December 2026', 'Tuesday, December 1', ['Tue, Dec 1, 2026', '1:30 AM'], '2026-12-02', 'Wednesday, December 2', 'December 2026'],
  ['America/New_York', '2026-12-01T12:00:00', 'December 2026', 'Tuesday, December 1', ['Tue, Dec 1, 2026', '12:00 PM'], '2026-12-02', 'Wednesday, December 2', 'December 2026'],
])('a household in %s, at %s in New York', { timeout: 60_000 }, async (timezone, now, monthName, today, start, next, tomorrow, nextMonth) => {
  const app = await renderApp({ seed: household(timezone), now })
  // The month with the day beside it.
  expect([month(app), headed()[0]]).toEqual([monthName, `${today} (today)`])
  expect(await offered(app)).toEqual(start)

  await app.press('Schedule view')
  // The list starts a day before the selected one.
  expect(headed()[1]).toBe(`${today} (today)`)

  await app.press('Day view')
  expect(headed()).toEqual([today])
  for (const way of ['Next day', 'Previous day', 'Previous day']) await app.press(way)
  expect(headed()).not.toEqual([today])
  await app.press('Jump to today')
  expect(headed()).toEqual([today])
  expect(await offered(app)).toEqual(start)

  // The week of a day long past, and back.
  await app.press('Week view')
  for (let i = 0; i < 3; i++) await app.press('Previous week')
  await app.press('Jump to today')
  expect(app.screen.getAllByLabel(/^Open /).map((el) => el.getAttribute('aria-label'))).toContain(`Open ${today}`)

  // Nobody chose today: the household's midnight moves it on, and the month with it.
  await app.press('Month view')
  await wake(app, parseWallClock(`${next}T00:01:00`, timezone).getTime())
  expect([month(app), headed()[0]]).toEqual([nextMonth, `${tomorrow} (today)`])
  await app.advance(30_000)
})

it.each([
  // 09:00 on 1 December in New York. The strip begins a week before today.
  ['Pacific/Kiritimati', 'Wed, Nov 25, 2026'],
  ['America/New_York', 'Tue, Nov 24, 2026'],
])('the dates offered for an imported event, the household in %s, are around its today', async (timezone, first) => {
  const app = await renderApp({ seed: household(timezone) })
  await app.navigate('/event/import')
  await typeLong(app, 'Text to read for events', 'Spring Concert on March 11, 2027 at 6:30 PM')
  await app.press('Find events in the text')
  await app.advance(1000)
  await app.press(/^Edit details of /)
  await app.press(/^Start date: /)
  const offered = Array.from(document.querySelectorAll('[aria-label]'), (el) => el.getAttribute('aria-label')!).filter((label) => /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, 20\d\d$/.test(label))
  expect(offered[0]).toBe(first)
  await app.press('Cancel')
  await app.advance(30_000)
})

/** The device is set to another zone while the app is away. */
async function travel(app: App, zone: string) {
  process.env.TZ = zone
  await wake(app, Date.now() + 60_000)
}

const VIEWS = ['Month view', 'Week view', 'Day view', 'Schedule view']
it.each(
  ['America/Denver', 'Pacific/Honolulu', 'America/St_Johns', 'Asia/Tokyo', 'Pacific/Kiritimati'].flatMap((zone) => VIEWS.map((view) => [zone, view]))
)('the device goes from New York to %s with the %s open: the day, the month and the week that were chosen stay', async (zone, view) => {
  const home = process.env.TZ
  const app = await renderApp({ seed: household('America/New_York') })
  try {
    await app.press(/^December 10, /)
    // Each view on something other than today: the months came by the arrows, whose Dates are the 1st at midnight.
    await app.press('Next month')
    await app.press('Next month')
    await app.press('Previous month')
    await app.press('Week view')
    await app.press('Next week')
    await app.press(view)
    const shown = () => ({
      month: view === 'Month view' ? month(app) : null,
      days: headed(),
      week: Array.from(document.querySelectorAll('[aria-label^="Open "]')).map((el) => el.getAttribute('aria-label')),
    })
    const before = shown()
    expect(before.days.length + before.week.length).toBeGreaterThan(0)
    await travel(app, zone)
    expect(shown()).toEqual(before)
    // Nothing was lost under the surface either: the other views, and the day a new event starts on.
    await app.press('Day view')
    expect(headed()).toEqual(['Thursday, December 10'])
    expect((await offered(app))[0]).toBe('Thu, Dec 10, 2026')
    await app.press('Month view')
    expect([month(app), headed()]).toEqual(['January 2027', ['Thursday, December 10']])
    await app.advance(30_000)
  } finally {
    process.env.TZ = home
  }
})

it('the device goes to Denver on the first of the month: today and its month stay', async () => {
  const home = process.env.TZ
  const app = await renderApp({ seed: household('America/New_York') })
  try {
    expect([month(app), headed()[0]]).toEqual(['December 2026', 'Tuesday, December 1 (today)'])
    await travel(app, 'America/Denver')
    expect([month(app), headed()[0]]).toEqual(['December 2026', 'Tuesday, December 1 (today)'])
    // A day tapped after it is the day that is written there.
    await app.press(/^December 24, /)
    expect([month(app), headed()]).toEqual(['December 2026', ['Thursday, December 24']])
    await app.advance(30_000)
  } finally {
    process.env.TZ = home
  }
})

it('the device’s own midnight moves nothing', async () => {
  const app = await renderApp({ seed: household('America/Denver'), now: '2026-12-01T23:30:00' })
  expect(headed()[0]).toBe('Tuesday, December 1 (today)')
  // 0:30 on the 2nd here, 22:30 on the 1st there.
  await wake(app, parseWallClock('2026-12-02T00:30:00', 'America/New_York').getTime())
  expect(headed()[0]).toBe('Tuesday, December 1 (today)')
  await app.advance(30_000)
})
