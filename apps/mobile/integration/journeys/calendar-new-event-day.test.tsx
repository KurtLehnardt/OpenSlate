/**
 * The plus button makes the new event on the day selected in the calendar (#482), not on today. The time is the
 * form's own, as before. The clock starts on Tuesday, 1 December.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const HOUR = 3_600_000

async function plus(app: App) {
  await app.press('Add to calendar')
  await app.answerAlert('New event')
}
const field = (app: App, name: string) => app.screen.getByLabel(new RegExp(`^${name}: `)).getAttribute('aria-label')!.slice(name.length + 2)

/** The dates and times the form starts with; the form is closed again. */
async function offered(app: App) {
  await plus(app)
  const form = [field(app, 'Start date'), field(app, 'Start time'), field(app, 'End date'), field(app, 'End time')]
  await app.press('Cancel')
  return form
}
const startDate = async (app: App) => (await offered(app))[0]

/** Make an event with the form as it opens, and read what was stored. */
async function save(app: App, title: string) {
  await plus(app)
  await app.type('Event title', title)
  await app.press('Save event')
  return app.db.get('SELECT start_time, end_time FROM events WHERE title = ?', title)
}

async function doubleTap(app: App, day: RegExp) {
  await app.press(day)
  await app.press(day)
}

it.each(['ipad', 'iphone'] as const)('%s: month view: the plus button uses the tapped day, at the usual time', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  await app.press(/^December 10, /)
  expect(await offered(app)).toEqual(['Thu, Dec 10, 2026', '9:00 AM', 'Thu, Dec 10, 2026', '10:00 AM'])
  // The next form takes the day tapped since.
  await app.press(/^December 11, /)
  expect(await save(app, 'Choir')).toEqual({ start_time: '2026-12-11T09:00:00', end_time: '2026-12-11T10:00:00' })
  // Today selected: as before.
  await app.press(/^December 1, /)
  expect(await offered(app)).toEqual(['Tue, Dec 1, 2026', '9:00 AM', 'Tue, Dec 1, 2026', '10:00 AM'])
})

it('every view uses the selected day: a day opened by double tap, after moving days, week and schedule', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone' })
  await doubleTap(app, /^December 10, /)
  expect(await startDate(app)).toBe('Thu, Dec 10, 2026')
  await app.press('Next day')
  await app.press('Next day')
  expect(await startDate(app)).toBe('Sat, Dec 12, 2026')
  await app.press('Schedule view')
  expect(await startDate(app)).toBe('Sat, Dec 12, 2026')
  await app.press('Week view')
  expect(await startDate(app)).toBe('Sat, Dec 12, 2026')
  // The week view has no selection of its own: the day picked before stays, whatever week is shown.
  await app.press('Next week')
  expect(await startDate(app)).toBe('Sat, Dec 12, 2026')
  await app.press('Jump to today')
  expect(await startDate(app)).toBe('Tue, Dec 1, 2026')
  await app.advance(10_000)
})

it('over a month border: the last day of December, and the day after it in January', async () => {
  const app = await renderApp({ seed: 'household', now: '2026-12-01T23:30:00' })
  await doubleTap(app, /^December 31, /)
  // Late in the evening the hour runs past midnight: the start stays on the day, the end is on the next.
  expect(await offered(app)).toEqual(['Thu, Dec 31, 2026', '11:30 PM', 'Fri, Jan 1, 2027', '12:30 AM'])
  expect(await save(app, 'Fireworks')).toEqual({ start_time: '2026-12-31T23:30:00', end_time: '2027-01-01T00:30:00' })
  await app.press('Next day')
  expect(await startDate(app)).toBe('Fri, Jan 1, 2027')
})

it('just before midnight the time rounds to 12:00 AM, on the selected day', async () => {
  const app = await renderApp({ seed: 'household', now: '2026-12-01T23:58:00' })
  await app.press(/^December 10, /)
  expect(await save(app, 'Early')).toEqual({ start_time: '2026-12-10T00:00:00', end_time: '2026-12-10T01:00:00' })
})

it('late in the evening with today selected the form is as before', async () => {
  const app = await renderApp({ seed: 'household', now: '2026-12-01T23:30:00' })
  expect(await offered(app)).toEqual(['Tue, Dec 1, 2026', '11:30 PM', 'Tue, Dec 1, 2026', '12:30 AM'])
})

it('after midnight a today nobody chose is the new day', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.advance(16 * HOUR)
  expect(await startDate(app)).toBe('Wed, Dec 2, 2026')
})

it('a household in another time zone than the device: the event is on the day tapped', async () => {
  const app = await renderApp({ seed: 'household' })
  const repos = await app.repos()
  // Five hours behind this device: the device's midnight of the 10th is still the 9th there.
  await repos.households.update({ timezone: 'Pacific/Honolulu' })
  await app.waitForIdle()
  await app.press(/^December 10, /)
  expect(await save(app, 'Luau')).toEqual({ start_time: '2026-12-10T09:00:00', end_time: '2026-12-10T10:00:00' })
})
