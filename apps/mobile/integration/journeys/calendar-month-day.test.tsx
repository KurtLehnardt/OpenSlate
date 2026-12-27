/**
 * Opening a day from the month and going back (#480), through the real calendar screen. The clock starts at
 * 09:00 on Tuesday, 1 December.
 */
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { accessibilityAction } from '../../components/testing/rn-dom-mock'
import { renderApp, type App } from '../harness/app'

const HOUR = 3_600_000
const DAY_HEADING = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, (December|January) \d+$/

const cell = (app: App, month: string, n: number) => app.screen.getByLabel(new RegExp(`^${month} ${n}, `))
const day = (app: App) => app.screen.getByText(DAY_HEADING).textContent
/** The month on screen, or null when the month grid is not shown. */
const month = (app: App) => app.screen.queryByText(/^(November|December|January) 20\d\d$/)?.textContent ?? null
const back = (app: App) => app.screen.queryByLabel(/^Back to /)?.getAttribute('aria-label') ?? null
/** A chosen day's number has a weight of its own. */
const chosen = (app: App, name: string, n: number) =>
  (JSON.parse(cell(app, name, n).firstElementChild!.getAttribute('data-style')!) as { fontWeight: string }).fontWeight === '700'

async function doubleTap(app: App, name: string, n: number) {
  await app.press(new RegExp(`^${name} ${n}, `))
  await app.press(new RegExp(`^${name} ${n}, `))
}

it.each(['ipad', 'iphone'] as const)('%s: tap selects, double tap opens the day, the back button returns to the month', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  expect([month(app), back(app)]).toEqual(['December 2026', null])

  // One tap selects; a later one on the same day, and quick ones on two days, only select.
  await app.press(/^December 10, /)
  expect(chosen(app, 'December', 10)).toBe(true)
  await app.advance(1000)
  await app.press(/^December 10, /)
  await app.press(/^December 11, /)
  expect([month(app), back(app), chosen(app, 'December', 11)]).toEqual(['December 2026', null, true])

  await doubleTap(app, 'December', 10)
  expect([month(app), day(app), back(app)]).toEqual([null, 'Thursday, December 10', 'Back to December'])
  // The switcher's row comes after the button and covers its slot: it must let the touch through.
  expect(app.screen.getByLabel('Back to December').nextElementSibling!.getAttribute('data-pointer-events')).toBe('box-none')
  // Opening a day only views it: nothing asks for a PIN.
  expect(app.screen.dialogs()).toEqual([])

  await app.press('Back to December')
  expect([month(app), back(app), chosen(app, 'December', 10)]).toEqual(['December 2026', null, true])
  // The wait above let the neighbouring months be read ahead: let the watch over that end.
  await app.advance(10_000)
})

it.each(['ipad', 'iphone'] as const)('%s: after moving to other days, back goes to the month of the day now shown', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  await doubleTap(app, 'December', 31)
  await app.press('Next day')
  expect([day(app), back(app)]).toEqual(['Friday, January 1', 'Back to January'])
  await app.press('Back to January')
  expect([month(app), chosen(app, 'January', 1)]).toEqual(['January 2027', true])

  // And into the month before; the days of other months are not drawn in the grid.
  expect(app.screen.queryByLabel(/^December 31, /)).toBeNull()
  await doubleTap(app, 'January', 1)
  await app.press('Previous day')
  await app.press('Back to December')
  expect([month(app), chosen(app, 'December', 31)]).toEqual(['December 2026', true])

  await doubleTap(app, 'December', 31)
  await app.press('Jump to today')
  await app.press('Back to December')
  expect([month(app), chosen(app, 'December', 1)]).toEqual(['December 2026', true])
})

it('the view tabs clear the back button; leaving the calendar tab keeps it', async () => {
  const app = await renderApp({ seed: 'household' })
  await doubleTap(app, 'December', 10)
  await app.press('Tasks tab')
  await app.press('Calendar tab')
  expect([day(app), back(app)]).toEqual(['Thursday, December 10', 'Back to December'])

  for (const tab of ['Day view', 'Week view', 'Schedule view', 'Month view']) {
    await app.press(tab)
    expect(back(app)).toBeNull()
    await app.press('Day view')
    expect(back(app)).toBeNull()
    await app.press('Month view')
    await doubleTap(app, 'December', 10)
    expect(back(app)).toBe('Back to December')
  }
})

it('a third quick tap lands on the day view and opens no form', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone' })
  const hour = /^Create event at 2(:00)? PM$/
  await doubleTap(app, 'December', 10)
  await app.press(hour)
  expect(app.screen.dialogs()).toEqual([])
  // Just after that, the hour is an ordinary one again.
  await app.advance(400)
  await app.press(hour)
  expect(app.screen.getByLabel(/^Start date: /).getAttribute('aria-label')).toBe('Start date: Thu, Dec 10, 2026')
  await app.press('Cancel')
})

it('a third quick tap that lands on an event of the day view does not open it', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone' })
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  const event = await repos.events.create({ household_id, title: 'Choir', start_time: '2026-12-10T14:00:00', end_time: '2026-12-10T15:00:00', memberIds: [] })
  await app.waitForIdle()
  await doubleTap(app, 'December', 10)
  await app.press(/^Choir, /)
  expect(app.route().pathname).toBe('/calendar')
  // Just after that, a tap opens it.
  await app.advance(400)
  await app.press(/^Choir, /)
  expect(app.route().pathname).toBe(`/event/${event.id}`)
  await app.advance(30_000)
})

it('a midnight passes while an opened day is on screen', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone', now: '2026-12-31T23:00:00' })
  await doubleTap(app, 'December', 31)
  await app.advance(2 * HOUR)
  expect([day(app), back(app)]).toEqual(['Friday, January 1', 'Back to January'])
  await app.press('Back to January')
  expect([month(app), chosen(app, 'January', 1)]).toEqual(['January 2027', true])
})

it('VoiceOver: "Open day" opens the day and focus goes to the back button', async () => {
  const app = await renderApp({ seed: 'household' })
  const rn = await import('react-native')
  const focus = vi.spyOn(rn.AccessibilityInfo, 'setAccessibilityFocus')
  await act(async () => accessibilityAction(cell(app, 'December', 10), 'openDay'))
  await app.waitForIdle()
  expect([day(app), back(app)]).toEqual(['Thursday, December 10', 'Back to December'])
  await app.advance(200)
  expect(focus).toHaveBeenCalledTimes(1)
})
