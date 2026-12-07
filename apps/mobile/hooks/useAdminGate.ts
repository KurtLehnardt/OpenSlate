import { useCallback, useRef, useState } from 'react'
import { useFocusEffect, useRouter } from 'expo-router'
import { hasPinOrUnknown } from '../lib/pin'
import { adminUnlock, decideScreenGate, requireAdminAccess } from '../lib/pin-guard'
import { logError } from '../lib/logger'

export interface AdminGateOptions {
  /**
   * Gate only while true (default true). A screen embedded in a split view
   * passes whether its pane is the one shown.
   */
  active?: boolean
  /** On deny; default: go back (or to the More tab when there is no history). */
  onDeny?: () => void
}

/**
 * For ADMIN SCREENS (household settings, the PIN settings). Each time the
 * screen gains focus (or `active` turns true): with a PIN set and the unlock
 * window closed, asks for the PIN; on deny or cancel leaves the screen. With
 * no PIN set, or within the window (which this extends), it is allowed
 * without a prompt. `allowed` stays false until then, so the screen can hide
 * its content. `pinSet` is null until known.
 *
 * Actions inside the screen still call requireAdminAccess (or
 * hasAdminAccessNow inside a sheet), so the window applies to them too.
 */
export function useAdminGate(reason: string, options: AdminGateOptions = {}): { allowed: boolean; pinSet: boolean | null } {
  const { active = true, onDeny } = options
  const router = useRouter()
  const [allowed, setAllowed] = useState(false)
  const [pinSet, setPinSet] = useState<boolean | null>(null)
  const prompting = useRef(false)
  const onDenyRef = useRef(onDeny)
  onDenyRef.current = onDeny

  const check = useCallback(() => {
    if (!active) return undefined
    let current = true
    ;(async () => {
      const set = await hasPinOrUnknown()
      if (!current) return
      setPinSet(set)
      if (decideScreenGate(set, adminUnlock.isOpen()) === 'allow') {
        adminUnlock.extend()
        setAllowed(true)
        return
      }
      setAllowed(false)
      if (prompting.current) return
      prompting.current = true
      let ok = false
      try {
        ok = await requireAdminAccess(reason)
      } finally {
        prompting.current = false
      }
      if (!current) return
      if (ok) {
        setAllowed(true)
        return
      }
      if (onDenyRef.current) onDenyRef.current()
      else if (router.canGoBack()) router.back()
      else router.replace('/(tabs)/more' as never)
    })().catch((err) => logError('admin-gate', err))
    return () => {
      current = false
    }
  }, [active, reason, router])

  useFocusEffect(check)
  return { allowed, pinSet }
}

/** Whether a parental PIN is set (refreshed on focus); null until known. For showing admin controls. */
export function usePinSet(): boolean | null {
  const [pinSet, setPinSet] = useState<boolean | null>(null)
  useFocusEffect(
    useCallback(() => {
      let current = true
      void hasPinOrUnknown().then((v) => current && setPinSet(v))
      return () => {
        current = false
      }
    }, [])
  )
  return pinSet
}
