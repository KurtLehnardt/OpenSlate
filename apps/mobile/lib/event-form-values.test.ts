import { describe, expect, it } from 'vitest'
import { initialFormTime, textToSave } from './event-form-values'

describe('textToSave (finding 8)', () => {
  it('sends the original string when only whitespace differs', () => {
    expect(textToSave('Main St', '  Main St \n')).toBe('  Main St \n')
    expect(textToSave('Bring card', 'Bring card')).toBe('Bring card')
  })
  it('sends the trimmed new text when it changed', () => {
    expect(textToSave('  Elm St ', 'Main St')).toBe('Elm St')
  })
  it('sends nothing for an emptied field or a field that was empty', () => {
    expect(textToSave('   ', 'Main St')).toBeUndefined()
    expect(textToSave('', null)).toBeUndefined()
    expect(textToSave('', '')).toBeUndefined()
  })
})

describe('initialFormTime (finding 2)', () => {
  const round = (t: string) => (t === '14:52' ? '14:50' : t === '23:58' ? '00:00' : t)
  it('keeps the exact minute when editing', () => {
    expect(initialFormTime('14:52', true, round)).toBe('14:52')
    expect(initialFormTime('23:58', true, round)).toBe('23:58')
  })
  it('rounds for a new event', () => {
    expect(initialFormTime('14:52', false, round)).toBe('14:50')
  })
})
