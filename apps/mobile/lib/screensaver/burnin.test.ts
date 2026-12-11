import { describe, expect, it } from 'vitest'
import { BURN_IN_POSITIONS, BURN_IN_STEP_MS, burnInPosition, burnInStep, placeBox, shouldGlide } from './burnin'

describe('burnInPosition', () => {
  it('stays put within a step and moves at the boundary', () => {
    const t0 = 10 * BURN_IN_STEP_MS
    expect(burnInPosition(t0)).toEqual(burnInPosition(t0 + BURN_IN_STEP_MS - 1))
    expect(burnInPosition(t0)).not.toEqual(burnInPosition(t0 + BURN_IN_STEP_MS))
  })

  it('moves every few minutes, not every minute and not every hour', () => {
    expect(BURN_IN_STEP_MS).toBeGreaterThanOrEqual(2 * 60_000)
    expect(BURN_IN_STEP_MS).toBeLessThanOrEqual(10 * 60_000)
  })

  it('visits every place and repeats', () => {
    const n = BURN_IN_POSITIONS.length
    const seen = new Set<string>()
    for (let i = 0; i < n; i++) seen.add(JSON.stringify(burnInPosition(i * BURN_IN_STEP_MS)))
    expect(seen.size).toBe(n)
    expect(burnInPosition(0)).toEqual(burnInPosition(n * BURN_IN_STEP_MS))
  })

  it('never stays in the same place for two steps in a row', () => {
    for (let i = 0; i < BURN_IN_POSITIONS.length * 2; i++) {
      expect(burnInPosition(i * BURN_IN_STEP_MS)).not.toEqual(burnInPosition((i + 1) * BURN_IN_STEP_MS))
    }
  })

  it('every place is inside the screen (fractions 0 to 1)', () => {
    for (const p of BURN_IN_POSITIONS) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(1)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeLessThanOrEqual(1)
    }
  })

  it('covers the whole screen: left, right, top and bottom all appear', () => {
    const xs = new Set(BURN_IN_POSITIONS.map((p) => p.x))
    const ys = new Set(BURN_IN_POSITIONS.map((p) => p.y))
    expect(xs.has(0) && xs.has(1)).toBe(true)
    expect(ys.has(0) && ys.has(1)).toBe(true)
  })

  it('handles a time before 1970 without a bad index', () => {
    expect(BURN_IN_POSITIONS).toContainEqual(burnInPosition(-5 * BURN_IN_STEP_MS))
    expect(burnInStep(-1)).toBe(-1)
  })

  it('is the same for the same time (a restart picks up in step)', () => {
    expect(burnInPosition(1_800_000_000_000)).toEqual(burnInPosition(1_800_000_000_000))
  })
})

describe('placeBox', () => {
  const screen = { width: 1000, height: 800 }
  const box = { width: 400, height: 200 }

  it('puts the box in the corners with the margin', () => {
    expect(placeBox({ x: 0, y: 0 }, screen, box, 32)).toEqual({ left: 32, top: 32 })
    expect(placeBox({ x: 1, y: 1 }, screen, box, 32)).toEqual({ left: 1000 - 400 - 32, top: 800 - 200 - 32 })
  })

  it('centres at 0.5', () => {
    expect(placeBox({ x: 0.5, y: 0.5 }, screen, box, 0)).toEqual({ left: 300, top: 300 })
  })

  it('pins a box larger than the screen to the margin', () => {
    expect(placeBox({ x: 1, y: 1 }, { width: 100, height: 100 }, { width: 300, height: 300 }, 10)).toEqual({ left: 10, top: 10 })
  })
})

describe('shouldGlide', () => {
  const base = { placed: true, lastStep: 5, step: 6, glideMs: 3000 }

  it('glides when the burn-in step moved on', () => {
    expect(shouldGlide(base)).toBe(true)
  })

  it('jumps when only the screen size changed (same step)', () => {
    expect(shouldGlide({ ...base, step: 5 })).toBe(false)
  })

  it('jumps for the first placement', () => {
    expect(shouldGlide({ ...base, placed: false })).toBe(false)
    expect(shouldGlide({ ...base, lastStep: null })).toBe(false)
  })

  it('jumps with Reduce Motion', () => {
    expect(shouldGlide({ ...base, glideMs: 0 })).toBe(false)
  })
})
