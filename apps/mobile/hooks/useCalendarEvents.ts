import { useMemo, useRef } from 'react'
import { downloadMissingFeeds } from '../components/external-calendar/icsRuntime'
import { useHousehold } from '../contexts/HouseholdContext'
import { useEventsQuery, type CalendarEventData } from './queries/useEventsQuery'
import { withoutHiddenMealEvents } from '../lib/calendar-filter'
import type { DateRange } from '../lib/calendar-layout'
import { wallClockRange } from '../lib/calendar-layout'
import { calTimed } from '../lib/calendar-trace'
import { useExternalEvents } from '../lib/external-calendar/providers'
import { externalToCalendarEvent } from '../lib/external-calendar/to-calendar-event'
import { categoriesOf } from '../lib/meal-plan/categories'
import { useExternalRefresh } from './useExternalRefresh'

export interface CalendarEventsOptions {
  /** False reads no device, subscribed or repeating-meal events. */
  external?: boolean
  /** As for useExternalEvents: false leaves polling to another instance on the same screen. */
  poll?: boolean
  /** As for useExternalEvents: how old an external read may be before this instance reads it again. */
  staleTime?: number
  /** False merges nothing: `events` is undefined, and the reads above still run. */
  merge?: boolean
  /** True leaves `events` undefined until OpenSlate's own events have been read. */
  awaitLocal?: boolean
  /** The name of the merge in the calendar timing trace. */
  trace?: 'screen.merge' | 'day.merge'
  /** True fills `status`. Left out, a screen is not drawn again for what it does not show. */
  status?: boolean
}

export interface CalendarEventsStatus {
  /**
   * Everything has answered for this range, recently enough: an empty list means that nothing is planned. After a
   * change of the range `events` are those of the last one until then.
   */
  complete: boolean
  /** Events may be missing or out of date, because a calendar or OpenSlate's own events could not be read (ExternalStatus). */
  partial: boolean
  /** OpenSlate's own events could not be read, and there are none for this range. True until they are. */
  failed: boolean
  /** True once an external calendar's polls have failed for so long that its last answer is out of date. Changes with the time alone. */
  expired: () => boolean
  /**
   * Reads everything again, OpenSlate's own events too (`refresh` reads only the external calendars), and downloads the
   * subscriptions that have no saved copy yet. Never rejects.
   */
  retry: () => Promise<unknown>
}

export interface CalendarEvents {
  /** Undefined only when the options ask for it (`merge`, `awaitLocal`). */
  events: CalendarEventData[] | undefined
  /** Reads every external calendar on screen again (pull to refresh). */
  refresh: () => Promise<unknown>
  /** Only with the `status` option. */
  status?: CalendarEventsStatus
}

/** The empty events list, one array, so a screen with no events keeps the same value between renders. */
const NO_EVENTS: never[] = []
const NEVER = () => false

/**
 * Everything the calendar shows in `range` (wall-clock strings in the household's zone): OpenSlate's own events,
 * without those of hidden meal categories, then the device calendars, the subscriptions and the repeating meals,
 * read live. No member filter: that belongs to the screen. Screens mounted at the same time share the query cache;
 * one that only joins another's range passes a `staleTime`, so it does not read the external calendars again.
 */
export function useCalendarEvents(range: DateRange): CalendarEvents & { events: CalendarEventData[] }
export function useCalendarEvents(range: DateRange, options: CalendarEventsOptions): CalendarEvents
export function useCalendarEvents(range: DateRange, options: CalendarEventsOptions = {}): CalendarEvents {
  const { external = true, poll, staleTime, merge = true, awaitLocal = false, trace = 'screen.merge', status: wantStatus = false } = options
  const { household, members, timezone } = useHousehold()
  // TanStack draws the screen again only for the fields it read, so the others are read only for `status`.
  const localQuery = useEventsQuery(range.start, range.end)
  const localAll = localQuery.data
  // Meal events of a hidden meal category are left out, as the meal planner leaves those meals out (spec 10.4).
  // Keyed on the hidden keys, not the settings object, so an unrelated settings change keeps the same arrays.
  const hiddenMealKey = useMemo(
    () => categoriesOf(household?.settings).filter((c) => c.hidden).map((c) => c.key).join(','),
    [household?.settings]
  )
  const hiddenMealTypes = useMemo(() => new Set(hiddenMealKey ? hiddenMealKey.split(',') : []), [hiddenMealKey])
  const local = useMemo(
    () => (localAll ? withoutHiddenMealEvents(localAll, hiddenMealTypes) : undefined),
    [localAll, hiddenMealTypes]
  )

  // Events of the iPad's calendars the user chose (issue #188), read live from EventKit for the
  // visible range and merged with OpenSlate's own. Nothing is copied into the database.
  const externalRange = useMemo(
    () => (external && timezone ? wallClockRange(range, timezone) : null),
    [external, range, timezone]
  )
  const { events: externalRaw, refresh, status: externalStatus, expired = NEVER } = useExternalEvents(externalRange, { poll, staleTime, status: wantStatus })

  const skip = !merge || (awaitLocal && !local)
  const events = useMemo(() => {
    if (skip) return undefined
    const own = local ?? NO_EVENTS
    return calTimed(
      trace,
      () => [...own, ...(timezone ? externalRaw.map((e) => externalToCalendarEvent(e, { tz: timezone, members })) : [])],
      () => ({ local: own.length, external: externalRaw.length })
    )
  }, [skip, local, externalRaw, timezone, members, trace])

  // As for the external calendars: once a read has failed, only an answer ends it, not the next try.
  const localUnread = useRef<'all' | 'changes' | null>(null)
  const localError = wantStatus && localQuery.isError
  const heldOver = wantStatus && localQuery.isPlaceholderData
  if (localError) localUnread.current = localAll === undefined ? 'all' : 'changes'
  else if (localAll !== undefined && !heldOver) localUnread.current = null
  const failed = localUnread.current === 'all'
  const partial = externalStatus?.partial || localUnread.current === 'changes'
  const complete = localAll !== undefined && !heldOver && !failed && !externalStatus?.pending && !partial
  // Nothing else reads them again before they change: tried again as often as the external calendars are read.
  const refetchLocal = wantStatus ? localQuery.refetch : undefined
  useExternalRefresh(() => refetchLocal?.(), localError)
  const status = useMemo(
    () =>
      refetchLocal && {
        complete,
        partial,
        failed,
        expired,
        retry: () => Promise.all([refetchLocal(), refresh(), downloadMissingFeeds().then((arrived) => arrived && refresh())]),
      },
    [refetchLocal, complete, partial, failed, expired, refresh]
  )

  return status ? { events, refresh, status } : { events, refresh }
}
