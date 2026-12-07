import { useCallback, useRef, useState } from 'react'
import { useFocusEffect, useRouter } from 'expo-router'
import { hasPinOrUnknown } from '../lib/pin'
import {
  adminUnlock,
  decideGateAnswer,
  decideScreenGate,
  keepAllowedOnBlur,
  requireAdminAccess,
} from '../lib/pin-guard'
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
 * Each run has a generation number; blur (or `active` turning false) starts a
 * new generation, so an older run's answer is ignored (decideGateAnswer). A
 * newer run that starts while the PIN prompt is still up waits on that same
 * prompt instead of asking again, so a split-view rotation mid-prompt cannot
 * leave the pane on a spinner. On blur the content is hidden again unless the
 * unlock window is open (keepAllowedOnBlur).
 *
 * Actions inside the screen still call requireAdminAccess (or
 * hasAdminAccessNow inside a sheet), so the window applies to them too.
 */
export function useAdminGate(reason: string, options: AdminGateOptions = {}): { allowed: boolean; pinSet: boolean | null } {
  const { active = true, onDeny } = options
  const router = useRouter()
  const [allowed, setAllowed] = useState(false)
  const [pinSet, setPinSet] = useState<boolean | null>(null)
  const generation = useRef(0)
  const inflight = useRef<Promise<boolean> | null>(null)
  const onDenyRef = useRef(onDeny)
  onDenyRef.current = onDeny

  const check = useCallback(() => {
    if (!active) return undefined
    const mine = ++generation.current
    const stale = () => generation.current !== mine
    ;(async () => {
      const set = await hasPinOrUnknown()
      if (stale()) return
      setPinSet(set)
      if (decideScreenGate(set, adminUnlock.isOpen()) === 'allow') {
        adminUnlock.extend()
        setAllowed(true)
        return
      }
      setAllowed(false)
      if (!inflight.current) {
        inflight.current = requireAdminAccess(reason).finally(() => {
          inflight.current = null
        })
      }
      const ok = await inflight.current
      const outcome = decideGateAnswer(ok, stale())
      if (outcome === 'ignore') return
      if (outcome === 'allow') {
        setAllowed(true)
        return
      }
      if (onDenyRef.current) onDenyRef.current()
      else if (router.canGoBack()) router.back()
      else router.replace('/(tabs)/more' as never)
    })().catch((err) => logError('admin-gate', err))
    return () => {
      generation.current++
      if (!keepAllowedOnBlur(adminUnlock.isOpen())) setAllowed(false)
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
