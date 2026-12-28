import { describe, expect, it } from 'vitest'
import { actionColumns } from './meal-actions'

describe('actionColumns: the Meals action cards', () => {
  it('stand in one row at the normal text size, from a 320pt iPhone to the wall iPad', () => {
    for (const width of [320, 375, 393, 507, 768, 864, 1136]) expect(actionColumns(width, 1), String(width)).toBe(4)
  })

  it('stay in one row with larger text where a quarter of the row holds the widest word', () => {
    expect(actionColumns(375, 1.25)).toBe(4)
    expect(actionColumns(393, 1.5)).toBe(4)
    expect(actionColumns(720, 2)).toBe(4)
  })

  it('go two by two only where it does not', () => {
    expect(actionColumns(320, 1.25)).toBe(2)
    expect(actionColumns(320, 1.5)).toBe(2)
    expect(actionColumns(393, 2)).toBe(2)
    expect(actionColumns(280, 1.25)).toBe(2)
  })

  it('change over at the width that just holds the word', () => {
    // Four cards of 60pt (6 of it border and padding, 54 for the word), three gaps of 6 and 8 on each side.
    expect(actionColumns(274, 1)).toBe(4)
    expect(actionColumns(273, 1)).toBe(2)
  })
})
