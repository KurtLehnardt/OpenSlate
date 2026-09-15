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
import {
  getParentalLockState,
  lockParentalLock,
} from '@/app/(dashboard)/household/parental-actions'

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
  /** Re-lock immediately, dropping the server-side unlock cookie */
  lock: () => void
}

export const ParentalLockContext = createContext<ParentalLockContextType | null>(null)

/**
 * Client half of the parental lock.
 *
 * READ THIS BEFORE TRUSTING ANYTHING HERE. Nothing in this file is a security
 * boundary. `isLocked` can be flipped from devtools, `requirePin` can be
 * stepped over, and the dialog can be unmounted. That was the original defect:
 * the lock existed only here, so it gated nothing.
 *
 * What makes the lock real now lives in `lib/parental-lock.ts` — every gated
 * server action independently calls `assertParentalUnlocked`, which answers
 * from an httpOnly cookie signed with a server-only key. Bypassing this
 * provider gets you a rejected mutation, not an unlocked app.
 *
 * So the job of this component is purely UX: prompt before a request that would
 * be refused, and keep the header icon honest. It mirrors the server's state
 * rather than owning it — `unlockedUntil` is seeded from, and only ever
 * advanced by, a server response.
 */
export function ParentalLockProvider({ children }: { children: ReactNode }) {
  const { household } = useHousehold()
  const householdId = household.id
  // Derived server-side and shipped as a single boolean. The PIN digest that
  // this used to be computed from (`!!household.parental_lock_pin_hash`) no
  // longer reaches the browser at all.
  const isEnabled = household.parental_lock_enabled

  const [unlockedUntil, setUnlockedUntil] = useState<number>(0)
  const [pendingCallback, setPendingCallback] = useState<(() => void) | null>(null)
  const [showDialog, setShowDialog] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const scheduleRelock = useCallback((until: number) => {
    setUnlockedUntil(until)
    if (timerRef.current) clearTimeout(timerRef.current)
    const ms = until - Date.now()
    if (ms <= 0) {
      setUnlockedUntil(0)
      return
    }
    timerRef.current = setTimeout(() => setUnlockedUntil(0), ms)
  }, [])

  /**
   * Adopt the server's view on mount and whenever the household changes.
   *
   * Without this, every full page load would re-prompt for a PIN the user had
   * already entered thirty seconds earlier, because the unlock lives in an
   * httpOnly cookie that this component cannot read directly. Household
   * switching matters too: an unlock is bound to one household id server-side,
   * so carrying stale `unlockedUntil` across a switch would show an unlocked
   * header over a locked backend.
   */
  useEffect(() => {
    let cancelled = false
    if (!householdId) return

    getParentalLockState(householdId)
      .then((state) => {
        if (cancelled) return
        if (state.unlocked && state.expiresAt) {
          scheduleRelock(state.expiresAt)
        } else {
          setUnlockedUntil(0)
        }
      })
      .catch(() => {
        // Fail closed: if the state cannot be read, present as locked. The
        // worst case is one extra PIN prompt; the server decides regardless.
        if (!cancelled) setUnlockedUntil(0)
      })

    return () => {
      cancelled = true
    }
  }, [householdId, scheduleRelock])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  // Derived from state rather than from `Date.now()`, which React's purity
  // rule forbids during render: the re-lock timer set by `scheduleRelock` is
  // what drives `unlockedUntil` back to 0, so this flips without a clock read.
  // If a backgrounded tab throttles that timer the icon can lag reality for a
  // moment — harmless, because `requirePin` re-checks the clock in its handler
  // and the server checks the signed token regardless.
  const isLocked = isEnabled && unlockedUntil === 0

  const requirePin = useCallback(
    (onSuccess: () => void) => {
      if (!isEnabled) {
        onSuccess()
        return
      }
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

  /**
   * Called by the dialog once the SERVER has accepted the PIN and set the
   * cookie. `expiresAt` comes from the server response, so the client clock
   * cannot be used to extend the window — a tampered value here only changes
   * when this browser stops showing "unlocked", never what the server allows.
   */
  const handleSuccess = useCallback(
    (expiresAt: number) => {
      scheduleRelock(expiresAt)
      setShowDialog(false)
      if (pendingCallback) {
        pendingCallback()
        setPendingCallback(null)
      }
    },
    [scheduleRelock, pendingCallback]
  )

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

  const lock = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    setUnlockedUntil(0)
    void lockParentalLock()
  }, [])

  return (
    <ParentalLockContext.Provider
      value={{ isLocked, isEnabled, requirePin, withPinCheck, unlock, lock }}
    >
      {children}
      {showDialog && (
        <PinDialog
          householdId={householdId}
          onSuccess={handleSuccess}
          onCancel={handleCancel}
        />
      )}
    </ParentalLockContext.Provider>
  )
}
