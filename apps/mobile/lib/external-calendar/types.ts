/**
 * The seam between the calendar screens and anything that supplies events from
 * outside OpenSlate's own database: the iPad's calendars (EventKit, kind
 * 'device') and, in separate work, subscribed ICS calendars (kind 'ics').
 *
 * A provider reads live for the range the screen shows and never copies events
 * into SQLite. Registering one is a single entry in providers.ts.
 */
export type ExternalSourceKind = 'device' | 'ics'

/**
 * All-day convention, for every provider: an all-day event starts at 00:00:00
 * local midnight (device-local, not UTC) of its first day and ends at
 * 23:59:59.999 of its last day, inclusive. An iCalendar all-day end date is
 * exclusive, so a provider reading one moves it back one day. `start` and
 * `end` then name whole calendar days whatever the household time zone.
 */
export interface ExternalEvent {
  /** Stable per occurrence: `${sourceKind}:${sourceId}:${eventId}:${startISO}`. */
  key: string
  sourceKind: ExternalSourceKind
  /** Calendar id or subscription id. */
  sourceId: string
  sourceName: string
  eventId: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  location: string | null
  notes: string | null
  /** Source colour, as data. */
  color: string | null
  memberIds: string[]
  readOnly: boolean
}

export interface ExternalEventProvider {
  kind: ExternalSourceKind
  list(range: { start: Date; end: Date }): Promise<ExternalEvent[]>
  /**
   * Whether this provider can produce events now (for example EventKit access
   * was granted). The hook polls and refreshes on foreground only while some
   * provider is active, so a provider decides this by itself, independently of
   * any other. A provider without it is always active.
   */
  isActive?(): boolean | Promise<boolean>
  /**
   * The route of the screen that shows `event` (for example `/event/...`). The
   * calendar views open it when the event is tapped, so a view never needs to
   * know how a source names its events. A provider without one has events the
   * views show but do not open.
   */
  routeFor?(event: ExternalEvent): string
}
