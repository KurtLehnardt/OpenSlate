/**
 * The event form's end when the start date, the start time, the end time or All Day changes, with an hour that ran past
 * midnight (#482), and with a repeating event (#488). The clock starts on Tuesday, 1 December.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { typeLong } from '../harness/long-text'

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

it('editing an overnight event: All Day leaves the date alone, a later end time brings it back, the length is kept', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Shift', '2026-12-10T22:00:00', '2026-12-11T06:00:00')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Fri, Dec 11, 2026')
  await app.press('All day event')
  await pick(app, 'End', '11:00 PM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '11:00 PM'])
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

it('late in the evening, the start date moved while All Day: one day stays one day, and switching off restores the hour', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Visit', /^December 10, /)
  await app.press('All day event')
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  expect(field(app, 'End date')).toBe('Wed, Dec 9, 2026')
  await app.press('All day event')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '12:10 AM'])
})

it('late in the evening, an end date picked on the start day stays there as All Day', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Stars', /^December 10, /)
  await pickDate(app, 'End', 'Thu, Dec 10, 2026')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Thu, Dec 10, 2026')
})

/** The import screen's editor on the one event found in `text`: a new event, with no id yet. */
async function editImported(app: App, text: string) {
  await app.press('Add to calendar')
  await app.answerAlert('Import events')
  await typeLong(app, 'Text to read for events', text)
  await app.press('Find events in the text')
  await app.press(/^Edit /)
}
/** Save the editor, add the event, and read what was stored. */
async function addImported(app: App, title: string) {
  await app.press('Save event')
  await app.press(/^Add 1 event$/)
  return stored(app, title)
}

it('an imported all-day event given a start time lasts an hour', async () => {
  const app = await renderApp({ seed: 'household' })
  await editImported(app, 'Dec 18 Picture Day')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Fri, Dec 18, 2026')
  await pick(app, 'Start', '2:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 18, 2026', '3:00 PM'])
  await pick(app, 'Start', '4:00 PM')
  expect(await addImported(app, 'Picture Day')).toEqual({ start_time: '2026-12-18T16:00:00', end_time: '2026-12-18T17:00:00' })
  await app.advance(30_000)
})

it('an imported two-day event keeps its second day through All Day and an end time', async () => {
  const app = await renderApp({ seed: 'household' })
  await editImported(app, 'Dec 18 - Dec 19 Book Fair')
  for (let i = 0; i < 4; i++) await app.press('All day event')
  expect(field(app, 'End date')).toBe('Sat, Dec 19, 2026')
  await app.press('All day event')
  await pick(app, 'End', '5:00 PM')
  await pick(app, 'End', '6:00 PM')
  expect(end(app)).toEqual(['Sat, Dec 19, 2026', '6:00 PM'])
  await app.press('All day event')
  expect(await addImported(app, 'Book Fair')).toEqual({ start_time: '2026-12-18T00:00:00', end_time: '2026-12-19T23:59:59' })
  await app.advance(30_000)
})

it('an end date picked on the next day stays there while the end time is corrected, again and again', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Trip', /^December 10, /)
  await pick(app, 'Start', '3:00 PM')
  await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  await pick(app, 'End', '11:00 AM')
  await pick(app, 'End', '5:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '5:00 PM'])
  await pick(app, 'End', '10:00 AM')
  await pick(app, 'End', '4:00 PM')
  await app.press('Save event')
  expect(stored(app, 'Trip')).toEqual({ start_time: '2026-12-10T15:00:00', end_time: '2026-12-11T16:00:00' })
})

it.each(['new', 'stored'] as const)('a start time picked by mistake and put back leaves a %s two-day event as it was', async (kind) => {
  const app = await renderApp({ seed: 'household' })
  if (kind === 'stored') await edit(app, 'Camp', '2026-12-10T09:00:00', '2026-12-11T10:00:00')
  else {
    await newEvent(app, 'Camp', /^December 10, /)
    await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  }
  for (const [wrong, right] of [['11:30 PM', '9:00 AM'], ['10:00 PM', '9:00 AM']]) {
    await pick(app, 'Start', wrong)
    await pick(app, 'Start', right)
  }
  await app.press('Save event')
  expect(stored(app, 'Camp')).toEqual({ start_time: '2026-12-10T09:00:00', end_time: '2026-12-11T10:00:00' })
})

