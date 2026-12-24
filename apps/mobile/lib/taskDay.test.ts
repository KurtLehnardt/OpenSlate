import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DAY_DEPENDENT_QUERY_KEYS,
  householdDayWindow,
  isCompletedToday,
  MIDNIGHT_MARGIN_MS,
  msUntilHouseholdMidnight,
  resetTaskDayWarnings,
} from './taskDay'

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

describe('msUntilHouseholdMidnight', () => {
  const H = 3_600_000
  const at = (iso: string) => new Date(iso)

  it('counts to the next local midnight on an ordinary day', () => {
    // 22:00 EDT (UTC-4) -> midnight is 04:00Z.
    expect(msUntilHouseholdMidnight(at('2026-06-16T02:00:00.000Z'), 'America/New_York')).toBe(2 * H + MIDNIGHT_MARGIN_MS)
  })

  it('is a full day at exactly midnight and a millisecond just before it', () => {
    expect(msUntilHouseholdMidnight(at('2026-06-16T04:00:00.000Z'), 'America/New_York')).toBe(24 * H + MIDNIGHT_MARGIN_MS)
    expect(msUntilHouseholdMidnight(at('2026-06-16T03:59:59.999Z'), 'America/New_York')).toBe(1 + MIDNIGHT_MARGIN_MS)
  })

  it('follows a 23-hour spring-forward day (New York, 2026-03-08)', () => {
    expect(msUntilHouseholdMidnight(at('2026-03-08T05:00:00.000Z'), 'America/New_York')).toBe(23 * H + MIDNIGHT_MARGIN_MS)
  })

  it('follows a 25-hour fall-back day (New York, 2026-11-01)', () => {
    expect(msUntilHouseholdMidnight(at('2026-11-01T04:00:00.000Z'), 'America/New_York')).toBe(25 * H + MIDNIGHT_MARGIN_MS)
  })

  it('follows southern-hemisphere DST (Auckland: 25h on 2026-04-05, 23h on 2026-09-27)', () => {
    expect(msUntilHouseholdMidnight(at('2026-04-04T11:00:00.000Z'), 'Pacific/Auckland')).toBe(25 * H + MIDNIGHT_MARGIN_MS)
    expect(msUntilHouseholdMidnight(at('2026-09-26T12:00:00.000Z'), 'Pacific/Auckland')).toBe(23 * H + MIDNIGHT_MARGIN_MS)
  })

  it('uses the household zone, not the device zone', () => {
    const now = at('2026-06-16T02:00:00.000Z')
    expect(msUntilHouseholdMidnight(now, 'UTC')).toBe(22 * H + MIDNIGHT_MARGIN_MS)
    expect(msUntilHouseholdMidnight(now, 'Pacific/Auckland')).toBe(10 * H + MIDNIGHT_MARGIN_MS)
  })

  it('never throws for an unusable zone and stays within a day', () => {
    resetTaskDayWarnings()
    const ms = msUntilHouseholdMidnight(at('2026-06-16T02:00:00.000Z'), 'Not/AZone')
    expect(ms).toBeGreaterThan(0)
    expect(ms).toBeLessThanOrEqual(25 * H + MIDNIGHT_MARGIN_MS) // timing-guard: ok a computed span until midnight, not a measured time
  })

  it('marks the tasks query as day-dependent', () => {
    expect(DAY_DEPENDENT_QUERY_KEYS).toContain('tasks')
  })
})

describe('recurring task across the household-day boundary (Denver, DST week)', () => {
  // America/Denver: MDT (UTC-6) from 2026-03-08. Local midnight on Mar 10 is
  // 2026-03-10T06:00:00Z, so a completion at 05:30Z is 23:30 on Mar 9.
  const tz = 'America/Denver'
  const lateMonday = '2026-03-10T05:30:00.000Z' // Mon Mar 9, 23:30 local
  const earlyTuesday = '2026-03-10T06:30:00.000Z' // Tue Mar 10, 00:30 local

  it('a completion just before local midnight is not "today" once the next day starts', async () => {
    const { groupTasksByCategory } = await import('./tasks-group')
    const task = (done: boolean) => ({
      id: 't', category: 'Morning', assigned_member_id: 'm1', isCompletedToday: done,
    })
    const monday = new Date('2026-03-10T05:45:00.000Z') // 23:45 Mon local
    const tuesday = new Date('2026-03-10T06:15:00.000Z') // 00:15 Tue local
    expect(isCompletedToday([lateMonday], tz, monday)).toBe(true)
    expect(isCompletedToday([lateMonday], tz, tuesday)).toBe(false)
    const countAt = (now: Date, at: string) =>
      groupTasksByCategory([task(isCompletedToday([at], tz, now))], 'm1')[0].done
    expect(countAt(monday, lateMonday)).toBe(1)
    expect(countAt(tuesday, lateMonday)).toBe(0)
    // The same task done early on Tuesday counts on Tuesday, not on Monday night.
    expect(countAt(tuesday, earlyTuesday)).toBe(1)
    expect(countAt(monday, earlyTuesday)).toBe(0)
  })

  it('a shared recurring task resets per member at the boundary', async () => {
    const { groupTasksByCategory } = await import('./tasks-group')
    const byAt = (now: Date) =>
      [['m1', lateMonday], ['m2', earlyTuesday]]
        .filter(([, at]) => isCompletedToday([at], tz, now))
        .map(([m]) => m)
    const shared = (now: Date) => {
      const by = byAt(now)
      return { id: 's', category: 'Morning', assigned_member_id: 'm1', memberIds: ['m1', 'm2'], isCompletedToday: by.length > 0, completedTodayBy: by }
    }
    const monday = new Date('2026-03-10T05:45:00.000Z')
    const tuesday = new Date('2026-03-10T06:15:00.000Z')
    const late = new Date('2026-03-10T07:00:00.000Z')
    expect(groupTasksByCategory([shared(monday)], 'm1')[0].done).toBe(1)
    expect(groupTasksByCategory([shared(tuesday)], 'm1')[0].done).toBe(0)
    expect(groupTasksByCategory([shared(late)], 'm2')[0].done).toBe(1)
    expect(groupTasksByCategory([shared(late)], 'm1')[0].done).toBe(0)
  })
})
