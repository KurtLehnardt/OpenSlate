/**
 * The seam between the calendar screens and anything that supplies events from
 * outside OpenSlate's own database: the iPad's calendars (EventKit, kind
 * 'device') and, in separate work, subscribed ICS calendars (kind 'ics').
 *
 * A provider reads live for the range the screen shows and never copies events
 * into SQLite. Registering one is a single entry in providers.ts.
 */
export type ExternalSourceKind = 'device' | 'ics'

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
   * The route of the screen that shows `event` (for example `/event/...`). The
   * calendar views open it when the event is tapped, so a view never needs to
   * know how a source names its events. A provider without one has events the
   * views show but do not open.
   */
  routeFor?(event: ExternalEvent): string
}
