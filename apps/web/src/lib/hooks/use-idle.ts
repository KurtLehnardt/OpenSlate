'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { createIdleTimer, bindIdleActivity, type IdleTimer } from '@/lib/screensaver-idle'

/**
 * React binding for `createIdleTimer`.
 *
 * `timeoutMs` of `null` disables idle detection. Changing the timeout (a
 * settings change, a re-render with a new value) updates the live timer in
 * place rather than recreating it, so the countdown is never silently restarted.
 * `onActive` runs when activity ends an idle period (the screensaver goes away).
 * SSR-safe: nothing runs until the effect, so the server always sees `false`.
 */
export function useIdle(
  timeoutMs: number | null,
  onActive?: () => void
): {
  isIdle: boolean
  reset: () => void
  getSecondsUntilIdle: () => number | null
} {
  const [isIdle, setIsIdle] = useState(false)
  const timerRef = useRef<IdleTimer | null>(null)
  const initialTimeoutRef = useRef(timeoutMs)
  const onActiveRef = useRef(onActive)
  useEffect(() => {
    onActiveRef.current = onActive
  }, [onActive])

  useEffect(() => {
    const timer = createIdleTimer({
      timeoutMs: initialTimeoutRef.current,
      onIdle: () => setIsIdle(true),
      onActive: () => {
        setIsIdle(false)
        onActiveRef.current?.()
      },
    })
    timerRef.current = timer
    timer.start()
    const unbind = bindIdleActivity(timer, { target: window, document })

    return () => {
      unbind()
      timer.stop()
      timerRef.current = null
    }
  }, [])

  useEffect(() => {
    timerRef.current?.setTimeoutMs(timeoutMs)
  }, [timeoutMs])

  const reset = useCallback(() => {
    timerRef.current?.activity()
  }, [])

  const getSecondsUntilIdle = useCallback(() => timerRef.current?.secondsUntilIdle() ?? null, [])

  return { isIdle, reset, getSecondsUntilIdle }
}