it('an hour pushed over midnight by the start time comes back with it, again and again', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Choir', /^December 10, /)
  for (let i = 0; i < 2; i++) {
    await pick(app, 'Start', '11:30 PM')
    expect(end(app)).toEqual(['Fri, Dec 11, 2026', '12:30 AM'])
    await pick(app, 'Start', '9:00 AM')
    expect(end(app)).toEqual(['Thu, Dec 10, 2026', '10:00 AM'])
  }
})

it('an end time picked before the start is overnight: All Day is one day, and the start moves it', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Watch', /^December 10, /)
  await pick(app, 'End', '1:00 AM')
  await app.press('All day event')
  expect(field(app, 'End date')).toBe('Thu, Dec 10, 2026')
  await app.press('All day event')
  await pick(app, 'Start', '8:00 AM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '12:00 AM'])
})

it('a duration chip that runs past midnight counts as overnight', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Film', /^December 10, /)
  await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  await pick(app, 'Start', '11:30 PM')
  await app.press('Set duration to 1 hour')
  await pick(app, 'Start', '9:00 AM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '10:00 AM'])
})

it('a stored overnight event still ends at 5 after the start moves to 9 PM, and at 4 after 8 PM', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Shift', '2026-12-10T22:00:00', '2026-12-11T06:00:00')
  await pick(app, 'Start', '9:00 PM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '5:00 AM'])
  await pick(app, 'Start', '8:00 PM')
  await app.press('Save event')
  expect(stored(app, 'Shift')).toEqual({ start_time: '2026-12-10T20:00:00', end_time: '2026-12-11T04:00:00' })
})

it('a stored event over a day long whose end is corrected to the morning is not taken for overnight', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Retreat', '2026-12-10T09:00:00', '2026-12-11T10:00:00')
  await pick(app, 'End', '6:00 AM')
  await pick(app, 'Start', '8:00 AM')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '6:00 AM'])
})

it('a stored event over several days keeps as many days when its start date moves', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Trip', '2026-12-10T17:00:00', '2026-12-12T11:00:00')
  await pickDate(app, 'Start', 'Fri, Dec 11, 2026')
  await pick(app, 'Start', '6:00 PM')
  expect(end(app)).toEqual(['Sun, Dec 13, 2026', '11:00 AM'])
})

it('late in the evening, days picked while All Day stay through All Day off and on', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Visit', /^December 10, /)
  await app.press('All day event')
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  await pickDate(app, 'End', 'Thu, Dec 10, 2026')
  await app.press('All day event')
  await app.press('All day event')
  await app.press('Save event')
  expect(stored(app, 'Visit')).toEqual({ start_time: '2026-12-09T00:00:00', end_time: '2026-12-10T23:59:59' })
})

it('late in the evening, the start date picked again while All Day changes nothing', async () => {
  const app = await renderApp({ seed: 'household', now: LATE })
  await newEvent(app, 'Stars', /^December 10, /)
  await app.press('All day event')
  await pickDate(app, 'Start', 'Thu, Dec 10, 2026')
  await app.press('All day event')
  expect(end(app)).toEqual(['Fri, Dec 11, 2026', '12:10 AM'])
})

it.each([
  ['a start time', ['2:00 PM']],
  ['a late start time picked by mistake, then the right one', ['11:30 PM', '2:00 PM']],
])('an imported two-day event given %s still ends on its second day', async (_name, starts) => {
  const app = await renderApp({ seed: 'household' })
  await editImported(app, 'Dec 18 - Dec 19 Book Fair')
  await app.press('All day event')
  for (const time of starts) await pick(app, 'Start', time)
  expect(await addImported(app, 'Book Fair')).toEqual({ start_time: '2026-12-18T14:00:00', end_time: '2026-12-19T15:00:00' })
  await app.advance(30_000)
})

it('a timed hour over midnight, its start date moved away and back, still ends with the start time', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Stars', /^December 10, /)
  await pick(app, 'Start', '11:30 PM')
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  await pickDate(app, 'Start', 'Thu, Dec 10, 2026')
  await pick(app, 'Start', '9:00 AM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '10:00 AM'])
})

// Issue #488.

it('the start date moved a day back takes the end date with it: one hour stays one hour', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Dentist', /^December 10, /)
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  expect(end(app)).toEqual(['Wed, Dec 9, 2026', '10:00 AM'])
  await app.press('Save event')
  expect(stored(app, 'Dentist')).toEqual({ start_time: '2026-12-09T09:00:00', end_time: '2026-12-09T10:00:00' })
})

