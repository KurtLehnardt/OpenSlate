import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannedNotification } from './planner'
import { MIN_RESCHEDULE_DELAY_MS, nextHouseholdMidnight, nextRescheduleAt } from './schedule-timer'

const NY = 'America/New_York'
const n = (at: string): PlannedNotification => ({
  id: at,
  fireAt: new Date(at),
  title: 't',
  body: 'b',
  data: { kind: 'event', url: '/x' },
})

// 2026-01-15 10:00 EST.
const NOW = new Date('2026-01-15T15:00:00Z')

describe('nextRescheduleAt', () => {
  it('is household midnight when the plan runs past it', () => {
    expect(nextHouseholdMidnight(NOW, NY).toISOString()).toBe('2026-01-16T05:00:00.000Z')
    expect(nextRescheduleAt([n('2026-01-15T20:00:00Z'), n('2026-01-20T20:00:00Z')], NOW, NY).toISOString()).toBe(
      '2026-01-16T05:00:00.000Z'
    )
  })

  it('is the last planned fire time when that comes first (the cap ran out)', () => {
    // Unsorted on purpose: the max wins, not the last element.
    const plan = [n('2026-01-15T22:00:00Z'), n('2026-01-15T17:00:00Z')]
    expect(nextRescheduleAt(plan, NOW, NY).toISOString()).toBe('2026-01-15T22:00:00.000Z')
  })

  it('is midnight for an empty plan', () => {
    expect(nextRescheduleAt([], NOW, NY).toISOString()).toBe('2026-01-16T05:00:00.000Z')
  })

  it('never sooner than a minute from now', () => {
    expect(nextRescheduleAt([n('2026-01-15T15:00:05Z')], NOW, NY).getTime()).toBe(NOW.getTime() + MIN_RESCHEDULE_DELAY_MS)
  })

  it('midnight is the next household midnight on DST days (23-hour day)', () => {
    const now = new Date('2026-03-08T12:00:00Z') // 08:00 EDT on spring-forward day
    expect(nextHouseholdMidnight(now, NY).toISOString()).toBe('2026-03-09T04:00:00.000Z')
  })

  describe('as a re-arming timer', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('fires at the computed instant and can be re-armed from the new "now"', () => {
      vi.setSystemTime(NOW)
      const run = vi.fn()
      const arm = (plan: PlannedNotification[]) => {
        const now = new Date()
        setTimeout(run, nextRescheduleAt(plan, now, NY).getTime() - now.getTime())
      }
      arm([n('2026-01-15T17:00:00Z')])
      vi.advanceTimersByTime(2 * 3_600_000 - 1)
      expect(run).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(run).toHaveBeenCalledTimes(1)
      // Next run: nothing planned, wait for midnight (05:00Z next day).
      arm([])
      vi.advanceTimersByTime(12 * 3_600_000) // 17:00Z + 12h = 05:00Z
      expect(run).toHaveBeenCalledTimes(2)
    })
  })
})
