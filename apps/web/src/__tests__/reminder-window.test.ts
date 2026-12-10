import { describe, it, expect } from 'vitest'
import {
  isReminderDue,
  minutesUntilStart,
  shouldRecordReminderReceipt,
  NOTIFICATIONS_CRON_INTERVAL_MINUTES,
  REMINDER_EARLY_MARGIN_MINUTES,
  REMINDER_QUERY_HORIZON_MINUTES,
  MAX_REMINDER_MINUTES,
} from '@/lib/reminder-window'

const MIN = 60 * 1000
const start = new Date('2026-12-10T18:00:00Z')
const at = (minutesBeforeStart: number) => new Date(start.getTime() - minutesBeforeStart * MIN)

/**
 * Simulates the cron: runs every `interval` minutes, run k arriving
 * `jitterMs(k)` late. Returns the time of the first run that finds the
 * reminder due (the only one that sends, thanks to the sent marker), or null.
 */
function firstDueRun(
  eventStart: Date,
  reminderMinutes: number,
  interval: number,
  jitterMs: (k: number) => number
): Date | null {
  const horizon = 180
  const firstRun =
    Math.floor((eventStart.getTime() - horizon * MIN) / (interval * MIN)) * interval * MIN
  for (let k = 0; k * interval <= horizon + interval; k++) {
    const now = new Date(firstRun + k * interval * MIN + jitterMs(k))
    if (isReminderDue(eventStart, reminderMinutes, now)) return now
  }
  return null
}

describe('isReminderDue', () => {
  it('opens the window one cadence plus grace before the stated reminder time', () => {
    expect(REMINDER_EARLY_MARGIN_MINUTES).toBe(NOTIFICATIONS_CRON_INTERVAL_MINUTES + 1)
    expect(isReminderDue(start, 15, at(21))).toBe(true)
    expect(isReminderDue(start, 15, at(21.5))).toBe(false)
    expect(isReminderDue(start, 5, at(11))).toBe(true)
    expect(isReminderDue(start, 5, at(11.5))).toBe(false)
    expect(isReminderDue(start, 60, at(66))).toBe(true)
    expect(isReminderDue(start, 60, at(67))).toBe(false)
  })

  it('stays due until the event starts, so a later run can retry', () => {
    expect(isReminderDue(start, 15, at(3))).toBe(true)
    expect(isReminderDue(start, 15, at(0))).toBe(false)
    expect(isReminderDue(start, 15, at(-1))).toBe(false)
  })

  it('looks far enough ahead for the largest reminder', () => {
    expect(REMINDER_QUERY_HORIZON_MINUTES).toBe(MAX_REMINDER_MINUTES + REMINDER_EARLY_MARGIN_MINUTES)
  })

  it('on a 5-minute cadence never sends a reminder late, nor more than m+6 minutes early', () => {
    const jitters: ((k: number) => number)[] = [
      () => 0,
      () => 2_000,
      () => 59_000,
      (k) => (k % 2 === 0 ? 0 : 55_000), // latency that varies between runs
      (k) => (k * 7_919) % 60_000,
    ]
    for (const m of [0, 1, 2, 5, 10, 15, 30, 60]) {
      // Event starts at 7-second steps across a full cadence.
      for (let offsetS = 0; offsetS < NOTIFICATIONS_CRON_INTERVAL_MINUTES * 60; offsetS += 7) {
        const eventStart = new Date(start.getTime() + offsetS * 1000)
        for (const jitter of jitters) {
          const sent = firstDueRun(eventStart, m, NOTIFICATIONS_CRON_INTERVAL_MINUTES, jitter)
          const label = `m=${m} offset=${offsetS}s`
          expect(sent, label).not.toBeNull()
          const minutesBefore = (eventStart.getTime() - sent!.getTime()) / MIN
          // Never after the stated reminder time (start - m)...
          expect(minutesBefore, label).toBeGreaterThanOrEqual(m)
          // ...and never more than m + 6 minutes before the start.
          expect(minutesBefore, label).toBeLessThanOrEqual(m + REMINDER_EARLY_MARGIN_MINUTES)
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

describe('shouldRecordReminderReceipt', () => {
  it('records a delivered push, and a member with nothing to deliver to', () => {
    expect(shouldRecordReminderReceipt({ lookupFailed: false, delivered: 1, failed: 0 })).toBe(true)
    expect(shouldRecordReminderReceipt({ lookupFailed: false, delivered: 1, failed: 1 })).toBe(true)
    expect(shouldRecordReminderReceipt({ lookupFailed: false, delivered: 0, failed: 0 })).toBe(true)
  })

  it('does not record a failed send, so the next run retries it', () => {
    expect(shouldRecordReminderReceipt({ lookupFailed: false, delivered: 0, failed: 2 })).toBe(false)
    expect(shouldRecordReminderReceipt({ lookupFailed: true, delivered: 0, failed: 0 })).toBe(false)
  })
})
