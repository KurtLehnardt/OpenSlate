import { describe, expect, it } from 'vitest'
import { BURN_IN_MARGIN, BURN_IN_POSITIONS, placeBox } from './burnin'
import {
  CLOCK_BASE,
  NO_INSETS,
  clockLook,
  clockMargins,
  pinnedPlace,
  placeBoxWithMargins,
  stepValue,
} from './clock-look'
import { CLOCK_SCRIM_OPACITY, CLOCK_SCRIM_PADDING, CLOCK_SCRIM_RADIUS, DATE_OPACITY_ON_PHOTO } from './legibility'
import { CLOCK_POSITIONS, SCREENSAVER_DEFAULTS } from './settings'

describe('clockLook at the default settings: the overlay as it was before the options', () => {
  it('alone on black: 144 / 32 pt, date at 85 percent, no halo needed, text fully opaque', () => {
    const look = clockLook(SCREENSAVER_DEFAULTS, false)
    expect(look.timeFontSize).toBe(144)
    expect(look.dateFontSize).toBe(32)
    expect(look.dateMarginTop).toBe(8)
    expect(look.timeOpacity).toBe(1)
    expect(look.dateOpacity).toBe(0.85)
  })

  it('over a photo: 104 / 30 pt, date fully opaque, the legibility scrim and the 8 pt halo', () => {
    const look = clockLook(SCREENSAVER_DEFAULTS, true)
    expect(look.timeFontSize).toBe(104)
    expect(look.dateFontSize).toBe(30)
    expect(look.dateMarginTop).toBe(4)
    expect(look.timeOpacity).toBe(1)
    expect(look.dateOpacity).toBe(DATE_OPACITY_ON_PHOTO)
    expect(look.scrimOpacity).toBe(CLOCK_SCRIM_OPACITY)
    expect(look.scrimPaddingHorizontal).toBe(CLOCK_SCRIM_PADDING.horizontal)
    expect(look.scrimPaddingVertical).toBe(CLOCK_SCRIM_PADDING.vertical)
    expect(look.scrimRadius).toBe(CLOCK_SCRIM_RADIUS)
    expect(look.shadow).toEqual({ radius: 8, offsetY: 1 })
  })

  it('the base sizes are the ones the stylesheet used to hold', () => {
    expect(CLOCK_BASE.big).toMatchObject({ time: 144, date: 32, dateMarginTop: 8, dateOpacity: 0.85 })
    expect(CLOCK_BASE.photo).toMatchObject({ time: 104, date: 30, dateMarginTop: 4, dateOpacity: 1 })
  })
})

describe('clockLook with changed settings', () => {
  const s = (patch: object) => ({ ...SCREENSAVER_DEFAULTS, ...patch })

  it('size scales fonts, spacing, panel reach and halo together', () => {
    const half = clockLook(s({ clockScalePercent: 50 }), true)
    expect(half.timeFontSize).toBe(52)
    expect(half.dateFontSize).toBe(15)
    expect(half.scrimPaddingHorizontal).toBe(12)
    expect(half.shadow).toEqual({ radius: 4, offsetY: 1 })
    const double = clockLook(s({ clockScalePercent: 200 }), false)
    expect(double.timeFontSize).toBe(288)
    expect(double.dateFontSize).toBe(64)
  })

  it('shadow: off is none, strong is bigger than soft', () => {
    expect(clockLook(s({ clockShadow: 'off' }), true).shadow).toBeNull()
    const soft = clockLook(s({ clockShadow: 'soft' }), true).shadow!
    const strong = clockLook(s({ clockShadow: 'strong' }), true).shadow!
    expect(strong.radius).toBeGreaterThan(soft.radius)
    expect(strong.offsetY).toBeGreaterThanOrEqual(soft.offsetY)
  })

  it('background transparency is the panel opacity the other way round', () => {
    expect(clockLook(s({ clockBackgroundTransparency: 0 }), true).scrimOpacity).toBe(1)
    expect(clockLook(s({ clockBackgroundTransparency: 100 }), true).scrimOpacity).toBe(0)
    expect(clockLook(s({ clockBackgroundTransparency: 70 }), true).scrimOpacity).toBeCloseTo(0.3)
  })

  it('text transparency lowers the time and the date; the most is 80 percent, leaving 20 percent opaque', () => {
    const look = clockLook(s({ clockTextTransparency: 50 }), true)
    expect(look.timeOpacity).toBe(0.5)
    expect(look.dateOpacity).toBe(0.5)
    expect(clockLook(s({ clockTextTransparency: 80 }), true).timeOpacity).toBeCloseTo(0.2)
    const dim = clockLook(s({ clockTextTransparency: 50 }), false)
    expect(dim.dateOpacity).toBeCloseTo(0.425)
  })
})

