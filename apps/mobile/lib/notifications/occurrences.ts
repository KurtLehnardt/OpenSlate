/**
 * Expand stored events (what events.listRange returns) into the single
 * occurrences the planner takes. Pure.
 *
 * Wall-clock strings are household-zone local times, so a recurrence is
 * expanded on the wall clock: the string is read as if it were UTC, rrule
 * walks it, and the result is formatted back with the UTC fields. That keeps
 * "every Monday 09:00" at 09:00 across DST changes. (An UNTIL written in true
 * UTC by lib/recurrence.withUntil can be off by the zone offset at the very
 * end of a series; for reminders that is harmless.)
 *
 * Series handling: exdates remove occurrences; override rows
 * (recurrence_parent_id set, original_start naming the occurrence they
 * replace) are separate events, so the occurrence they replace is dropped from
 * the master's expansion and the override is emitted as a plain event.
 */
import { RRule } from 'rrule'
import type { PlannerEvent } from './planner'

/** The fields of EventRecord / EventView the expansion reads. */
export interface StoredEvent {
  id: string
  title: string
  start_time: string
  all_day: boolean
  reminder_minutes: number | null
  location?: string | null
  recurrence_rule: string | null
  recurrence_parent_id: string | null
  exdates: readonly string[]
  original_start: string | null
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/

function wallToFloatingUtc(wall: string): Date | null {
  const m = WALL_RE.exec(wall)
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s))
}

function floatingUtcToWall(d: Date): string {
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  )
}

const toPlanner = (e: StoredEvent, start_time: string): PlannerEvent => ({
  id: e.id,
  title: e.title,
  start_time,
  all_day: e.all_day,
  reminder_minutes: e.reminder_minutes,
  location: e.location ?? null,
})

/**
 * Occurrences with start in [rangeStart, rangeEnd] (wall-clock strings),
 * sorted by start. A malformed rule or time drops that event only.
 */
export function expandOccurrences(
  events: readonly StoredEvent[],
  rangeStart: string,
  rangeEnd: string
): PlannerEvent[] {
  const from = wallToFloatingUtc(rangeStart)
  const to = wallToFloatingUtc(rangeEnd)
  if (!from || !to) return []

  // Occurrences replaced by an override, per series.
  const replaced = new Set<string>()
  for (const e of events) {
    if (e.recurrence_parent_id && e.original_start) replaced.add(`${e.recurrence_parent_id}|${e.original_start}`)
  }

  const out: PlannerEvent[] = []
  for (const e of events) {
    if (!e.recurrence_rule) {
      if (e.start_time >= rangeStart && e.start_time <= rangeEnd) out.push(toPlanner(e, e.start_time))
      continue
    }
    try {
      const dtstart = wallToFloatingUtc(e.start_time)
      if (!dtstart) continue
      const rule = RRule.fromString(e.recurrence_rule.replace(/^(?!RRULE:)/i, 'RRULE:'))
      const series = new RRule({ ...rule.origOptions, dtstart })
      const skip = new Set(e.exdates)
      for (const occ of series.between(from, to, true)) {
        const wall = floatingUtcToWall(occ)
        if (skip.has(wall) || replaced.has(`${e.id}|${wall}`)) continue
        out.push(toPlanner(e, wall))
      }
    } catch {
      // Unparseable rule: skip the series rather than guess.
    }
  }
  return out.sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0))
}
