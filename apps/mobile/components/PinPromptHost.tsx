import React, { useEffect, useRef, useState } from 'react'
import { ParentalLock } from './ParentalLock'
import { DISMISS_FALLBACK_MS } from '../lib/after-dismiss'
import { registerPinPrompter, type PinPromptControl } from '../lib/pin-guard'

/**
 * Mount once near the root. Renders the single ParentalLock that
 * lib/pin-guard's requestPin() opens, through requireAdminAccess (admin
 * screens and actions, issue #96). Callers must make sure no other modal is up
 * when they ask (form sheets use hasAdminAccessNow instead). Every request settles only
 * after the lock's modal is gone: unlock and cancel via ParentalLock (which
 * calls back after dismissal), and a timeout (abort) by hiding the lock and
 * resolving after the dismissal animation. Key presses restart the request's
 * idle timeout. A second request while one is open is denied.
 */
export function PinPromptHost() {
  const [title, setTitle] = useState<string | null>(null)
  const pending = useRef<((ok: boolean) => void) | null>(null)
  const control = useRef<PinPromptControl | null>(null)
  const settleRef = useRef<(ok: boolean) => void>(() => undefined)

  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = []
    const finish = (ok: boolean) => {
      const resolve = pending.current
      pending.current = null
      control.current = null
      setTitle(null)
      resolve?.(ok)
    }
    const unregister = registerPinPrompter(
      (t, c) =>
        new Promise<boolean>((resolve) => {
          if (pending.current || c.signal.aborted) {
            resolve(false)
            return
          }
          pending.current = resolve
          control.current = c
          c.signal.addEventListener('abort', () => {
            if (pending.current !== resolve) return
            // Hide now; answer once the fade-out has finished.
            pending.current = null
            control.current = null
            setTitle(null)
            timers.push(setTimeout(() => resolve(false), DISMISS_FALLBACK_MS))
          })
          setTitle(t)
        })
    )
    settleRef.current = finish
    return () => {
      unregister()
      timers.forEach(clearTimeout)
      timers = []
      finish(false)
    }
  }, [])

  return (
    <ParentalLock
      visible={title != null}
      title={title ?? undefined}
      onUnlock={() => settleRef.current(true)}
      onCancel={() => settleRef.current(false)}
      onActivity={() => control.current?.activity()}
    />
  )
}
