import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppActive } from './useAppActive'
import { useSleepSettings } from './useSleepSettings'
import { decideSleep, timerDelay, wakeAfterTouch, wakeFromTap } from '../lib/screensaver/sleep-state'
import type { SleepSettings } from '../lib/screensaver/sleep-window'

export interface UseSleepMode {
  settings: SleepSettings
  /** The dark overlay should be up (night, and nobody woke it). */
  asleep: boolean
  /** A tap on the dark screen: wake it for a minute. */
  wake: () => void
  /** Any touch anywhere: pushes a running wake out, so it sleeps again a minute after the last touch. */
  onTouch: () => void
}

/**
 * React binding for display sleep mode (lib/screensaver/sleep-state.ts). The
 * decision is a function of the clock, never of a timer having fired: one
 * timer is set for the next instant the decision can change (the wake time,
 * the next bedtime or the end of a temporary wake), and it only asks for a
 * fresh decision. So a timer that was suspended while the app was in the
 * background, or one that fires late, only delays the change, and coming back
 * to the foreground (or a changed setting or household zone) re-decides at
 * once. DST changes need nothing here: the instants come from wall-clock
 * times in the household zone (lib/screensaver/sleep-window.ts).
 *
 * The temporary wake lives in a ref, so a touch (which only extends it) never
 * re-renders the app.
 */
export function useSleepMode(tz: string): UseSleepMode {
  const { settings } = useSleepSettings()
  const active = useAppActive()
  const wokenUntil = useRef<number | null>(null)
  const [tick, setTick] = useState(0)

  // Re-decide when the clock may have moved: a timer fired, a setting changed, the app came back.
  const decision = useMemo(() => {
    const now = Date.now()
    return { now, ...decideSleep({ now, settings, tz, wokenUntil: wokenUntil.current }) }
    // tick and active are the triggers; the rest are the inputs.
  }, [tick, active, settings, tz])

  // The single timer. Not while the app is in the background: nothing shows, and foreground re-decides.
  useEffect(() => {
    if (!active) return
    const delay = timerDelay(decision.nextCheckAt, Date.now())
    if (delay === null) return
    const id = setTimeout(() => setTick((t) => t + 1), delay)
    return () => clearTimeout(id)
  }, [active, decision])

  const wake = useCallback(() => {
    wokenUntil.current = wakeFromTap(Date.now())
    setTick((t) => t + 1)
  }, [])
  const onTouch = useCallback(() => {
    wokenUntil.current = wakeAfterTouch(wokenUntil.current, Date.now())
  }, [])

  // In the background nothing is shown; the overlay is not presented behind the app switcher.
  const asleep = active && decision.asleep
  return useMemo(() => ({ settings, asleep, wake, onTouch }), [settings, asleep, wake, onTouch])
}
