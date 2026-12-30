import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useHousehold } from '../contexts/HouseholdContext'
import { householdDateKey } from '../lib/dates'
import { POLL_INTERVAL_MS } from '../lib/external-calendar/refresh'
import { presentation } from '../lib/screensaver/presented'
import { householdDayWindow, usableZone } from '../lib/taskDay'
import { agendaRange, buildAgenda, type Agenda } from '../lib/today/agenda'
import { createTodayClock, type TodayClock } from '../lib/today/clock'
import { deviceTimeZone, toWallClock } from '../lib/wallclock'
import type { CalendarEventData } from './queries/useEventsQuery'
import { useCalendarEvents } from './useCalendarEvents'

/** How long the screen stays empty while it reads, before it says so. */
const PATIENCE_MS = 300
const NEVER = () => false

/** The clock runs while Today is in front: not on another tab, under the screensaver or sleep mode, or in the background. */
export function useClockRuns(clock: TodayClock): void {
  useFocusEffect(
    useCallback(() => {
      let app: AppStateStatus = AppState.currentState
      const update = () => clock.setRunning(app !== 'background' && !presentation.isOverlayUp())
      update()
      const appState = AppState.addEventListener('change', (state) => {
        app = state
        update()
      })
      const unsubscribe = presentation.subscribeOverlayUp(update)
      return () => {
        appState.remove()
        unsubscribe()
        clock.setRunning(false)
      }
    }, [clock])
  )
}

/** True once `waiting` has been true for PATIENCE_MS. */
export function useImpatient(waiting: boolean): boolean {
  const [impatient, setImpatient] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const id = setTimeout(() => setImpatient(true), PATIENCE_MS)
    return () => {
      clearTimeout(id)
      setImpatient(false)
    }
  }, [waiting])
  return waiting && impatient
}

export type TodayAgenda =
  /** Reading, for a moment: nothing to say yet. */
  | { state: 'quiet' }
  | { state: 'loading' }
  /** Nothing could be read. */
  | ({ state: 'failed' } & Unread)
  /** With `unread`, events may be missing from the agenda, so that nothing is planned must not be said. */
  | { state: 'ready'; agenda: Agenda<CalendarEventData>; unread: Unread | null }

/** Some or all of the events could not be read. */
export interface Unread {
  retry: () => void
  /** Being read again because somebody asked. */
  retrying: boolean
}

/** The clock of one Today screen, which runs once useTodayAgenda has it, or of the screensaver's band. */
export function useNewTodayClock(): TodayClock {
  const [clock] = useState(() => createTodayClock())
  return clock
}

/**
 * The household's day for the Today screen: its key and the agenda (useAgenda), which follow `clock` while the screen is
 * in front.
 */
export function useTodayAgenda(clock: TodayClock, leftOut?: (event: CalendarEventData) => boolean): { today: string; content: TodayAgenda } {
  useClockRuns(clock)
  return useAgenda(clock, leftOut)
}

/**
 * The household's day and its agenda, which follow `clock`; the caller says when that runs. What calls
 * this is drawn again when an event starts or ends, at the household's midnight and when events change, but not each
 * minute: what shows the minute subscribes to `clock` itself (docs/specs/today-screen.md 10). Events that `leftOut`
 * names are shown elsewhere on the screen and are not in the agenda; keep it stable. `over`: the caller lies over the
 * screens, one of which may poll the same days.
 */
export function useAgenda(clock: TodayClock, leftOut?: (event: CalendarEventData) => boolean, over = false): { today: string; content: TodayAgenda } {
  const { timezone } = useHousehold()

  // The clock says when to look again; the time itself is read here.
  const changes = useSyncExternalStore(clock.subscribeChanges, clock.changes)
  const day = useMemo(() => {
    const now = new Date()
    return { key: householdDateKey(now, usableZone(now, timezone)), endsAt: Date.parse(householdDayWindow(timezone, now).endIso) }
  }, [timezone, changes])

  const range = useMemo(() => agendaRange(day.key), [day.key])
  // Under the screensaver the clock stands still but the calendars are still polled: after midnight for the new day, which
  // the screensaver's band reads too, and not for yesterday's.
  const onPoll = useCallback(() => {
    if (Date.now() >= day.endsAt) clock.look()
  }, [clock, day])
  // The calendar tab may show the same days: joining what it read moments ago reads nothing again.
  const { events, status } = useCalendarEvents(range, { poll: over ? 'due' : true, onPoll, staleTime: POLL_INTERVAL_MS, awaitLocal: true, status: true })
  const listed = useMemo(() => (leftOut ? events?.filter((e) => !leftOut(e)) : events), [events, leftOut])
  const agenda = useMemo(() => (listed ? buildAgenda(listed, Date.now(), timezone) : null), [listed, timezone, changes])

  const changesAt = agenda?.changesAt ?? day.endsAt
  useEffect(() => clock.setChangesAt(changesAt), [clock, changesAt, changes])

  const { failed = false, retry } = status ?? {}
  // Asked each minute, but only an answer that changed draws anything again.
  const expired = useSyncExternalStore(clock.subscribeMinute, status?.expired ?? NEVER)
  const partial = expired || status?.partial === true
  const complete = !expired && status?.complete === true
  const [retrying, setRetrying] = useState(false)
  const unread = useMemo((): Unread | null => {
    if (!retry || !(failed || partial)) return null
    const again = () => {
      setRetrying(true)
      void retry().finally(() => setRetrying(false))
    }
    return { retry: again, retrying }
  }, [failed, partial, retry, retrying])

  // After midnight the events of the last range stay until the new one is read. They hold the whole of the new day, so
  // what is planned stays on the screen; after a longer sleep they do not, and the screen waits as it does at the start.
  const answered = useRef<typeof range | null>(null)
  if (complete) answered.current = range
  const covered = answered.current !== null && answered.current.start <= range.start && range.start < answered.current.end
  // That nothing is planned is said only when everything has answered for today, and not long ago. What is planned may
  // be shown before that: from the last range, or once reading takes longer than a moment.
  const planned = agenda !== null && 'event' in agenda.card
  const impatient = useImpatient(!complete)
  const content = useMemo((): TodayAgenda => {
    if (failed && unread) return { state: 'failed', ...unread }
    if (agenda && (complete || unread || (planned && (covered || impatient)))) return { state: 'ready', agenda, unread }
    return { state: impatient ? 'loading' : 'quiet' }
  }, [agenda, complete, planned, covered, failed, unread, impatient])

  return { today: day.key, content }
}

/** Whether this device's own time differs from the household's right now, so that the times shown are not the ones around it. */
export function useAwayFromHome(clock: TodayClock): boolean {
  const { timezone } = useHousehold()
  // Minute by minute, but only an answer that changed draws anything again.
  return useSyncExternalStore(clock.subscribeMinute, () => {
    const at = new Date(clock.minute())
    return toWallClock(at, usableZone(at, timezone)) !== toWallClock(at, deviceTimeZone())
  })
}
