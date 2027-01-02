/**
 * Taps in the week view (#546), through the real calendar screen. The clock starts at 09:00 on Tuesday,
 * 1 December 2026, so the week shown is November 29 to December 5.
 */
import { act } from 'react'
import { expect, it } from 'vitest'
import { accessibilityTap, layout } from '../../components/testing/rn-dom-mock'
import { renderApp, type App } from '../harness/app'

const slot = (day: string, hour: string) => new RegExp(`^Create event on ${day} at ${hour.replace(' ', '(:00)? ')}$`)
const OFFER = /^New event on /
const offer = (app: App) => app.screen.queryByLabel(OFFER)?.getAttribute('aria-label') ?? null
const field = (app: App, name: string) => app.screen.getByLabel(new RegExp(`^${name}: `)).getAttribute('aria-label')!.slice(name.length + 2)
const form = (app: App) => [field(app, 'Start date'), field(app, 'Start time'), field(app, 'End date'), field(app, 'End time')]
const selected = (app: App) =>
  app.screen
    .getAllByLabel(/^Open (Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, /)
    .filter((el) => el.getAttribute('aria-selected') === 'true')
    .map((el) => el.getAttribute('aria-label'))
const range = (app: App) => app.screen.getByText(/^\w{3} \d+ - \w{3} \d+, \d{4}$/).textContent

async function weekApp(device: 'ipad' | 'iphone' = 'ipad') {
  const app = await renderApp({ seed: 'household', device })
  await app.press('Week view')
  return app
}

it.each(['ipad', 'iphone'] as const)('%s: a tap on a slot offers a new event there; a tap on the offer opens the form on that day and hour', async (device) => {
  const app = await weekApp(device)
  await app.press(slot('Thu 3', '2 PM'))
  expect(app.screen.dialogs()).toEqual([])
  expect([offer(app), selected(app)]).toEqual(['New event on Thursday, December 3 at 2 PM', ['Open Thursday, December 3']])

  // Another slot moves the offer and the selection.
  await app.press(slot('Fri 4', '4 PM'))
  expect([offer(app), selected(app)]).toEqual(['New event on Friday, December 4 at 4 PM', ['Open Friday, December 4']])

  await app.press(OFFER)
  expect(form(app)).toEqual(['Fri, Dec 4, 2026', '4:00 PM', 'Fri, Dec 4, 2026', '5:00 PM'])
  await app.type('Event title', 'Choir')
  await app.press('Save event')
  expect(app.db.get('SELECT start_time, end_time FROM events WHERE title = ?', 'Choir')).toEqual({
    start_time: '2026-12-04T16:00:00',
    end_time: '2026-12-04T17:00:00',
  })
  // The offer went when the form opened; the day stays selected.
  expect([offer(app), selected(app)]).toEqual([null, ['Open Friday, December 4']])
})

it.each(['Week view', 'Day view'])('%s opens at the current hour once it is laid out, and Today goes back to it', async (view) => {
  const app = await renderApp({ seed: 'household', device: 'ipad' })
  await app.press(view)
  type Grid = HTMLElement & { __onScrollBeginDrag?: () => void; __onContentSizeChange?: (w: number, h: number) => void }
  const grid = Array.from(document.querySelectorAll<Grid>('div')).find((el) => el.__onScrollBeginDrag)!
  const scrolls = () => app.natives.scrolls.map((c) => c.args[0])
  app.natives.scrolls.length = 0
  act(() => {
    layout(grid, 700, 800)
    grid.__onContentSizeChange?.(700, 1440)
  })
  expect(scrolls()).toEqual([{ y: 440, animated: false }])
  await app.press('Jump to today')
  expect(scrolls()).toEqual([{ y: 440, animated: false }, { y: 440, animated: false }])
})

it('a new event at 11 PM ends at midnight of the next day', async () => {
  const app = await weekApp()
  await app.press(slot('Thu 3', '11 PM'))
  await app.press(OFFER)
  expect(form(app)).toEqual(['Thu, Dec 3, 2026', '11:00 PM', 'Fri, Dec 4, 2026', '12:00 AM'])
  await app.type('Event title', 'Late')
  await app.press('Save event')
  expect(app.db.get('SELECT start_time, end_time FROM events WHERE title = ?', 'Late')).toEqual({
    start_time: '2026-12-03T23:00:00',
    end_time: '2026-12-04T00:00:00',
  })
})

it('the plus button uses the day selected in the week view', async () => {
  const app = await weekApp('iphone')
  await app.press(slot('Thu 3', '2 PM'))
  await app.press('Add to calendar')
  await app.answerAlert('New event')
  expect(field(app, 'Start date')).toBe('Thu, Dec 3, 2026')
  await app.press('Cancel')
  // The form opened, so the offer is gone.
  expect([offer(app), selected(app)]).toEqual([null, ['Open Thursday, December 3']])
})

it('the offer goes with the week, the view, an opened event and Today', async () => {
  const app = await weekApp()
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  // Standing for an event made elsewhere.
  const event = await repos.events.create({ household_id, title: 'Choir', start_time: '2026-12-02T10:00:00', end_time: '2026-12-02T11:00:00', memberIds: [] })
  await app.waitForIdle()
  const put = async () => {
    await app.press(slot('Thu 3', '2 PM'))
    expect(offer(app)).not.toBeNull()
  }

  await put()
  await app.press('Next week')
  await app.press('Previous week')
  expect(offer(app)).toBeNull()

  await put()
  await app.press('Month view')
  await app.press('Week view')
  expect(offer(app)).toBeNull()

  await put()
  await app.press('Jump to today')
  expect([offer(app), selected(app)]).toEqual([null, ['Open Tuesday, December 1']])

  await put()
  await app.press(/^Choir, /)
  expect(app.route().pathname).toBe(`/event/${event.id}`)
  await act(async () => void (await import('expo-router')).router.back())
  await app.waitForIdle()
  expect(offer(app)).toBeNull()
  await app.advance(30_000)
})

it('VoiceOver: one activation of a slot opens the form', async () => {
  const app = await weekApp()
  await act(async () => accessibilityTap(app.screen.getByLabel(slot('Thu 3', '2 PM'))))
  await app.waitForIdle()
  expect(form(app)).toEqual(['Thu, Dec 3, 2026', '2:00 PM', 'Thu, Dec 3, 2026', '3:00 PM'])
  await app.press('Cancel')
  expect(offer(app)).toBeNull()
})

it.each(['ipad', 'iphone'] as const)('%s: a tap on a day heading opens the day, and "Back to week" returns', async (device) => {
  const app = await weekApp(device)
  await app.press('Open Thursday, December 3')
  expect(app.screen.getByText('Thursday, December 3')).toBeTruthy()

  // A second quick tap lands on the day view just opened: no form.
  await app.press(/^Create event at 2(:00)? PM$/)
  expect(app.screen.dialogs()).toEqual([])
  await app.advance(400)

  await app.press('Back to week')
  expect([range(app), selected(app)]).toEqual(['Nov 29 - Dec 5, 2026', ['Open Thursday, December 3']])
  expect(app.screen.queryByLabel(/^Back to /)).toBeNull()

  // Back goes to the week of the day then shown.
  await app.press('Open Saturday, December 5')
  await app.press('Next day')
  await app.press('Back to week')
  expect([range(app), selected(app)]).toEqual(['Dec 6 - Dec 12, 2026', ['Open Sunday, December 6']])

  // A view tab clears the way back.
  await app.press('Open Monday, December 7')
  await app.press('Day view')
  expect(app.screen.queryByLabel(/^Back to /)).toBeNull()
  await app.advance(30_000)
})

it('a tap on the empty part of the all-day row selects the day', async () => {
  const app = await weekApp()
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  // Standing for an event made elsewhere: the row shows only in a week that has an all-day event.
  await repos.events.create({ household_id, title: 'Fair', start_time: '2026-12-02T00:00:00', end_time: '2026-12-02T23:59:59', all_day: true, memberIds: [] })
  await app.waitForIdle()
  await app.press(slot('Thu 3', '2 PM'))
  // Friday, the sixth column of a week from Sunday.
  await app.press(app.screen.getByTestId('select-all-day-5'))
  expect([offer(app), selected(app)]).toEqual([null, ['Open Friday, December 4']])
  await app.advance(30_000)
})
