import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { presentation } from '../lib/screensaver/presented'
import { usePresented } from './usePresented'

/** How long what was presented has to stay gone before the dark screen comes back (its dismissal animation). */
export const SLEEP_REPRESENT_SETTLE_MS = 700

/** How long the dark screen stays out of the way after it yielded, when what asked for the screen never presented. */
export const SLEEP_YIELD_FALLBACK_MS = 3000

export interface SleepOverlayGate {
  /** The dark Modal should be on screen: it is wanted and nothing else is presented. */
  visible: boolean
  /** The dark Modal is up, or comes up as soon as the screensaver before it has gone. */
  covering: boolean
  /** Something else needs the screen (a notification link, the PIN prompt): take the dark screen down WITHOUT waking. */
  yieldToOthers: () => void
}

/**
 * Presents the sleep overlay only when nothing else is. iOS shows one modal
 * at a time and never retries a refused one, so putting the overlay up under
 * an open sheet or modal route would leave the app believing it is shown. So:
 *   - while a sheet, a Modal or a modal route is up (`others`), it stays down;
 *   - when that is gone and has stayed gone for the dismissal animation, it
 *     comes up (the schedule says it is still night);
 *   - when something asks to be presented while it is up, it steps aside
 *     (yieldToOthers) but does NOT start a temporary wake: the schedule is
 *     unchanged, so it returns once that presentation is closed.
 * The overlay's own registration (usePresented) is excluded from "others".
 * Keep-awake does not depend on any of this: it follows the schedule alone
 * (hooks/useIdle.ts).
 */
export function useSleepOverlay(wanted: boolean): SleepOverlayGate {
  const [yielded, setYielded] = useState(false)
  const mine = useRef(false)
  const othersPresented = useSyncExternalStore(
    presentation.subscribeChanges,
    () => presentation.isBlockedExcluding(mine.current ? 1 : 0),
    () => false
  )
  const [settled, setSettled] = useState(!othersPresented)

  useEffect(() => {
    if (othersPresented) {
      setSettled(false)
      // What asked for the screen has presented: the yield did its job.
      setYielded(false)
      return
    }
    const id = setTimeout(() => setSettled(true), SLEEP_REPRESENT_SETTLE_MS)
    return () => clearTimeout(id)
  }, [othersPresented])

  // A request that never presented anything must not keep the dark screen away for good.
  useEffect(() => {
    if (!yielded) return
    const id = setTimeout(() => setYielded(false), SLEEP_YIELD_FALLBACK_MS)
    return () => clearTimeout(id)
  }, [yielded])

  const input = wanted && !yielded && settled && !othersPresented
  mine.current = input
  const visible = usePresented(input)
  const yieldToOthers = useCallback(() => setYielded(true), [])
  return { visible, covering: input, yieldToOthers }
}
