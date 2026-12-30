import { describe, expect, it } from 'vitest'
import { keyboardOverlap } from './keyboard-overlap'

const pad = { y: 70, width: 1024, height: 698 }
const docked = { screenY: 368, width: 1024, height: 400 }

describe('keyboardOverlap', () => {
  it('is the part of the view below the top edge of the keyboard', () => {
    expect(keyboardOverlap(pad, docked)).toBe(400)
    // The first layout of a pushed screen, before its header has a place: the bottom edge is the same.
    expect(keyboardOverlap({ y: 0, width: 1024, height: 768 }, docked)).toBe(400)
    // An iPhone, upright and on its side.
    expect(keyboardOverlap({ y: 103, width: 393, height: 749 }, { screenY: 516, width: 393, height: 336 })).toBe(336)
    expect(keyboardOverlap({ y: 32, width: 852, height: 361 }, { screenY: 184, width: 852, height: 209 })).toBe(209)
  })

  it('counts only what the view reaches: one that ends above the keyboard, or partly behind it', () => {
    expect(keyboardOverlap({ y: 70, width: 1024, height: 200 }, docked)).toBe(0)
    expect(keyboardOverlap({ y: 70, width: 1024, height: 400 }, docked)).toBe(102)
  })

  it('takes the shortcut bar of a hardware keyboard, whose frame goes on below the window', () => {
    expect(keyboardOverlap(pad, { screenY: 713, width: 1024, height: 400 })).toBe(55)
  })

  it('takes a keyboard wider than the window, in Split View', () => {
    expect(keyboardOverlap({ ...pad, width: 507 }, docked)).toBe(400)
  })

  it('is 0 without a docked keyboard', () => {
    expect(keyboardOverlap(pad, null)).toBe(0)
    expect(keyboardOverlap(pad, undefined)).toBe(0)
    expect(keyboardOverlap(pad, { screenY: 768, width: 1024, height: 400 })).toBe(0)
    expect(keyboardOverlap(pad, { screenY: 0, width: 0, height: 0 })).toBe(0)
    expect(keyboardOverlap(pad, { screenY: 300, width: 320, height: 260 })).toBe(0)
  })

  it('is 0 for a view that could not be measured', () => {
    expect(keyboardOverlap({ y: 0, width: 0, height: 0 }, docked)).toBe(0)
    expect(keyboardOverlap({ y: NaN, width: NaN, height: NaN }, docked)).toBe(0)
  })
})
