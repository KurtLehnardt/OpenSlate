import { useEffect, useState } from 'react'
import { AccessibilityInfo } from 'react-native'

/**
 * The iOS Reduce Motion setting, live, and whether it has been read yet. Until the first read finishes
 * `reduceMotion` is false and `ready` is false: anything that starts motion should wait for `ready`.
 */
export function useReduceMotionState(): { reduceMotion: boolean; ready: boolean } {
  const [state, setState] = useState({ reduceMotion: false, ready: false })
  useEffect(() => {
    let alive = true
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setState({ reduceMotion: v, ready: true })
      })
      .catch(() => {
        // Unreadable: treat it as off, and stop waiting.
        if (alive) setState((s) => (s.ready ? s : { reduceMotion: false, ready: true }))
      })
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => setState({ reduceMotion: v, ready: true }))
    return () => {
      alive = false
      sub.remove()
    }
  }, [])
  return state
}

/** The iOS Reduce Motion setting, live. False until the first read finishes. */
export function useReduceMotion(): boolean {
  return useReduceMotionState().reduceMotion
}
