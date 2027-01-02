import type { Event } from '../types/database'
import { ruleDates, ruleInWords } from './rule-dates'

export interface RecurrenceEventInstance {
  /** The parent event data */
  event: Event
  /** The start time of this specific occurrence */
  instanceStart: Date
  /** The end time of this specific occurrence */
  instanceEnd: Date | null
  /** Whether this is an expanded recurring instance (vs original) */
  isRecurrenceInstance: boolean
}

/**
 * Expands recurring events into individual occurrences within the given date range.
 * Non-recurring events pass through unchanged.
 */
export function expandRecurringEvents(
  events: Event[],
  rangeStart: Date,
  rangeEnd: Date
): RecurrenceEventInstance[] {
  const instances: RecurrenceEventInstance[] = []

  for (const event of events) {
    if (!event.recurrence_rule) {
      // Non-recurring: pass through as-is
      instances.push({
        event,
        instanceStart: new Date(event.start_time),
        instanceEnd: event.end_time ? new Date(event.end_time) : null,
        isRecurrenceInstance: false,
      })
      continue
    }

    // Parse the RRULE and expand occurrences
    try {
      const eventStart = new Date(event.start_time)
      const duration = event.end_time
        ? new Date(event.end_time).getTime() - eventStart.getTime()
        : 0

      for (const occurrence of ruleDates(event.recurrence_rule, eventStart, rangeStart, rangeEnd)) {
        instances.push({
          event,
          instanceStart: occurrence,
          instanceEnd: duration
            ? new Date(occurrence.getTime() + duration)
            : null,
          isRecurrenceInstance: true,
        })
      }
    } catch {
      // A rule that cannot be read or used (rule-dates.ts): treat as non-recurring
      instances.push({
        event,
        instanceStart: new Date(event.start_time),
        instanceEnd: event.end_time ? new Date(event.end_time) : null,
        isRecurrenceInstance: false,
      })
    }
  }

  // Sort by instance start time
  instances.sort(
    (a, b) => a.instanceStart.getTime() - b.instanceStart.getTime()
  )

  return instances
}

/**
 * Builds an RRULE string from simple recurrence options.
 */
export function buildRRule(options: {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval?: number
  count?: number
  until?: Date
}): string {
  const parts = [`FREQ=${options.frequency}`]

  if (options.interval && options.interval > 1) {
    parts.push(`INTERVAL=${options.interval}`)
  }

  if (options.count) {
    parts.push(`COUNT=${options.count}`)
  } else if (options.until) {
    const y = options.until.getUTCFullYear()
    const m = String(options.until.getUTCMonth() + 1).padStart(2, '0')
    const d = String(options.until.getUTCDate()).padStart(2, '0')
    parts.push(`UNTIL=${y}${m}${d}T235959Z`)
  }

  return `RRULE:${parts.join(';')}`
}

/**
 * Describes a recurrence rule in human-readable text.
 */
export function describeRecurrence(rruleStr: string): string {
  try {
    return ruleInWords(rruleStr)
  } catch {
    return 'Custom recurrence'
  }
}
