import { describe, expect, it } from 'vitest'
import { editPrompt, modeForButton } from './event-edit-prompt'

describe('editPrompt (R6.4)', () => {
  it('offers this event and all future events for a device event', () => {
    const p = editPrompt('save', true)
    expect(p.modes).toEqual(['this', 'thisAndFollowing'])
    expect(p.labels).toEqual(['Edit this event only', 'All future events'])
    expect(p.cancelIndex).toBe(2)
  })

  it('never offers "all" for a device event, so it cannot become "this and future"', () => {
    expect(editPrompt('save', true).modes).not.toContain('all')
    expect(editPrompt('delete', true).modes).not.toContain('all')
  })

  it('offers three choices for an OpenSlate event', () => {
    const p = editPrompt('delete', false)
    expect(p.modes).toEqual(['this', 'thisAndFollowing', 'all'])
    expect(p.labels).toEqual(['Delete this event only', 'This and following events', 'All events'])
    expect(p.cancelIndex).toBe(3)
    expect(p.destructiveIndex).toBe(0)
  })

  it('marks no button destructive for a save', () => {
    expect(editPrompt('save', false).destructiveIndex).toBeUndefined()
  })

  it('words the alert buttons the same as the sheet, with a plain first choice', () => {
    expect(editPrompt('delete', true).alertLabels).toEqual(['This event only', 'All future events'])
  })

  it('maps a pressed button to its mode and Cancel to nothing', () => {
    const p = editPrompt('save', true)
    expect(modeForButton(p, 0)).toBe('this')
    expect(modeForButton(p, 1)).toBe('thisAndFollowing')
    expect(modeForButton(p, p.cancelIndex)).toBeNull()
    expect(modeForButton(p, -1)).toBeNull()
    expect(modeForButton(p, 7)).toBeNull()
  })
})
