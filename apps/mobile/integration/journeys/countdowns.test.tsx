/**
 * Countdowns (#248), from the form to the calendar, the chore wall and the
 * screensaver. The events are made through the UI; the test reads their rows
 * from the database file. The clock starts at 09:00 on Tuesday, 1 December.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const HOUR = 3_600_000
const stored = (app: App) => app.db.all('SELECT title, countdown FROM events ORDER BY title')
/** What the band says, as VoiceOver reads it. */
const band = (app: App) => app.screen.getAllByLabel(/^Countdown: /).map((el) => el.getAttribute('aria-label')!.replace('Countdown: ', ''))

async function newEvent(app: App, title: string, opts: { start: string; end?: string; repeat?: string; countdown?: boolean }) {
  await app.press('Add to calendar')
  await app.answerAlert('New event')
  await app.type('Event title', title)
  await app.press('All day event')
  await app.press(/^Start date/)
  await app.press(`${opts.start}, 2026`)
  await app.press(/^End date/)
  await app.press(`${opts.end ?? opts.start}, 2026`)
  if (opts.repeat) {
    await app.press(/^Repeat: /)
    await app.press(`Repeat ${opts.repeat}`)
  }
  if (opts.countdown !== false) await app.press('Show countdown')
  await app.press('Save event')
  expect(app.screen.dialogs()).toEqual([])
}

it('an event marked in the form is counted down on the calendar, day by day, until it is over', async () => {
  const app = await renderApp({ seed: 'household' })
  expect(app.screen.queryByTestId('countdown-band')).toBeNull()
  await newEvent(app, 'Dentist', { start: 'Wed, Dec 2', countdown: false })
  expect(app.screen.queryByTestId('countdown-band')).toBeNull()
  await newEvent(app, 'Trip to the lake', { start: 'Thu, Dec 3', end: 'Fri, Dec 4' })
  expect(stored(app)).toEqual([
    { title: 'Dentist', countdown: 0 },
    { title: 'Trip to the lake', countdown: 1 },
  ])
  expect(app.db.all(`SELECT op FROM change_log WHERE table_name = 'events'`)).toEqual([{ op: 'I' }, { op: 'I' }])
  expect(band(app)).toEqual(['Trip to the lake, in 2 days'])

  // Nobody touches the wall iPad: it changes at each midnight.
  await app.advance(15 * HOUR + 1000)
  expect(band(app)).toEqual(['Trip to the lake, tomorrow'])
  await app.advance(24 * HOUR)
  expect(band(app)).toEqual(['Trip to the lake, today'])
  await app.advance(24 * HOUR)
  expect(band(app)).toEqual(['Trip to the lake, on now'])
  await app.advance(24 * HOUR)
  expect(app.screen.queryByTestId('countdown-band')).toBeNull()
})

it('a birthday counts to the next one; its band opens it, a deleted day is passed over, and the switch takes it away', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Birthday', { start: 'Sun, Dec 13', repeat: 'Yearly' })
  expect(band(app)).toEqual(['Birthday, in 12 days'])

  await app.press(/^Countdown: Birthday/)
  expect(app.route().pathname).toMatch(/^\/event\/.+~20261213T000000$/)
  await app.press('Edit event')
  await app.press('Delete event')
  await app.answerAlert('Delete')
  const sheet = app.natives.actionSheets.at(-1)!
  sheet.callback(0)
  await app.waitForIdle()
  expect(band(app)).toEqual(['Birthday, in 377 days'])

  await app.press(/^Countdown: Birthday/)
  await app.press('Edit event')
  expect(app.screen.getByLabel('Show countdown').getAttribute('aria-checked')).toBe('true')
  await app.press('Show countdown')
  await app.press('Save event')
  app.natives.actionSheets.at(-1)!.callback(2)
  await app.waitForIdle()
  expect(stored(app)).toEqual([{ title: 'Birthday', countdown: 0 }])
})

it('never names an event that the calendar hides: the member filter and a hidden meal category', async () => {
  const app = await renderApp({ seed: 'household' })
  const [{ id: hh }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const [bo] = app.db.all<{ id: string }>("SELECT id FROM members WHERE name = 'Bo'")
  const [mom] = app.db.all<{ id: string }>("SELECT id FROM members WHERE name = 'Mom'")
  // Household sync brings these; the form path has its own journeys.
  const repos = await app.repos()
  const add = (title: string, day: string, memberIds: string[]) =>
    repos.events.create({ household_id: hh, title, start_time: `${day}T09:00:00`, countdown: true, memberIds })
  await add('Surprise for Mom', '2026-12-05', [bo.id])
  await add('Conference', '2026-12-08', [mom.id])
  await add('Family day', '2026-12-12', [])
  const meal = await repos.meals.create({ household_id: hh, date: '2026-12-03', meal_type: 'dinner', title: 'Fondue' })
  const event = await repos.events.upsertForMeal(meal.id)
  await repos.events.update(event!.id, { countdown: true })
  await app.waitForIdle()
  expect(band(app)).toHaveLength(3)
  expect(band(app)[0]).toMatch(/Fondue, in 2 days/)

  await repos.households.update({ settings: { meal_plan: { categories: { dinner: { hidden: true } } } } })
  await app.waitForIdle()
  expect(band(app)).toEqual(['Surprise for Mom, in 4 days', 'Conference, in 7 days', 'Family day, in 11 days'])
  await app.press('Mom (you)')
  expect(band(app)).toEqual(['Conference, in 7 days', 'Family day, in 11 days'])
})

it('"Always show countdowns" adds them to the chore wall and the screensaver and survives a restart', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Holiday', { start: 'Fri, Dec 25' })
  await app.press('Tasks tab')
  await app.press('Wall display')
  expect(app.screen.queryByTestId('countdown-band')).toBeNull()
  await app.press('Exit wall display')

  await app.navigate('/settings/appearance')
  await app.press('Always show countdowns')
  expect(app.db.all(`SELECT value FROM kv WHERE key = 'countdowns.always'`)).toEqual([{ value: '1' }])
  await app.relaunch()
  await app.press('Tasks tab')
  expect(app.screen.queryByTestId('countdown-band')).toBeNull()
  await app.press('Wall display')
  expect(band(app)).toEqual(['Holiday, in 24 days'])
  await app.press(/^Countdown: Holiday/)
  expect(app.route().pathname).toMatch(/^\/event\//)

  await app.navigate('/settings/screensaver')
  await app.press('Preview screensaver')
  expect(app.screen.getByTestId('screensaver-countdown').textContent).toBe('Holiday in 24 days')
  expect(app.screen.getByTestId('screensaver-overlay').getAttribute('aria-label')).toMatch(/^Screensaver\. .+\. Holiday in 24 days$/)
})
