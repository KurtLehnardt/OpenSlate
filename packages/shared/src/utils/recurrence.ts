import { RRule } from 'rrule'
import type { Event } from '../types/database'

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

      const rule = RRule.fromString(event.recurrence_rule)
      // Override dtstart to use the event's start time
      const ruleWithStart = new RRule({
        ...rule.origOptions,
        dtstart: eventStart,
      })

      const occurrences = ruleWithStart.between(rangeStart, rangeEnd, true)

      for (const occurrence of occurrences) {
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
      // If RRULE parsing fails, treat as non-recurring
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
    const rule = RRule.fromString(rruleStr)
    return rule.toText()
  } catch {
    return 'Custom recurrence'
  }
}