describe('pinnedPlace', () => {
  it('auto is not pinned (the burn-in route)', () => {
    expect(pinnedPlace('auto')).toBeNull()
  })

  it('maps the nine places to the corners, edges and middle', () => {
    expect(pinnedPlace('top-left')).toEqual({ x: 0, y: 0 })
    expect(pinnedPlace('top-center')).toEqual({ x: 0.5, y: 0 })
    expect(pinnedPlace('top-right')).toEqual({ x: 1, y: 0 })
    expect(pinnedPlace('middle-left')).toEqual({ x: 0, y: 0.5 })
    expect(pinnedPlace('middle-center')).toEqual({ x: 0.5, y: 0.5 })
    expect(pinnedPlace('middle-right')).toEqual({ x: 1, y: 0.5 })
    expect(pinnedPlace('bottom-left')).toEqual({ x: 0, y: 1 })
    expect(pinnedPlace('bottom-center')).toEqual({ x: 0.5, y: 1 })
    expect(pinnedPlace('bottom-right')).toEqual({ x: 1, y: 1 })
  })

  it('every position but auto is a different place', () => {
    const places = CLOCK_POSITIONS.filter((p) => p !== 'auto').map((p) => JSON.stringify(pinnedPlace(p)))
    expect(new Set(places).size).toBe(9)
  })
})

describe('safe area', () => {
  const screen = { width: 1366, height: 1024 }
  const box = { width: 400, height: 200 }

  it('no insets (an iPad) keeps the usual 40 pt margin', () => {
    expect(clockMargins(NO_INSETS)).toEqual({ left: 40, top: 40, right: 40, bottom: 40 })
  })

  it('an inset larger than the margin wins, side by side', () => {
    expect(clockMargins({ left: 62, top: 0, right: 62, bottom: 21 })).toEqual({ left: 62, top: 40, right: 62, bottom: 40 })
    expect(clockMargins({ left: 0, top: 59, right: 0, bottom: 34 })).toEqual({ left: 40, top: 59, right: 40, bottom: 40 })
  })

  it.each(CLOCK_POSITIONS.filter((p) => p !== 'auto'))('%s stays inside the safe area on a notched phone in both orientations', (position) => {
    const place = pinnedPlace(position)!
    const cases = [
      { size: { width: 393, height: 852 }, insets: { left: 0, top: 59, right: 0, bottom: 34 } }, // portrait
      { size: { width: 852, height: 393 }, insets: { left: 59, top: 0, right: 59, bottom: 21 } }, // landscape
      { size: screen, insets: NO_INSETS }, // iPad
    ]
    for (const c of cases) {
      const small = { width: Math.min(box.width, c.size.width * 0.5), height: 100 }
      const at = placeBoxWithMargins(place, c.size, small, clockMargins(c.insets))
      expect(at.left).toBeGreaterThanOrEqual(c.insets.left)
      expect(at.top).toBeGreaterThanOrEqual(c.insets.top)
      expect(at.left + small.width).toBeLessThanOrEqual(c.size.width - c.insets.right)
      expect(at.top + small.height).toBeLessThanOrEqual(c.size.height - c.insets.bottom)
    }
  })

  it('equals burnin.placeBox for equal margins, so the automatic clock is placed as before', () => {
    const margins = { left: BURN_IN_MARGIN, top: BURN_IN_MARGIN, right: BURN_IN_MARGIN, bottom: BURN_IN_MARGIN }
    for (const pos of BURN_IN_POSITIONS) {
      expect(placeBoxWithMargins(pos, screen, box, margins)).toEqual(placeBox(pos, screen, box, BURN_IN_MARGIN))
    }
  })

  it('a box bigger than the free space is pinned to the top left margin, not pushed off the screen', () => {
    const at = placeBoxWithMargins({ x: 1, y: 1 }, { width: 300, height: 300 }, { width: 400, height: 400 }, clockMargins(NO_INSETS))
    expect(at).toEqual({ left: 40, top: 40 })
  })
})

describe('stepValue', () => {
  it('moves one step and lands on a multiple of it', () => {
    expect(stepValue(100, 1, 10, 50, 200)).toBe(110)
    expect(stepValue(100, -1, 10, 50, 200)).toBe(90)
    expect(stepValue(105, 1, 10, 50, 200)).toBe(110)
    expect(stepValue(105, -1, 10, 50, 200)).toBe(100)
  })

  it('stops at the ends', () => {
    expect(stepValue(200, 1, 10, 50, 200)).toBe(200)
    expect(stepValue(50, -1, 10, 50, 200)).toBe(50)
    expect(stepValue(80, 1, 10, 0, 80)).toBe(80)
  })
})
