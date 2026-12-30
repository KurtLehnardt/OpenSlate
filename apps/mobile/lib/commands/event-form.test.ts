import { describe, expect, it } from 'vitest'
import { readEventToChange } from './event-form'

const EVENT = { title: 'Dentist', start: '2026-12-30T15:07:00', end: '2026-12-30T16:07:00', allDay: false }
const payload = (event: unknown, id: unknown = 'A') => JSON.stringify({ id, event: JSON.stringify(event) })

describe('the event that comes back from the native side for the form', () => {
  it('is the one that was read out, and nothing else of it is taken', () => {
    expect(readEventToChange(payload({ ...EVENT, more: 1 }))).toEqual({ id: 'A', event: EVENT })
  })

  it.each([
    ['', 'no text'],
    ['{', 'broken'],
    ['null', 'nothing'],
    [JSON.stringify({ id: 'A', event: EVENT }), 'the event not as text'],
    [JSON.stringify({ id: 'A' }), 'no event'],
    [payload(null), 'an empty event'],
    [payload(EVENT, 7), 'an id that is no text'],
    [payload({ ...EVENT, title: undefined }), 'no title'],
    [payload({ ...EVENT, start: 'tomorrow' }), 'a start that is no time'],
    [payload({ ...EVENT, end: '2026-12-30T16:07:00Z' }), 'an end with a zone'],
    [payload({ ...EVENT, allDay: 'no' }), 'all day that is no boolean'],
  ])('%s is not used (%s)', (text) => {
    expect(readEventToChange(text)).toBeNull()
  })
})
