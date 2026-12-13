import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import { useAppActive } from './useAppActive'
import { useScreensaverSettings } from './useScreensaverSettings'
import { useSleepSettings } from './useSleepSettings'
import { decideSleep, renewWakeIfBusy, timerDelay, wakeAfterTouch, wakeFromTap, wakeMsFor } from '../lib/screensaver/sleep-state'
import type { SleepSettings } from '../lib/screensaver/sleep-window'

export interface UseSleepMode {
  settings: SleepSettings
  /**
   * The SCHEDULE says the screen should be dark (night, and no temporary wake). Keep-awake follows this alone, in
   * every app state and whether or not the overlay could be presented (hooks/useIdle.ts).
   */
  scheduleAsleep: boolean
  /** The dark overlay is wanted: scheduleAsleep, and the app is in the foreground. */
  wantsOverlay: boolean
  /** A tap on the dark screen: wake it until the device has been idle for the screensaver's idle time. */
  wake: () => void
  /** Any touch anywhere: pushes a running wake out, so it ends one idle time after the last touch. */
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
 * A temporary wake lasts the screensaver's idle time after the last touch;
 * the on-screen keyboard counts as activity, so typing is never cut off. The
 * wake lives in a ref, so a touch (which only extends it) never re-renders.
 */
export function useSleepMode(tz: string): UseSleepMode {
  const { settings } = useSleepSettings()
  const { settings: screensaver } = useScreensaverSettings()
  const active = useAppActive()
  const wakeMs = wakeMsFor(screensaver.idleMinutes)
  const wakeMsRef = useRef(wakeMs)
  wakeMsRef.current = wakeMs
  const wokenUntil = useRef<number | null>(null)
  const keyboardUp = useRef(false)
  const [tick, setTick] = useState(0)

  // Re-decide when the clock may have moved: a timer fired, a setting changed, the app came back.
  const decision = useMemo(() => {
    const now = Date.now()
    return { now, ...decideSleep({ now, settings, tz, wokenUntil: wokenUntil.current }) }
    // tick and active are the triggers; the rest are the inputs.
  }, [tick, active, settings, tz])

  // The single timer. It also runs while the app is 'inactive' (Control Center open): the schedule keeps moving.
  useEffect(() => {
    const delay = timerDelay(decision.nextCheckAt, Date.now())
    if (delay === null) return
    const id = setTimeout(() => {
      // A wake that runs out while the keyboard is up starts a fresh idle period.
      wokenUntil.current = renewWakeIfBusy(wokenUntil.current, Date.now(), wakeMsRef.current, keyboardUp.current)
      setTick((t) => t + 1)
    }, delay)
    return () => clearTimeout(id)
  }, [decision])

  const wake = useCallback(() => {
    wokenUntil.current = wakeFromTap(Date.now(), wakeMsRef.current)
    setTick((t) => t + 1)
  }, [])
  const onTouch = useCallback(() => {
    wokenUntil.current = wakeAfterTouch(wokenUntil.current, Date.now(), wakeMsRef.current)
  }, [])

  // Typing is activity (the same rule as the screensaver's idle machine).
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => {
      keyboardUp.current = true
      onTouch()
    })
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardUp.current = false
      onTouch()
    })
    return () => {
      show.remove()
      hide.remove()
    }
  }, [onTouch])

  const scheduleAsleep = decision.asleep
  return useMemo(
    () => ({ settings, scheduleAsleep, wantsOverlay: active && scheduleAsleep, wake, onTouch }),
    [settings, scheduleAsleep, active, wake, onTouch]
  )
}
