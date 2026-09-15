import { describe, it, expect } from 'vitest'
import {
  expandRecurringEvents,
  buildRRule,
  describeRecurrence,
} from '../utils/recurrence'
import type { Event } from '../types/database'

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: 'evt-1',
    household_id: 'hh-1',
    title: 'Test Event',
    description: null,
    start_time: '2025-03-10T09:00:00.000Z',
    end_time: '2025-03-10T10:00:00.000Z',
    all_day: false,
    member_id: null,
    location: null,
    color_override: null,
    recurrence_rule: null,
    reminder_minutes: null,
    google_event_id: null,
    created_at: '2025-03-01T00:00:00.000Z',
    ...overrides,
  } as Event
}

describe('expandRecurringEvents', () => {
  it('passes non-recurring events through unchanged', () => {
    const event = makeEvent()
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01'),
      new Date('2025-03-31')
    )
    expect(result).toHaveLength(1)
    expect(result[0].isRecurrenceInstance).toBe(false)
    expect(result[0].event).toBe(event)
  })

  it('expands daily recurring events within range', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: '2025-03-01T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=DAILY',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-05T23:59:59Z')
    )
    expect(result.length).toBeGreaterThanOrEqual(5)
    result.forEach((inst) => {
      expect(inst.isRecurrenceInstance).toBe(true)
      expect(inst.event.id).toBe('evt-1')
    })
  })

  it('expands weekly recurring events', () => {
    const event = makeEvent({
      start_time: '2025-03-03T09:00:00.000Z', // Monday
      end_time: '2025-03-03T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=WEEKLY',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-31T23:59:59Z')
    )
    // Should have ~4-5 weekly occurrences in March
    expect(result.length).toBeGreaterThanOrEqual(4)
    expect(result.length).toBeLessThanOrEqual(5)
  })

  it('expands monthly recurring events', () => {
    const event = makeEvent({
      start_time: '2025-01-15T09:00:00.000Z',
      end_time: '2025-01-15T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=MONTHLY',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-01-01T00:00:00Z'),
      new Date('2025-06-30T23:59:59Z')
    )
    expect(result.length).toBe(6)
  })

  it('expands yearly recurring events', () => {
    const event = makeEvent({
      start_time: '2023-06-15T09:00:00.000Z',
      end_time: '2023-06-15T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=YEARLY',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2023-01-01T00:00:00Z'),
      new Date('2026-12-31T23:59:59Z')
    )
    expect(result.length).toBe(4) // 2023, 2024, 2025, 2026
  })

  it('respects COUNT limit', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: '2025-03-01T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=3',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-31T23:59:59Z')
    )
    expect(result).toHaveLength(3)
  })

  it('respects UNTIL limit', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: '2025-03-01T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=DAILY;UNTIL=20250305T235959Z',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-31T23:59:59Z')
    )
    expect(result.length).toBeLessThanOrEqual(5)
  })

  it('preserves event duration for each instance', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: '2025-03-01T11:30:00.000Z', // 2.5 hours
      recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=2',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-31T23:59:59Z')
    )
    for (const inst of result) {
      const durationMs =
        inst.instanceEnd!.getTime() - inst.instanceStart.getTime()
      expect(durationMs).toBe(2.5 * 60 * 60 * 1000)
    }
  })

  it('handles events with no end_time', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: null,
      recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=2',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01T00:00:00Z'),
      new Date('2025-03-31T23:59:59Z')
    )
    for (const inst of result) {
      expect(inst.instanceEnd).toBeNull()
    }
  })

  it('returns instances sorted by start time', () => {
    const events = [
      makeEvent({
        id: 'late',
        start_time: '2025-03-15T09:00:00.000Z',
      }),
      makeEvent({
        id: 'early',
        start_time: '2025-03-05T09:00:00.000Z',
      }),
    ]
    const result = expandRecurringEvents(
      events,
      new Date('2025-03-01'),
      new Date('2025-03-31')
    )
    for (let i = 1; i < result.length; i++) {
      expect(result[i].instanceStart.getTime()).toBeGreaterThanOrEqual(
        result[i - 1].instanceStart.getTime()
      )
    }
  })

  it('falls back to non-recurring if RRULE parsing fails', () => {
    const event = makeEvent({
      recurrence_rule: 'INVALID_RRULE_STRING',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-01'),
      new Date('2025-03-31')
    )
    expect(result).toHaveLength(1)
    expect(result[0].isRecurrenceInstance).toBe(false)
  })

  it('excludes instances outside the date range', () => {
    const event = makeEvent({
      start_time: '2025-03-01T09:00:00.000Z',
      end_time: '2025-03-01T10:00:00.000Z',
      recurrence_rule: 'RRULE:FREQ=DAILY',
    })
    const result = expandRecurringEvents(
      [event],
      new Date('2025-03-10T00:00:00Z'),
      new Date('2025-03-12T23:59:59Z')
    )
    for (const inst of result) {
      expect(inst.instanceStart.getTime()).toBeGreaterThanOrEqual(
        new Date('2025-03-10T00:00:00Z').getTime()
      )
      expect(inst.instanceStart.getTime()).toBeLessThanOrEqual(
        new Date('2025-03-12T23:59:59Z').getTime()
      )
    }
  })
})

describe('buildRRule', () => {
  it('builds a simple daily rule', () => {
    expect(buildRRule({ frequency: 'DAILY' })).toBe('RRULE:FREQ=DAILY')
  })

  it('builds a weekly rule with interval', () => {
    expect(buildRRule({ frequency: 'WEEKLY', interval: 2 })).toBe(
      'RRULE:FREQ=WEEKLY;INTERVAL=2'
    )
  })

  it('ignores interval of 1', () => {
    expect(buildRRule({ frequency: 'MONTHLY', interval: 1 })).toBe(
      'RRULE:FREQ=MONTHLY'
    )
  })

  it('includes COUNT when specified', () => {
    expect(buildRRule({ frequency: 'DAILY', count: 10 })).toBe(
      'RRULE:FREQ=DAILY;COUNT=10'
    )
  })

  it('includes UNTIL when specified (and no COUNT)', () => {
    const until = new Date('2025-12-31T00:00:00Z')
    const result = buildRRule({ frequency: 'YEARLY', until })
    expect(result).toBe('RRULE:FREQ=YEARLY;UNTIL=20251231T235959Z')
  })

  it('COUNT takes priority over UNTIL', () => {
    const result = buildRRule({
      frequency: 'DAILY',
      count: 5,
      until: new Date('2025-12-31'),
    })
    expect(result).toContain('COUNT=5')
    expect(result).not.toContain('UNTIL')
  })
})

describe('describeRecurrence', () => {
  it('describes a daily rule in human-readable text', () => {
    const text = describeRecurrence('RRULE:FREQ=DAILY')
    expect(text.toLowerCase()).toContain('day')
  })

  it('describes a weekly rule', () => {
    const text = describeRecurrence('RRULE:FREQ=WEEKLY')
    expect(text.toLowerCase()).toContain('week')
  })

  it('returns fallback for invalid RRULE', () => {
    expect(describeRecurrence('INVALID')).toBe('Custom recurrence')
  })
})
