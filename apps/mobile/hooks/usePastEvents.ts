import { useEffect, useMemo, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { boardTimerDelay, DUE_MARGIN_MS } from '../lib/board-clock'
import { nextPastChange, pastTest, type EventTimes } from '../lib/past-events'
import { usableZone } from '../lib/taskDay'
import { deviceTimeZone } from '../lib/wallclock'

const NEVER = () => false

/**
 * "Is this event past?" for a calendar view that dims past events. As the board
 * clock does, it keeps one timer for the next instant one of `events` can
 * become past (never a timer per event) and reads the clock again when the app
 * returns to the foreground, so a calendar left open for days stays right and
 * redraws only then. While `enabled` is false there is no timer and nothing is
 * past. `events` must keep its identity between renders.
 */
export function usePastEvents(
  events: readonly EventTimes[],
  timezone: string | undefined,
  enabled: boolean
): (event: EventTimes) => boolean {
  const [tick, setTick] = useState(0)

  const isPast = useMemo(() => {
    if (!enabled) return NEVER
    const now = Date.now()
    return pastTest(now, usableZone(new Date(now), timezone ?? deviceTimeZone()))
    // tick and events are triggers: the clock is read again for each.
  }, [enabled, timezone, events, tick])

  useEffect(() => {
    if (!enabled) return
    const now = Date.now()
    const at = nextPastChange(events, now, usableZone(new Date(now), timezone ?? deviceTimeZone()))
    if (at === null) return
    const id = setTimeout(() => setTick((t) => t + 1), boardTimerDelay(at + DUE_MARGIN_MS, now))
    return () => clearTimeout(id)
  }, [enabled, timezone, events, tick])

  useEffect(() => {
    if (!enabled) return
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') setTick((t) => t + 1)
    })
    return () => sub.remove()
  }, [enabled])

  return isPast
}
