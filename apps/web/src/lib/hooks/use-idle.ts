'use client'

import { useState, useEffect, useCallback, useRef } from 'react'

/**
 * Returns `true` when the user has been idle (no interaction) for `timeoutMs`.
 * Tracks: touchstart, mousemove, mousedown, keydown, scroll.
 * SSR-safe — always returns `false` on the server.
 */
export function useIdle(timeoutMs: number): { isIdle: boolean; reset: () => void } {
  const [isIdle, setIsIdle] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const reset = useCallback(() => {
    setIsIdle(false)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setIsIdle(true), timeoutMs)
  }, [timeoutMs])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const events: Array<keyof DocumentEventMap> = [
      'touchstart',
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
    ]

    // Start the initial timer
    reset()

    const handler = () => reset()

    for (const evt of events) {
      document.addEventListener(evt, handler, { passive: true })
    }

    return () => {
      for (const evt of events) {
        document.removeEventListener(evt, handler)
      }
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [reset])

  return { isIdle, reset }
}
