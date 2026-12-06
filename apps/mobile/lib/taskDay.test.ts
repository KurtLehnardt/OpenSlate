import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { householdDayWindow, isCompletedToday, resetTaskDayWarnings } from './taskDay'

describe('householdDayWindow', () => {
  it('is the household calendar day as UTC instants', () => {
    const w = householdDayWindow('Asia/Tokyo', new Date('2026-12-06T20:00:00Z')) // 05:00 on the 7th in Tokyo
    expect(w).toEqual({ startIso: '2026-12-06T15:00:00.000Z', endIso: '2026-12-07T15:00:00.000Z' })
  })

  it('isCompletedToday uses the household day', () => {
    const now = new Date('2026-12-06T20:00:00Z')
    expect(isCompletedToday(['2026-12-06T16:00:00.000Z'], 'Asia/Tokyo', now)).toBe(true)
    expect(isCompletedToday(['2026-12-06T14:00:00.000Z'], 'Asia/Tokyo', now)).toBe(false)
  })
})

describe('invalid households.timezone fallback', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    resetTaskDayWarnings()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => warn.mockRestore())

  it('falls back to the device zone and warns once, not per call', () => {
    const now = new Date('2026-12-06T20:00:00Z')
    const first = householdDayWindow('Not/AZone', now)
    householdDayWindow('Not/AZone', now)
    isCompletedToday(['2026-12-06T16:00:00.000Z'], 'Not/AZone', now)
    expect(first.startIso < first.endIso).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toMatch(/Not\/AZone/)
  })

  it('warns again for a different invalid zone', () => {
    householdDayWindow('Not/AZone')
    householdDayWindow('Also/Bad')
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
