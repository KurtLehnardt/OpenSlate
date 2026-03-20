'use client'

import {
  createContext,
  useState,
  useCallback,
  useRef,
  useEffect,
  type ReactNode,
} from 'react'
import { useHousehold } from '@/lib/hooks/use-household'
import { PinDialog } from '@/components/parental/pin-dialog'

const UNLOCK_DURATION_MS = 5 * 60 * 1000 // 5 minutes

export interface ParentalLockContextType {
  /** Whether the parental lock is currently active (enabled + locked) */
  isLocked: boolean
  /** Whether parental lock is enabled in household settings */
  isEnabled: boolean
  /** Require PIN entry, then call onSuccess if correct */
  requirePin: (onSuccess: () => void) => void
  /** Wrapper: if lock enabled, require PIN first; otherwise call fn directly */
  withPinCheck: <T extends unknown[]>(fn: (...args: T) => void) => (...args: T) => void
  /** Manually unlock (e.g. from header lock icon) */
  unlock: () => void
}

export const ParentalLockContext = createContext<ParentalLockContextType | null>(null)

export function ParentalLockProvider({ children }: { children: ReactNode }) {
  const { household, currentMember } = useHousehold()
  const isEnabled = !!household.parental_lock_pin_hash
  const isAdmin = currentMember.role === 'admin'

  const [unlockedUntil, setUnlockedUntil] = useState<number>(0)
  const [pendingCallback, setPendingCallback] = useState<(() => void) | null>(null)
  const [showDialog, setShowDialog] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Clean up timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const isLocked = isEnabled && Date.now() >= unlockedUntil

  const doUnlock = useCallback(() => {
    const until = Date.now() + UNLOCK_DURATION_MS
    setUnlockedUntil(until)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setUnlockedUntil(0)
    }, UNLOCK_DURATION_MS)
  }, [])

  const requirePin = useCallback(
    (onSuccess: () => void) => {
      if (!isEnabled) {
        onSuccess()
        return
      }
      // Already unlocked
      if (Date.now() < unlockedUntil) {
        onSuccess()
        return
      }
      setPendingCallback(() => onSuccess)
      setShowDialog(true)
    },
    [isEnabled, unlockedUntil]
  )

  const withPinCheck = useCallback(
    <T extends unknown[]>(fn: (...args: T) => void) => {
      return (...args: T) => {
        requirePin(() => fn(...args))
      }
    },
    [requirePin]
  )

  const handleSuccess = useCallback(() => {
    doUnlock()
    setShowDialog(false)
    if (pendingCallback) {
      pendingCallback()
      setPendingCallback(null)
    }
  }, [doUnlock, pendingCallback])

  const handleCancel = useCallback(() => {
    setShowDialog(false)
    setPendingCallback(null)
  }, [])

  const unlock = useCallback(() => {
    if (!isEnabled) return
    if (Date.now() < unlockedUntil) return // already unlocked
    setPendingCallback(() => () => {}) // no-op callback, just unlock
    setShowDialog(true)
  }, [isEnabled, unlockedUntil])

  return (
    <ParentalLockContext.Provider
      value={{ isLocked, isEnabled, requirePin, withPinCheck, unlock }}
    >
      {children}
      {showDialog && (
        <PinDialog onSuccess={handleSuccess} onCancel={handleCancel} />
      )}
    </ParentalLockContext.Provider>
  )
}
