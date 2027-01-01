/**
 * The screens a widget's link can open in an app that was not running (issue #253, docs/specs/widgets.md 5): each one
 * must have a way out, although nothing is behind it. Today is Tuesday, 1 December 2026.
 */
import { expect, it } from 'vitest'
import { DEVICE_REF, ICS_EVENT_KEY, ID, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'

const eventLink = (id: string) => `/event/${encodeURIComponent(id)}`
const externalLink = (key: string) => `/event/external?key=${encodeURIComponent(key)}`

const start = () => renderApp({ seed: seedEverything, natives: withDeviceCalendar })

/** The header's Back button: where it leads, and the hint VoiceOver reads for it. */
const back = (app: App) => app.screen.queryByLabel('Back')

/** A start through `link` shows `title`; its Back button leads to the calendar. */
async function opensAndLeaves(app: App, link: string, title: string) {
  await app.relaunch(link)
  expect(app.screen.has(title), title).toBe(true)
  expect(back(app), `${link}: a Back button`).not.toBeNull()
  await app.press('Back')
  expect(app.route().pathname).toBe('/calendar')
}

it('an event, of the app, of the iPad calendar or of a subscription, opened by a link has a way back', async () => {
  const app = await start()
  await opensAndLeaves(app, eventLink(ID.event), 'Soccer')
  await opensAndLeaves(app, eventLink(DEVICE_REF), 'Dentist')
  await opensAndLeaves(app, externalLink(ICS_EVENT_KEY), 'Book fair')
})

it('the views of an event that is not there lead to the calendar', async () => {
  const app = await start()
  for (const [link, words] of [
    [eventLink('no-such-event'), 'Event not found'],
    [externalLink('ics:ics-school:gone@example.test:2026-12-03T18:00:00.000Z'), 'This event is no longer available. Open it from the calendar again.'],
  ]) {
    await app.relaunch(link)
    expect(app.screen.has(words), words).toBe(true)
    expect(back(app), `${link}: a Back button`).not.toBeNull()
    await app.press('Go back')
    expect(app.route().pathname, link).toBe('/calendar')
  }
})

// Delete and save of an event of the iPad's calendar: components/events/event-delete-pin.test.tsx (this harness's
// calendar cannot change one).
it('deleting an event opened by a link ends on the calendar', async () => {
  const app = await start()
  await app.relaunch(eventLink(ID.event))
  await app.press('Edit event')
  // Cancel closes the sheet only.
  await app.press('Cancel')
  expect(app.route().pathname).not.toBe('/calendar')
  await app.press('Edit event')
  await app.press('Delete event')
  await app.answerAlert('Delete')
  expect(app.db.all('SELECT id FROM events WHERE id = ?', ID.event)).toEqual([])
  expect(app.route().pathname).toBe('/calendar')
})

it('on a device that starts on Today, Back leads there', async () => {
  const app = await renderApp({ seed: seedEverything, start: 'default' })
  await app.relaunch()
  const home = app.route().pathname
  expect(home).toBe('/today')
  await app.relaunch(eventLink(ID.event))
  await app.press('Back')
  expect(app.route().pathname).toBe(home)
})

it('an event opened in the running app is left as before, by the stack back button', async () => {
  const app = await start()
  await app.navigate(eventLink(ID.event))
  expect(app.screen.getAllByLabel('Back')).toHaveLength(1)
  expect(back(app)?.getAttribute('aria-description') ?? null).toBeNull()
  await app.press('Edit event')
  await app.press('Delete event')
  await app.answerAlert('Delete')
  expect(app.route().pathname).toBe('/calendar')
})

it('the other screens a widget opens have their own way on', async () => {
  const app = await start()
  await app.relaunch('/calendar?day=2026-12-03')
  expect(app.screen.queryByLabel('Lists tab')).not.toBeNull()
  await app.relaunch('/(tabs)/meals?week=2026-12-14')
  expect(app.screen.queryByLabel('Lists tab')).not.toBeNull()
  expect(app.route().params.week).toBeUndefined()
  // The chore wall the chore widget will open (lib/today/chores.ts choreWallHref): its Exit leaves it.
  await app.relaunch(`/(tabs)/tasks?wall=1&member=${ID.bo}&from=today`)
  await app.press('Exit wall display')
  expect(app.screen.queryByLabel('Exit wall display')).toBeNull()
  expect(app.screen.queryByLabel('Lists tab')).not.toBeNull()
})
