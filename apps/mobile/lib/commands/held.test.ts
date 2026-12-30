import { describe, expect, it } from 'vitest'
import { describeHeld, waitingNote } from './held'

const NOW = new Date(2026, 11, 29, 9, 0).getTime()
const ID = '00000000-0000-4000-8000-000000000001'
const file = (command: unknown, daysAgo = 9, place: 'ask' | 'aside' = 'ask') => ({
  id: ID,
  place,
  text: JSON.stringify({
    version: 1, id: ID, command, createdAt: new Date(2026, 11, 29 - daysAgo, 20, 0).toISOString(), timeZone: 'America/New_York', source: 'siri',
  }),
})
const add = (items: string) => ({ kind: 'grocery.add', items })

describe('describeHeld', () => {
  it.each([
    ['milk', 9, 'Add milk?', 'You said this 9 days ago.'],
    ['Milk and eggs', 1, 'Add 2 things: milk and eggs?', 'You said this yesterday.'],
    ['a, b, c, d, e, f, g', 0, 'Add 7 things: a, b, c, d, e and 2 more?', 'You said this today.'],
    ['mac and cheese', 2, 'Add one thing: mac and cheese?', 'You said this 2 days ago.'],
    ['milk', -3, 'Add milk?', 'You said this today.'],
  ])('%s, %i days ago', (items, days, question, when) => {
    expect(describeHeld(file(add(items), days), NOW)).toEqual({ id: ID, question, when, canAdd: true })
  })

  const CLOCK = { zone: 'America/New_York', format: '12h' as const }
  const event = (command: object, clock: typeof CLOCK | null = CLOCK, daysAgo = 0) => describeHeld(file({ kind: 'event.add', ...command }, daysAgo), NOW, clock)

  it.each([
    [{ text: 'Dentist tomorrow at three' }, 'Add Dentist, tomorrow, Wednesday, December 30, at 3 PM?'],
    [{ text: 'Soccer on Friday from four to five' }, 'Add Soccer, Friday, January 1, 2027, from 4 to 5 PM?'],
    [{ text: "Grandma's birthday on May 3" }, "Add Grandma's birthday, Monday, May 3, 2027, all day?"],
    [{ title: 'Dentist', start: '2026-12-30T15:00', text: null }, 'Add Dentist, tomorrow, Wednesday, December 30, at 3 PM?'],
  ])('an event is named with its day and its time: %j', (command, question) => {
    expect(event(command)).toMatchObject({ question, canAdd: true, when: 'You said this today.' })
  })

  it('it keeps the day that was meant, in the time zone of the household', () => {
    expect(event({ text: 'Dentist tomorrow at three' }, CLOCK, 2)).toMatchObject({
      question: 'Add Dentist, yesterday, Monday, December 28, at 3 PM?', event: { title: 'Dentist', start: '2026-12-28T15:00:00', end: '2026-12-28T16:00:00', allDay: false },
    })
    const call = { title: 'Call', start: '2026-12-30T20:00:00Z' }
    expect(event(call, { zone: 'America/Denver', format: '12h' }).question).toBe('Add Call, tomorrow, Wednesday, December 30, at 1 PM?')
    // Before the settings were read, the time zone of the command.
    expect(event(call, null).event?.start).toBe('2026-12-30T15:00:00')
  })

  it.each([
    [{ text: 'Dentist' }, 'This could not be added: “Dentist”'],
    [{ text: 'Party tomorrow evening' }, 'This could not be added: “Party tomorrow evening”'],
    [{ start: 'soon', confirmed: 'abc', title: 'Dentist' }, 'This could not be added: “Dentist”'],
  ])('an event without everything that it needs cannot be added with a tap: %j', (command, question) => {
    expect(event(command)).toEqual({ id: ID, question, when: 'You said this today.', canAdd: false })
  })

  it.each([
    ['dinner.read', 'A question about dinner was not answered.'],
    ['agenda.read', 'A question about today was not answered.'],
  ])('%s has nothing to add', (kind, question) => {
    for (const place of ['ask', 'aside'] as const) expect(describeHeld(file({ kind }, 0, place), NOW)).toMatchObject({ question, canAdd: false })
  })

  it('what is set aside says what it was, and cannot be added', () => {
    expect(describeHeld(file(add('milk\n and  eggs'), 2, 'aside'), NOW)).toEqual({
      id: ID, question: 'This could not be added: “milk and eggs”', when: 'You said this 2 days ago.', canAdd: false,
    })
    expect(describeHeld(file({ kind: 'later.thing', count: 3, note: 'x'.repeat(500) }, 2, 'aside'), NOW).question.length).toBeLessThan(120)
  })

  it.each([undefined, '', '{', 'null', '[]', '7', '{"command":7}', '{"command":null,"createdAt":"soon"}', '{"command":{"kind":"x"}}'])('never fails: %j', (text) => {
    expect(describeHeld({ id: ID, place: 'ask', text }, NOW)).toEqual({ id: ID, question: 'Something you said could not be read.', when: null, canAdd: false })
  })
})

it('the note before the data is replaced is there only when something waits', () => {
  expect(waitingNote(0)).toBe('')
  expect(waitingNote(1)).toBe('One thing you told Siri has not been added yet. It is deleted too.')
  expect(waitingNote(3)).toBe('3 things you told Siri have not been added yet. They are deleted too.')
})
