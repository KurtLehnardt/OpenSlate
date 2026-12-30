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
