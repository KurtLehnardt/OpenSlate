import { describe, expect, it } from 'vitest'
import { ACTIONS_MARGIN, HEADER_SIDE, SEND_WIDTH, TYPE_AND_DELETE_WIDTH, listHeaderLayout } from './list-header'

const flat = { left: 0, right: 0 }
const at = (width: number, height: number, fontScale = 1, send = true, insets = flat) => listHeaderLayout({ width, height, fontScale }, insets, send)

describe('listHeaderLayout', () => {
  it.each([
    ['iPhone 17 upright', 402, 874, 1, true, false],
    ['the same without "Send to Kroger"', 402, 874, 1, false, false],
    ['a phone on its side: wide, but short of height', 956, 440, 1, true, false],
    ['a narrow iPad window (Split View)', 507, 1180, 1, false, false],
    // With "Send to Kroger" the three buttons beside a centred name need about 900 points (seen on an iPad mini).
    ['iPad mini upright', 744, 1133, 1, true, false],
    ['iPad mini upright without "Send to Kroger"', 744, 1133, 1, false, true],
    ['11-inch iPad upright', 834, 1194, 1, true, false],
    ['11-inch iPad upright without "Send to Kroger"', 834, 1194, 1, false, true],
    ['13-inch iPad upright', 1032, 1376, 1, true, true],
    ['11-inch iPad on its side', 1194, 834, 1, true, true],
    ['the narrowest window with room', 892, 700, 1, true, true],
    ['one point narrower', 891, 700, 1, true, false],
    ['the lowest window with room', 1000, 600, 1, true, true],
    ['one point lower', 1000, 599, 1, true, false],
    ['13-inch iPad, large text', 1032, 1376, 1.8, true, false],
    ['11-inch iPad on its side, largest text, without "Send to Kroger"', 1194, 834, 3.57, false, false],
    ['small text asks for no less room', 891, 700, 0.82, true, false],
  ])('%s', (_name, width, height, fontScale, send, actionsInHeader) => {
    expect(at(width, height, fontScale, send).actionsInHeader).toBe(actionsInHeader)
  })

  it('leaves the name what the back button and "More" do not need, on both sides of a centred title', () => {
    expect(at(402, 874).titleMaxWidth).toBe(402 - 2 * HEADER_SIDE)
    expect(at(874, 402, 1, true, { left: 62, right: 62 }).titleMaxWidth).toBe(874 - 124 - 2 * HEADER_SIDE)
  })

  it('leaves the name, centred, what is left when the buttons take the same room on both sides', () => {
    const three = TYPE_AND_DELETE_WIDTH + SEND_WIDTH
    expect(at(1032, 1376).titleMaxWidth).toBe(1032 - 2 * (three + ACTIONS_MARGIN))
    expect(at(1376, 1032, 1.35).titleMaxWidth).toBeCloseTo(1376 - 2 * (three * 1.35 + ACTIONS_MARGIN))
    expect(at(744, 1133, 1, false).titleMaxWidth).toBe(744 - 2 * (TYPE_AND_DELETE_WIDTH + ACTIONS_MARGIN))
    expect(at(1032, 1376, 1, true, { left: 20, right: 20 }).titleMaxWidth).toBe(992 - 2 * (three + ACTIONS_MARGIN))
    expect(at(1032, 1376, 0.82).titleMaxWidth).toBe(at(1032, 1376).titleMaxWidth)
  })

  it('takes a missing text size as the normal one', () => {
    expect(listHeaderLayout({ width: 1032, height: 1376 }, flat, true)).toEqual(at(1032, 1376))
  })
})
