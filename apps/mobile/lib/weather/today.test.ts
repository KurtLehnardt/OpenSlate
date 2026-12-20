import { describe, expect, it } from 'vitest'
import { readZone } from './parse'
import { zoneToday } from './today'

const at = (iso: string) => Date.parse(iso)

describe('R12 "today" at the forecast place', () => {
  it('uses the place zone name: a place a day ahead of the household', () => {
    // 2026-12-20 20:00 in Denver is already 2026-12-21 in Auckland.
    const now = at('2026-12-21T03:00:00Z')
    expect(zoneToday(readZone('America/Denver', -25200), now)).toBe('2026-12-20')
    expect(zoneToday(readZone('Pacific/Auckland', 46800), now)).toBe('2026-12-21')
  })

  it('follows daylight saving through the name, where the stored offset would be stale', () => {
    const summer = at('2026-07-01T05:30:00Z')
    expect(zoneToday(readZone('America/Denver', -25200), summer)).toBe('2026-06-30')
    // An offset saved in winter (-7h) with no name reads one hour off in summer; the name is preferred.
    expect(zoneToday({ name: 'America/Denver', offsetSeconds: -25200 }, at('2026-07-01T06:30:00Z'))).toBe('2026-07-01')
  })

  it('falls back to the offset when the name is missing or unknown', () => {
    const now = at('2026-12-21T03:00:00Z')
    expect(zoneToday({ name: null, offsetSeconds: 46800 }, now)).toBe('2026-12-21')
    expect(zoneToday({ name: 'Not/AZone', offsetSeconds: -25200 }, now)).toBe('2026-12-20')
  })

  it('is null with no usable zone, so the caller uses the household day', () => {
    expect(zoneToday(null, 1)).toBeNull()
    expect(zoneToday({ name: null, offsetSeconds: null }, at('2026-12-21T03:00:00Z'))).toBeNull()
    expect(zoneToday(readZone('x', 'y'), at('2026-12-21T03:00:00Z'))).toBeNull()
  })
})
