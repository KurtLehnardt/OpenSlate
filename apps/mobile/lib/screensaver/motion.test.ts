import { describe, expect, it } from 'vitest'
import { INTERVAL_SECONDS_OPTIONS } from './settings'
import { CLOCK_GLIDE_MS, CROSSFADE_MS, REDUCED_MIN_INTERVAL_SECONDS, clockGlideMs, crossfadeMs, effectiveIntervalMs } from './motion'

describe('Reduce Motion off', () => {
  it('uses the chosen interval and the full animations', () => {
    for (const s of INTERVAL_SECONDS_OPTIONS) expect(effectiveIntervalMs(s, false)).toBe(s * 1000)
    expect(crossfadeMs(false)).toBe(CROSSFADE_MS)
    expect(clockGlideMs(false)).toBe(CLOCK_GLIDE_MS)
  })

  it('the crossfade is shorter than the shortest interval', () => {
    expect(CROSSFADE_MS).toBeLessThan(Math.min(...INTERVAL_SECONDS_OPTIONS) * 1000)
  })
})

describe('Reduce Motion on', () => {
  it('no crossfade and no glide', () => {
    expect(crossfadeMs(true)).toBe(0)
    expect(clockGlideMs(true)).toBe(0)
  })

  it('every interval is longer than without it', () => {
    for (const s of INTERVAL_SECONDS_OPTIONS) expect(effectiveIntervalMs(s, true)).toBeGreaterThan(effectiveIntervalMs(s, false))
  })

  it('doubles, with a floor', () => {
    expect(effectiveIntervalMs(10, true)).toBe(REDUCED_MIN_INTERVAL_SECONDS * 1000)
    expect(effectiveIntervalMs(20, true)).toBe(REDUCED_MIN_INTERVAL_SECONDS * 1000)
    expect(effectiveIntervalMs(30, true)).toBe(60_000)
    expect(effectiveIntervalMs(60, true)).toBe(120_000)
  })
})
