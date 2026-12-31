/** Settings > Alexa on the real screens (issue #554, docs/specs/smart-home.md, 10.4): one choice, and both sides see the events. */
import { expect, it } from 'vitest'
import { withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'

const kv = (app: App, key: string) => app.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value
const chosen = (app: App) => ['OpenSlate (this device)', 'Work, iCloud'].filter((l) => app.screen.getByLabel(l).getAttribute('aria-selected') === 'true')
async function addEvent(app: App, title: string) {
  await app.navigate('/calendar')
  await app.press('Add to calendar')
  await app.answerAlert('New event')
  await app.type('Event title', title)
  await app.press('Save event')
}
const inWork = (app: App) => app.natives.calendar.events.filter((e) => e.calendarId === 'ek-work').map((e) => e.title)
const inOpenSlate = (app: App) => app.db.all<{ title: string }>('SELECT title FROM events').map((e) => e.title)

it('nothing goes to the calendar before the choice, new events do after it, and none after going back to OpenSlate', async () => {
  const app = await renderApp({ seed: 'household', natives: withDeviceCalendar })
  await addEvent(app, 'Before')
  expect([inWork(app), inOpenSlate(app)]).toEqual([['Dentist'], ['Before']])

  await app.navigate('/settings/alexa')
  expect(chosen(app)).toEqual(['OpenSlate (this device)'])
  await app.press('Work, iCloud')
  expect(chosen(app)).toEqual(['Work, iCloud'])
  expect([kv(app, 'calendar.device.selected'), kv(app, 'calendar.device.target')]).toEqual(['["ek-work"]', 'ek-work'])
  await addEvent(app, 'For Alexa')
  expect([inWork(app), inOpenSlate(app)]).toEqual([['Dentist', 'For Alexa'], ['Before']])

  await app.navigate('/settings/alexa')
  await app.press('OpenSlate (this device)')
  // What is in the calendar already stays on the screen.
  expect([kv(app, 'calendar.device.selected'), kv(app, 'calendar.device.target')]).toEqual(['["ek-work"]', 'local'])
  await addEvent(app, 'After')
  expect([inWork(app), inOpenSlate(app).sort()]).toEqual([['Dentist', 'For Alexa'], ['After', 'Before']])
})

it('going back to OpenSlate holds also when the calendar was read-only at that moment', async () => {
  const app = await renderApp({ seed: 'household', natives: withDeviceCalendar })
  await app.navigate('/settings/alexa')
  await app.press('Work, iCloud')

  app.natives.calendar.calendars[0].allowsModifications = false
  await app.relaunch()
  await app.navigate('/settings/alexa')
  await app.press('OpenSlate (this device)')
  expect(kv(app, 'calendar.device.target')).toBe('local')

  app.natives.calendar.calendars[0].allowsModifications = true
  await app.relaunch()
  await addEvent(app, 'After')
  expect([inWork(app), inOpenSlate(app)]).toEqual([['Dentist'], ['After']])
})