it('the start date moved past the end date saves without picking the end date too', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Trip', '2026-12-10T17:00:00', '2026-12-12T11:00:00')
  await pickDate(app, 'Start', 'Thu, Dec 31, 2026')
  await app.press('Save event')
  expect(stored(app, 'Trip')).toEqual({ start_time: '2026-12-31T17:00:00', end_time: '2027-01-02T11:00:00' })
})

it('an all-day event over two days keeps two days when its start date moves', async () => {
  const app = await renderApp({ seed: 'household' })
  await newEvent(app, 'Fair', /^December 10, /)
  await app.press('All day event')
  await pickDate(app, 'End', 'Fri, Dec 11, 2026')
  await pickDate(app, 'Start', 'Mon, Dec 7, 2026')
  await app.press('Save event')
  expect(stored(app, 'Fair')).toEqual({ start_time: '2026-12-07T00:00:00', end_time: '2026-12-08T23:59:59' })
})

it('a stored overnight event given a later end time ends that evening, not a day later', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Shift', '2026-12-10T22:00:00', '2026-12-11T06:00:00')
  await pick(app, 'End', '11:00 PM')
  expect(end(app)).toEqual(['Thu, Dec 10, 2026', '11:00 PM'])
  await app.press('Save event')
  expect(stored(app, 'Shift')).toEqual({ start_time: '2026-12-10T22:00:00', end_time: '2026-12-10T23:00:00' })
})

it('a stored event over 24 hours keeps its end date through a morning end time and a later one', async () => {
  const app = await renderApp({ seed: 'household' })
  await edit(app, 'Retreat', '2026-12-10T09:00:00', '2026-12-11T10:00:00')
  await pick(app, 'End', '6:00 AM')
  await pick(app, 'End', '11:00 AM')
  await app.press('Save event')
  expect(stored(app, 'Retreat')).toEqual({ start_time: '2026-12-10T09:00:00', end_time: '2026-12-11T11:00:00' })
})

it('two stored events edited one after the other: each is judged by its own stored times', async () => {
  const app = await renderApp({ seed: 'household' })
  // 24 hours and 2 minutes, which the form shows as 10:00 AM to 10:00 AM.
  await edit(app, 'Long', '2026-12-10T10:00:00', '2026-12-11T10:02:00')
  await pick(app, 'End', '11:00 AM')
  await app.press('Save event')
  expect(stored(app, 'Long')).toEqual({ start_time: '2026-12-10T10:00:00', end_time: '2026-12-11T11:00:00' })
  await edit(app, 'Night', '2026-12-10T22:00:00', '2026-12-11T06:00:00')
  await pick(app, 'End', '11:00 PM')
  await app.press('Save event')
  expect(stored(app, 'Night')).toEqual({ start_time: '2026-12-10T22:00:00', end_time: '2026-12-10T23:00:00' })
})

it.each([
  ['9:00 AM', '2026-11-28T09:00:00', 'Sat, Nov 28, 2026', '10:00 AM', '2026-11-28T10:00:00'],
  ['11:30 PM', '2026-11-28T23:30:00', 'Sun, Nov 29, 2026', '12:30 AM', '2026-11-29T00:30:00'],
])('an event stored without an end, at %s, is given an hour from its own start', async (_at, start_time, endDate, endTime, end_time) => {
  const app = await renderApp({ seed: 'household' })
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const event = await (await app.repos()).events.create({ household_id, title: 'Old', start_time, memberIds: [] })
  await app.waitForIdle()
  await app.navigate(`/event/${event.id}`)
  await app.press('Edit event')
  expect(end(app)).toEqual([endDate, endTime])
  await app.press('Save event')
  expect(stored(app, 'Old')).toEqual({ start_time, end_time })
})

