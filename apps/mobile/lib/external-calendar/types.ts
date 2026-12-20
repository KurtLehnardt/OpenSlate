/**
 * The shared seam between calendar sources that are not stored as events:
 * device calendars (EventKit) and iCal subscriptions. Each source is a provider
 * that lists its events for a window; lib/external-calendar/providers.ts
 * merges them for the calendar views.
 *
 * Conventions for all providers:
 * - `start` and `end` are instants. For an all-day event `start` is midnight of
 *   the first day and `end` is midnight of the day after the last day (an
 *   exclusive end, as in iCal), both in the household time zone.
 * - `key` is unique per occurrence.
 */
export type ExternalSourceKind = 'device' | 'ics'
export interface ExternalEvent {
  key: string // stable per occurrence: `${sourceKind}:${sourceId}:${eventId}:${startISO}`
  sourceKind: ExternalSourceKind
  sourceId: string
  sourceName: string
  eventId: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  location: string | null
  notes: string | null
  color: string | null
  memberIds: string[]
  readOnly: boolean
}
export interface ExternalEventProvider {
  kind: ExternalSourceKind
  list(range: { start: Date; end: Date }): Promise<ExternalEvent[]>
}
