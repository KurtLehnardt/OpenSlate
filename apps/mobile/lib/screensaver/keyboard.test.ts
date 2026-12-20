import { describe, expect, it } from 'vitest'
import { keyboardFrameVisible } from './keyboard'

const SCREEN = 1180

describe('keyboardFrameVisible', () => {
  it('a docked keyboard at the bottom is visible', () => {
    expect(keyboardFrameVisible({ screenY: 880, height: 300 }, SCREEN)).toBe(true)
  })

  it('a floating keyboard (a small frame inside the screen) is visible', () => {
    expect(keyboardFrameVisible({ screenY: 400, height: 260 }, SCREEN)).toBe(true)
  })

  it('a split keyboard (frame spans the bottom) is visible', () => {
    expect(keyboardFrameVisible({ screenY: 900, height: 280 }, SCREEN)).toBe(true)
  })

  it('a keyboard sliding off the bottom of the screen is hidden', () => {
    expect(keyboardFrameVisible({ screenY: SCREEN, height: 300 }, SCREEN)).toBe(false)
    expect(keyboardFrameVisible({ screenY: SCREEN + 50, height: 300 }, SCREEN)).toBe(false)
  })

  it('a zero-height frame is hidden', () => {
    expect(keyboardFrameVisible({ screenY: 500, height: 0 }, SCREEN)).toBe(false)
  })

  it('a missing frame is hidden', () => {
    expect(keyboardFrameVisible(null, SCREEN)).toBe(false)
    expect(keyboardFrameVisible(undefined, SCREEN)).toBe(false)
  })

  it('a malformed frame is hidden', () => {
    expect(keyboardFrameVisible({ screenY: 100, height: NaN }, SCREEN)).toBe(false)
  })
})
