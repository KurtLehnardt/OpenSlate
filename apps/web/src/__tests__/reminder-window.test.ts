import { describe, it, expect } from 'vitest'
import {
  isReminderDue,
  minutesUntilStart,
  NOTIFICATIONS_CRON_INTERVAL_MINUTES,
  MIN_REMINDER_LEAD_MINUTES,
} from '@/lib/reminder-window'

const MIN = 60 * 1000
const start = new Date('2026-12-10T18:00:00Z')
const at = (minutesBeforeStart: number) => new Date(start.getTime() - minutesBeforeStart * MIN)

/**
 * Simulates the cron: runs every `interval` minutes, each one `jitterMs` late,
 * and reports whether any run found the reminder due. The sent marker means the
 * first due run is the only one that sends, so "some run is due" is exactly
 * "the reminder is sent".
 */
function someRunIsDue(
  eventStart: Date,
  reminderMinutes: number,
  interval: number,
  jitterMs: (k: number) => number
): boolean {
  const horizon = 120
  const firstRun = Math.floor((eventStart.getTime() - horizon * MIN) / (interval * MIN)) * interval * MIN
  for (let k = 0; k * interval <= horizon + interval; k++) {
    const now = new Date(firstRun + k * interval * MIN + jitterMs(k))
    if (isReminderDue(eventStart, reminderMinutes, now)) return true
  }
  return false
}

describe('isReminderDue', () => {
  it('keeps the original semantics for reminders wider than one cadence plus grace', () => {
    expect(isReminderDue(start, 15, at(16))).toBe(false)
    expect(isReminderDue(start, 15, at(15))).toBe(true)
    expect(isReminderDue(start, 15, at(11))).toBe(true) // caught up by a late run
    expect(isReminderDue(start, 60, at(60))).toBe(true)
    expect(isReminderDue(start, 60, at(61))).toBe(false)
  })

  it('is never due once the event has started', () => {
    expect(isReminderDue(start, 15, at(0))).toBe(false)
    expect(isReminderDue(start, 15, at(-1))).toBe(false)
  })

  it('widens short windows to one cadence plus grace', () => {
    expect(MIN_REMINDER_LEAD_MINUTES).toBe(NOTIFICATIONS_CRON_INTERVAL_MINUTES + 1)
    expect(isReminderDue(start, 5, at(6))).toBe(true)
    expect(isReminderDue(start, 5, at(6.5))).toBe(false)
    expect(isReminderDue(start, 1, at(6))).toBe(true)
    expect(isReminderDue(start, 0, at(3))).toBe(true)
  })

  it('never skips a reminder offered by the UI at a 5-minute cadence, even with dispatch latency', () => {
    const jitters: ((k: number) => number)[] = [
      () => 0,
      () => 2_000,
      () => 59_000,
      (k) => (k % 2 === 0 ? 0 : 55_000), // latency that varies between runs
      (k) => (k * 7_919) % 60_000,
    ]
    for (const reminderMinutes of [1, 2, 5, 10, 15, 30, 60]) {
      // Event starts at every second offset across a full cadence.
      for (let offsetS = 0; offsetS < NOTIFICATIONS_CRON_INTERVAL_MINUTES * 60; offsetS += 7) {
        const eventStart = new Date(start.getTime() + offsetS * 1000)
        for (const jitter of jitters) {
          expect(
            someRunIsDue(eventStart, reminderMinutes, NOTIFICATIONS_CRON_INTERVAL_MINUTES, jitter),
            `m=${reminderMinutes} offset=${offsetS}s`
          ).toBe(true)
        }
      }
    }
  })
})

describe('minutesUntilStart', () => {
  it('reports the real time left, at least one minute', () => {
    expect(minutesUntilStart(start, at(15))).toBe(15)
    expect(minutesUntilStart(start, at(11.2))).toBe(11)
    expect(minutesUntilStart(start, at(0.2))).toBe(1)
  })
})
