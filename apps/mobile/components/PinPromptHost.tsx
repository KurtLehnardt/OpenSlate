import React, { useEffect, useRef, useState } from 'react'
import { ParentalLock } from './ParentalLock'
import { registerPinPrompter } from '../lib/pin-guard'

/**
 * Mount once near the root. Renders the single ParentalLock that
 * lib/pin-guard's requestPin() opens (used by the member-switch guard, which
 * runs outside any screen). A second request while one is open is denied, so
 * a double tap cannot stack two prompts.
 */
export function PinPromptHost() {
  const [title, setTitle] = useState<string | null>(null)
  const pending = useRef<((ok: boolean) => void) | null>(null)

  useEffect(() => {
    const unregister = registerPinPrompter(
      (t) =>
        new Promise<boolean>((resolve) => {
          if (pending.current) {
            resolve(false)
            return
          }
          pending.current = resolve
          setTitle(t)
        })
    )
    return () => {
      unregister()
      pending.current?.(false)
      pending.current = null
    }
  }, [])

  const settle = (ok: boolean) => {
    const resolve = pending.current
    pending.current = null
    setTitle(null)
    resolve?.(ok)
  }

  return (
    <ParentalLock
      visible={title != null}
      title={title ?? undefined}
      onUnlock={() => settle(true)}
      onCancel={() => settle(false)}
    />
  )
}
