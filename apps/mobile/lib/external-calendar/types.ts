/**
 * The seam between the calendar screens and anything that supplies events that
 * are not rows of OpenSlate's own events table: the iPad's calendars (EventKit, kind
 * 'device'), subscribed ICS calendars (kind 'ics') and the household's
 * repeating meals (kind 'meal_series', meals/provider.ts).
 *
 * A provider reads live for the range the screen shows and never copies events
 * into SQLite. Registering one is a single entry in providers.ts.
 */
import type { SwatchKey } from '../meal-plan/categories'

export type ExternalSourceKind = 'device' | 'ics' | 'meal_series'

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
  /**
   * A meal category's swatch key (lib/meal-plan/categories.ts), for a source whose colour must follow the theme.
   * The calendar views resolve it with useAppTheme() (resolveEventColor), so a theme change recolours the event
   * without a refetch. A provider sets it instead of `color`, never both.
   */
  swatch?: SwatchKey | null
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
   * Which calendars `list` reads now, as text that changes when one is turned on or off. An answer from before such a
   * change says nothing about the calendars that are read after it. A provider without it has nothing to choose.
   */
  selection?(): string | Promise<string>
  /**
   * The route of the screen that shows `event` (for example `/event/...`). The
   * calendar views open it when the event is tapped, so a view never needs to
   * know how a source names its events. A provider without one has events the
   * views show but do not open.
   */
  routeFor?(event: ExternalEvent): string
}
