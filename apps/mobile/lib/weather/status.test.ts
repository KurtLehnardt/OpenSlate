import { describe, expect, it, vi } from 'vitest'
import { createWeatherStatus, placeKey } from './status'

describe('R11 the last failure, in memory', () => {
  it('holds one failure, tells subscribers, and clears', () => {
    const s = createWeatherStatus()
    const fn = vi.fn()
    const off = s.subscribe(fn)
    expect(s.get()).toBeNull()
    s.set({ place: placeKey(39.741, -104.981), code: 'timeout', message: 'm', at: 1 })
    expect(s.get()).toMatchObject({ place: '39.74,-104.98', code: 'timeout' })
    s.clear()
    s.clear() // no second notice
    expect(s.get()).toBeNull()
    expect(fn).toHaveBeenCalledTimes(2)
    off()
    s.set({ place: 'x', code: 'c', message: 'm', at: 2 })
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