it.each([
  ['a trip', { start_time: '2026-12-30T00:00:00', end_time: '2027-01-02T23:59:59', all_day: true }, 'Wednesday, December 30, 2026 to Saturday, January 2, 2027', 'All Day'],
  ['a camp', { start_time: '2026-12-04T18:00:00', end_time: '2026-12-06T11:00:00' }, 'Friday, December 4, 2026 to Sunday, December 6, 2026', '6:00 PM to Sunday, December 6, 2026, 11:00 AM'],
  ['a party over midnight', { start_time: '2026-12-05T22:00:00', end_time: '2026-12-06T01:00:00' }, 'Saturday, December 5, 2026 to Sunday, December 6, 2026', '10:00 PM to Sunday, December 6, 2026, 1:00 AM'],
  // What is on one day reads as before.
  ['a film until midnight', { start_time: '2026-12-05T22:00:00', end_time: '2026-12-06T00:00:00' }, 'Saturday, December 5, 2026', '10:00 PM - 12:00 AM'],
  ['a lesson', { start_time: '2026-12-05T10:00:00', end_time: '2026-12-05T11:00:00' }, 'Saturday, December 5, 2026', '10:00 AM - 11:00 AM'],
  ['a birthday', { start_time: '2026-12-05T00:00:00', end_time: '2026-12-05T23:59:59', all_day: true }, 'Saturday, December 5, 2026', 'All Day'],
])('the event screen names the days of %s', async (title, times, date, time) => {
  const app = await renderApp({ seed: 'household' })
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const event = await (await app.repos()).events.create({ household_id, title, ...times, memberIds: [] })
  await app.waitForIdle()
  await app.navigate(`/event/${event.id}`)
  const under = (label: string) => app.screen.getByText(label).nextElementSibling!.textContent
  expect([under('Date'), under('Time')]).toEqual([date, time])
})

/** A weekly event on Thursdays from 3 December, 9 PM to 10 PM, opened on one of its days. */
async function weekly(app: App, rule: string, day: string) {
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  const event = await repos.events.create({
    household_id, title: 'Club', start_time: '2026-12-03T21:00:00', end_time: '2026-12-03T22:00:00', recurrence_rule: rule, memberIds: [],
  })
  await app.waitForIdle()
  await app.navigate(`/event/${event.id}~${day}T210000`)
  await app.press('Edit event')
}
async function saveAs(app: App, choice: 'Edit this event only' | 'All events') {
  await app.press('Save event')
  const sheet = app.natives.actionSheets.at(-1)!
  expect(sheet.options.options).toContain(choice)
  sheet.callback(sheet.options.options.indexOf(choice))
  await app.waitForIdle()
}
const rows = (app: App) =>
  app.db.all('SELECT start_time, end_time, recurrence_rule, original_start FROM events WHERE title = ? ORDER BY start_time', 'Club')

it('one day of a series moved a day later keeps its hour, and its place in the series', async () => {
  const app = await renderApp({ seed: 'household' })
  await weekly(app, 'RRULE:FREQ=WEEKLY', '20261210')
  await pickDate(app, 'Start', 'Fri, Dec 11, 2026')
  await saveAs(app, 'Edit this event only')
  expect(rows(app)).toEqual([
    { start_time: '2026-12-03T21:00:00', end_time: '2026-12-03T22:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY', original_start: null },
    { start_time: '2026-12-11T21:00:00', end_time: '2026-12-11T22:00:00', recurrence_rule: null, original_start: '2026-12-10T21:00:00' },
  ])
})

it('a whole series moved a day earlier keeps its hour', async () => {
  const app = await renderApp({ seed: 'household' })
  await weekly(app, 'RRULE:FREQ=DAILY', '20261210')
  await pickDate(app, 'Start', 'Wed, Dec 9, 2026')
  await saveAs(app, 'All events')
  expect(rows(app)).toEqual([
    { start_time: '2026-12-02T21:00:00', end_time: '2026-12-02T22:00:00', recurrence_rule: 'RRULE:FREQ=DAILY', original_start: null },
  ])
})

it('the start date moved past the day the repeat ends is still refused, and nothing changes', async () => {
  const app = await renderApp({ seed: 'household' })
  const rule = 'RRULE:FREQ=DAILY;UNTIL=20261212T235959'
  await weekly(app, rule, '20261210')
  // The repeat editor offers the same day; the start date's chips come first.
  await app.press(/^Start date: /)
  await app.press(app.screen.getAllByLabel('Sun, Dec 13, 2026')[0])
  expect(field(app, 'End date')).toBe('Sun, Dec 13, 2026')
  await saveAs(app, 'All events')
  expect(app.natives.alerts.filter((a) => a.open).map((a) => [a.title, a.message])).toEqual([
    ['Check the repeat', 'The repeat cannot end before the event starts.'],
  ])
  await app.answerAlert('OK')
  expect(rows(app)).toEqual([
    { start_time: '2026-12-03T21:00:00', end_time: '2026-12-03T22:00:00', recurrence_rule: rule, original_start: null },
  ])
})
