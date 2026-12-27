import { describe, expect, it } from 'vitest'
import { HEADER_ACTIONS_WIDTH, HEADER_SIDE, listHeaderLayout } from './list-header'

const flat = { left: 0, right: 0 }
const at = (width: number, height: number, fontScale = 1, insets = flat) => listHeaderLayout({ width, height, fontScale }, insets)

describe('listHeaderLayout', () => {
  it.each([
    ['iPhone 17 upright', 402, 874, 1, false],
    ['a small phone upright', 375, 667, 1, false],
    ['a phone on its side: wide, but the bar is low and short of height', 874, 402, 1, false],
    ['a narrow iPad window (Split View)', 507, 1180, 1, false],
    ['the narrowest window with room', 600, 800, 1, true],
    ['one point narrower', 599, 800, 1, false],
    ['the lowest window with room', 800, 600, 1, true],
    ['one point lower', 800, 599, 1, false],
    ['iPad upright', 834, 1194, 1, true],
    ['iPad upright, large text that still fits', 834, 1194, 1.35, true],
    ['iPad upright, larger text', 834, 1194, 1.8, false],
    ['iPad on its side, largest text', 1194, 834, 3.57, false],
    ['small text asks for no less room', 599, 800, 0.82, false],
  ])('%s', (_name, width, height, fontScale, actionsInHeader) => {
    expect(at(width, height, fontScale).actionsInHeader).toBe(actionsInHeader)
  })

  it('leaves the name what the back button and "More" do not need, on both sides of a centred title', () => {
    expect(at(402, 874).titleMaxWidth).toBe(402 - 2 * HEADER_SIDE)
    expect(at(874, 402, 1, { left: 62, right: 62 }).titleMaxWidth).toBe(874 - 124 - 2 * HEADER_SIDE)
  })

  it('leaves the name what the back button and the three buttons do not need, more for larger text', () => {
    expect(at(834, 1194).titleMaxWidth).toBe(834 - HEADER_SIDE - HEADER_ACTIONS_WIDTH - 32)
    expect(at(834, 1194, 1.35).titleMaxWidth).toBeCloseTo(834 - HEADER_SIDE - HEADER_ACTIONS_WIDTH * 1.35 - 32)
    expect(at(600, 800).titleMaxWidth).toBeGreaterThanOrEqual(120)
    expect(at(834, 1194, 0.82).titleMaxWidth).toBe(at(834, 1194).titleMaxWidth)
  })

  it('takes a missing text size as the normal one', () => {
    expect(listHeaderLayout({ width: 834, height: 1194 }, flat)).toEqual(at(834, 1194))
  })
})
