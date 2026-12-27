/**
 * The event form's end when the start time, the end time or All Day changes, with an hour that ran past midnight
 * (#482). The clock starts on Tuesday, 1 December.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const LATE = '2026-12-01T23:10:00'

const field = (app: App, name: string) => app.screen.getByLabel(new RegExp(`^${name}: `)).getAttribute('aria-label')!.slice(name.length + 2)
const end = (app: App) => [field(app, 'End date'), field(app, 'End time')]
const stored = (app: App, title: string) => app.db.get('SELECT start_time, end_time FROM events WHERE title = ?', title)

async function newEvent(app: App, title: string, day?: RegExp) {
  if (day) await app.press(day)
  await app.press('Add to calendar')
  await app.answerAlert('New event')
  await app.type('Event title', title)
}
async function pick(app: App, which: 'Start' | 'End', time: string) {
  await app.press(new RegExp(`^${which} time: `))
  await app.press(`${which} at ${time}`)
}
async function pickDate(app: App, which: 'Start' | 'End', date: string) {
  await app.press(new RegExp(`^${which} date: `))
  await app.press(date)
}
/** An event already saved, opened for editing. */
async function edit(app: App, title: string, start_time: string, end_time: string) {
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  const event = await repos.events.create({ household_id, title, start_time, end_time, memberIds: [] })
  await app.waitForIdle()
  await app.navigate(`/event/${event.id}`)
  await app.press('Edit event')
}

it.each([
  ['another day', /^December 10, /, 'Thu, Dec 10, 2026', '2026-12-10'],
  ['today', undefined, 'Tue, Dec 1, 2026', '2026-12-01'],
] as const)('late in the evening, %s: the start moved to the morning ends the same day', async (_name, day, shown, key) => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Dentist', day)
  await pick(app, 'Start', '9:00 AM')
  expect(end(app)).toEqual([shown, '10:00 AM'])
  await app.press('Save event')
  expect(stored(app, 'Dentist')).toEqual({ start_time: `${key}T09:00:00`, end_time: `${key}T10:00:00` })
})

it('late in the evening, a later start that still runs past midnight ends on the next day', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Late', /^December 10, /)
  await pick(app, 'Start', '11:45 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '12:45 AM'])
})

it.each([
  ['another day', /^December 10, /, '2026-12-10'],
  ['today', undefined, '2026-12-01'],
] as const)('late in the evening, %s: All Day is one day, and switching it off brings the hour back', async (_name, day, key) => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Birthday', day)
  const late = end(app)
  expect(late[1]).toBe('12:10 AM')
  await app.press('All day event')
  await app.press('All day event')
  expect(end(app)).toEqual(late)
  await app.press('All day event')
  await app.press('Save event')
  expect(stored(app, 'Birthday')).toEqual({ start_time: `${key}T00:00:00`, end_time: `${key}T23:59:59` })
})

it('late in the evening, an end time picked after the start is on the start day', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Call', /^December 10, /)
  await pick(app, 'End', '11:45 PM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '11:45 PM'])
  await app.press('Save event')
  expect(stored(app, 'Call')).toEqual({ start_time: '2026-12-10T23:10:00', end_time: '2026-12-10T23:45:00' })
})

it('an overnight event keeps its length when the start moves, and ends the same day once it no longer runs over', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Night', /^December 10, /)
  await pick(app, 'Start', '10:00 PM')
  await pick(app, 'End', '6:00 AM')
  await pick(app, 'Start', '9:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '5:00 AM'])
  await pick(app, 'Start', '9:00 AM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '5:00 PM'])
})

it('an end the person put on a later day stays through a change of the start and All Day', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Camp', /^December 10, /)
  await pickDate(app, 'End', 'Sat, Dec 12, 2026')
  await pick(app, 'Start', '2:00 PM')
  expect(end(app)).toEqual(['Sat, Dec 12, 2026', '3:00 PM'])
  // The hour would run past midnight: the end on the 12th is left as it is.
  await pick(app, 'Start', '11:30 PM')
  expect(end(app)).toEqual(['Sat, Dec 12, 2026', '3:00 PM'])
  await app.press('All day event')
  await app.press('All day event')
  expect(end(app)).toEqual(['Sat, Dec 12, 2026', '3:00 PM'])
})

it('two days picked on the late-evening form stay two days as All Day', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Fair', /^December 10, /)
  await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  await app.press('All day event')
  await app.press('Save event')
  expect(stored(app, 'Fair')).toEqual({ start_time: '2026-12-10T00:00:00', end_time: '2026-12-11T23:59:59' })
})

it('editing an overnight event: the length is kept, and All Day and a picked end time leave the date alone', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Shift', '2026-12-10T22:00:00', '2026-12-11T06:00:00')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Fri, Dec 11, 2026')
  await app.press('All day event')
  await pick(app, 'End', '11:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '11:00 PM'])
  await pick(app, 'End', '6:00 AM')
  await pick(app, 'Start', '9:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '5:00 AM'])
  await app.press('Save event')
  expect(stored(app, 'Shift')).toEqual({ start_time: '2026-12-10T21:00:00', end_time: '2026-12-11T05:00:00' })
})

it.each([
  // [the end as saved, the end after the start moves from 9:00 AM or 5:00 PM]
  ['2026-12-12T10:00:00', '2026-12-10T09:00:00', '2:00 PM', '2026-12-12T15:00:00'],
  ['2026-12-12T11:00:00', '2026-12-10T17:00:00', '6:00 PM', '2026-12-12T11:00:00'],
])('editing an event over several days (to %s from %s): its end stays on its day', async (to, from, start, after) => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Trip', from, to)
  await app.press('Save event')
  expect(stored(app, 'Trip')).toEqual({ start_time: from, end_time: to })
  await app.press('Edit event')
  await pick(app, 'Start', start)
  await app.press('Save event')
  expect(stored(app, 'Trip')).toMatchObject({ end_time: after })
})

it('an ordinary hour switched to All Day and back stays on its day', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Choir', /^December 10, /)
  await app.press('All day event')
  await app.press('All day event')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '10:00 AM'])
})

it('an end picked on the next day, more than a day on: the start and the end time move without bringing it back', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Sleepover', /^December 10, /)
  await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  await pick(app, 'End', '11:00 AM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '11:00 AM'])
  await pick(app, 'Start', '11:30 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '11:00 AM'])
})

it('late in the evening, an end time before the start stays on the next day, and one two days on stays there', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Night', /^December 10, /)
  await pick(app, 'End', '1:00 AM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '1:00 AM'])
  await pickDate(app, 'End', 'Sat, Dec 12, 2026')
  await pick(app, 'End', '11:45 PM')
  expect(end(app)).toEqual(['Sat, Dec 12, 2026', '11:45 PM'])
})

it('late in the evening, the start date moved while All Day: the days it then covers are kept', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Visit', /^December 10, /)
  await app.press('All day event')
  // The 10th alone; moving the start to the 9th makes it two days, which switching off keeps.
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  await app.press('All day event')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '12:10 AM'])
  // Two days not picked with the end date are still two days as All Day.
  await pickDate(app, 'Start', 'Tue, Dec 8, 2026')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Thu, Dec 10, 2026')
})

it('late in the evening, an end date picked on the start day stays there as All Day', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Stars', /^December 10, /)
  await pickDate(app, 'End', 'Thu, Dec 10, 2026')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Thu, Dec 10, 2026')
})
