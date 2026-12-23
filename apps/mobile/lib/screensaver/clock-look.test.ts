import { describe, expect, it } from 'vitest'
import { BURN_IN_MARGIN, BURN_IN_POSITIONS, placeBox } from './burnin'
import {
  CLOCK_BASE,
  NO_INSETS,
  MIN_FIT,
  PIN_DRIFT,
  clockFit,
  clockLook,
  clockMargins,
  pinnedDrift,
  pinnedMargins,
  pinnedPlace,
  placeBoxWithMargins,
  placeClock,
  stepValue,
  withPanelPadding,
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

  it('placeBoxWithMargins itself does not shrink: a box bigger than the room starts at the margin and runs past the far edges', () => {
    const at = placeBoxWithMargins({ x: 1, y: 1 }, { width: 300, height: 300 }, { width: 400, height: 400 }, clockMargins(NO_INSETS))
    expect(at).toEqual({ left: 40, top: 40 })
    expect(at.left + 400).toBeGreaterThan(300)
  })
})

describe('clockFit and placeClock: a clock too big for the room is scaled down, never run off the screen', () => {
  const margins = clockMargins({ left: 59, top: 0, right: 59, bottom: 21 })
  const phone = { width: 852, height: 393 }

  it('is 1 when the clock fits (so the default look is untouched), and while nothing is measured', () => {
    expect(clockFit({ width: 500, height: 200 }, phone, margins)).toBe(1)
    expect(clockFit({ width: 0, height: 0 }, phone, margins)).toBe(1)
    expect(clockFit({ width: 500, height: 200 }, { width: 0, height: 0 }, margins)).toBe(1)
  })

  it('shrinks to the narrower axis: width, height, or both', () => {
    // Room: 852 - 59 - 59 = 734 wide, and 393 - 40 - 40 = 313 tall.
    expect(clockFit({ width: 1468, height: 100 }, phone, margins)).toBeCloseTo(0.5)
    expect(clockFit({ width: 100, height: 626 }, phone, margins)).toBeCloseTo(0.5)
    expect(clockFit({ width: 1468, height: 1252 }, phone, margins)).toBeCloseTo(0.25)
  })

  it('never goes below MIN_FIT, even with no room at all', () => {
    expect(clockFit({ width: 500, height: 500 }, { width: 50, height: 50 }, margins)).toBe(MIN_FIT)
  })

  it.each(CLOCK_POSITIONS.filter((p) => p !== 'auto'))('%s: a huge clock lands inside the margins on a notched phone, both orientations', (position) => {
    const place = pinnedPlace(position)!
    const cases = [
      { area: { width: 393, height: 852 }, insets: { left: 0, top: 59, right: 0, bottom: 34 } },
      { area: { width: 852, height: 393 }, insets: { left: 59, top: 0, right: 59, bottom: 21 } },
      { area: { width: 1366, height: 1024 }, insets: NO_INSETS },
    ]
    for (const c of cases) {
      const m = pinnedMargins(c.insets)
      for (const box of [{ width: 300, height: 120 }, { width: 1500, height: 560 }, { width: 3000, height: 1200 }]) {
        const at = placeClock(place, c.area, box, m)
        const w = box.width * at.fit
        const h = box.height * at.fit
        expect(at.left).toBeGreaterThanOrEqual(c.insets.left)
        expect(at.top).toBeGreaterThanOrEqual(c.insets.top)
        expect(at.left + w).toBeLessThanOrEqual(c.area.width - c.insets.right + 1e-6)
        expect(at.top + h).toBeLessThanOrEqual(c.area.height - c.insets.bottom + 1e-6)
        // The hop stays inside the safe area too.
        for (let step = 0; step < 8; step++) {
          const d = pinnedDrift(step)
          expect(at.left + d.x).toBeGreaterThanOrEqual(c.insets.left)
          expect(at.top + d.y).toBeGreaterThanOrEqual(c.insets.top)
          expect(at.left + d.x + w).toBeLessThanOrEqual(c.area.width - c.insets.right + 1e-6)
          expect(at.top + d.y + h).toBeLessThanOrEqual(c.area.height - c.insets.bottom + 1e-6)
        }
      }
    }
  })

  it('the old failing case: iPhone landscape at 170 percent (box about 348 tall at 160) no longer reaches the home indicator', () => {
    const at = placeClock({ x: 0, y: 0 }, phone, { width: 700, height: 410 }, pinnedMargins({ left: 59, top: 0, right: 59, bottom: 21 }))
    expect(at.fit).toBeLessThan(1)
    expect(at.top + 410 * at.fit).toBeLessThanOrEqual(393 - 21)
  })

  it('the caption reserve is kept by passing the shorter area', () => {
    const at = placeClock({ x: 0.5, y: 1 }, { width: 1024, height: 768 - 96 }, { width: 400, height: 900 }, clockMargins(NO_INSETS))
    expect(at.top + 900 * at.fit).toBeLessThanOrEqual(768 - 96 - 40 + 1e-6)
  })
})

describe('panel padding', () => {
  it('a margin is never smaller than the panel padding, and equals the margin when padding is smaller (the default)', () => {
    const m = clockMargins(NO_INSETS)
    expect(withPanelPadding(m, 24, 14)).toEqual(m)
    expect(withPanelPadding(m, 48, 28)).toEqual({ left: 48, right: 48, top: 40, bottom: 40 })
    expect(withPanelPadding(m, 60, 60)).toEqual({ left: 60, right: 60, top: 60, bottom: 60 })
  })
})

describe('pinned hop', () => {
  it('moves 8 points around the pinned place, in a ring, and comes back', () => {
    expect(PIN_DRIFT).toBeGreaterThanOrEqual(6)
    expect(PIN_DRIFT).toBeLessThanOrEqual(10)
    expect(pinnedDrift(0)).toEqual({ x: 0, y: 0 })
    const seen = new Set<string>()
    for (let step = 0; step < 8; step++) {
      const d = pinnedDrift(step)
      expect(Math.abs(d.x)).toBeLessThanOrEqual(PIN_DRIFT)
      expect(Math.abs(d.y)).toBeLessThanOrEqual(PIN_DRIFT)
      seen.add(`${d.x},${d.y}`)
    }
    expect(seen.size).toBe(8)
    expect(pinnedDrift(8)).toEqual(pinnedDrift(0))
    expect(pinnedDrift(-3)).toEqual(pinnedDrift(5))
  })

  it('the pinned margins are the safe margins plus room for the hop', () => {
    expect(pinnedMargins(NO_INSETS)).toEqual({ left: 48, top: 48, right: 48, bottom: 48 })
  })

  it('with a panel, the pinned margin holds the panel outside the inset (inset + padding), not inside the hop room', () => {
    const pad = { horizontal: 48, vertical: 28 }
    // iPad: padding 48 beats the 40 margin.
    expect(pinnedMargins(NO_INSETS, pad)).toEqual({ left: 56, top: 48, right: 56, bottom: 48 })
    // Phone in landscape: inset 59 + 48.
    expect(pinnedMargins({ left: 59, top: 0, right: 59, bottom: 21 }, pad)).toEqual({ left: 115, top: 48, right: 115, bottom: 57 })
    // At the default size (24 x 14) an iPad's margin is unchanged.
    expect(pinnedMargins(NO_INSETS, { horizontal: 24, vertical: 14 })).toEqual(pinnedMargins(NO_INSETS))
  })

  it('the panel stays at least 0 from every screen edge and outside the insets at every size, for every pinned place and hop', () => {
    const cases = [
      { area: { width: 1024, height: 768 }, insets: NO_INSETS },
      { area: { width: 852, height: 393 }, insets: { left: 59, top: 0, right: 59, bottom: 21 } },
      { area: { width: 393, height: 852 }, insets: { left: 0, top: 59, right: 0, bottom: 34 } },
    ]
    for (const c of cases) {
      for (const k of [1, 1.5, 2]) {
        const pad = { horizontal: 24 * k, vertical: 14 * k }
        const m = pinnedMargins(c.insets, pad)
        for (const position of CLOCK_POSITIONS.filter((p) => p !== 'auto')) {
          const box = { width: 620 * k, height: 220 * k }
          const at = placeClock(pinnedPlace(position)!, c.area, box, m)
          for (let step = 0; step < 8; step++) {
            const d = pinnedDrift(step)
            const left = at.left + d.x - pad.horizontal * at.fit
            const top = at.top + d.y - pad.vertical * at.fit
            const right = at.left + d.x + box.width * at.fit + pad.horizontal * at.fit
            const bottom = at.top + d.y + box.height * at.fit + pad.vertical * at.fit
            expect(left).toBeGreaterThanOrEqual(c.insets.left - 1e-6)
            expect(top).toBeGreaterThanOrEqual(c.insets.top - 1e-6)
            expect(right).toBeLessThanOrEqual(c.area.width - c.insets.right + 1e-6)
            expect(bottom).toBeLessThanOrEqual(c.area.height - c.insets.bottom + 1e-6)
          }
        }
      }
    }
  })
})

describe('very transparent panel keeps a shadow', () => {
  const s = (patch: object) => ({ ...SCREENSAVER_DEFAULTS, ...patch })

  it('over a photo with the panel under 30 percent opaque, Off becomes Soft', () => {
    expect(clockLook(s({ clockShadow: 'off', clockBackgroundTransparency: 80 }), true).shadow).toEqual({ radius: 8, offsetY: 1 })
    expect(clockLook(s({ clockShadow: 'off', clockBackgroundTransparency: 100 }), true).shadow).not.toBeNull()
  })

  it('Off stays off with a clearer-than-30-percent panel, on black, and Strong is not weakened', () => {
    expect(clockLook(s({ clockShadow: 'off', clockBackgroundTransparency: 70 }), true).shadow).toBeNull()
    expect(clockLook(s({ clockShadow: 'off', clockBackgroundTransparency: 100 }), false).shadow).toBeNull()
    expect(clockLook(s({ clockShadow: 'strong', clockBackgroundTransparency: 100 }), true).shadow!.radius).toBe(16)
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
