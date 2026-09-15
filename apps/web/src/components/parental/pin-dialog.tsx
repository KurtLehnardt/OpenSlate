'use client'

import { useState, useCallback, useEffect } from 'react'
import { unlockParentalLock } from '@/app/(dashboard)/household/parental-actions'

interface PinDialogProps {
  householdId: string
  /** Receives the server-issued expiry (epoch ms) for this unlock. */
  onSuccess: (expiresAt: number) => void
  onCancel: () => void
}

/**
 * PIN keypad.
 *
 * The digits typed here are sent to a server action and compared inside
 * Postgres by `verify_parental_pin`. This component has no hash, no salt, and
 * no way to decide the answer for itself — which is the entire fix. Previously
 * it received `household.parental_lock_pin_hash` and
 * `household.parental_lock_pin_salt` as props and ran PBKDF2 in the browser,
 * so the material needed to crack a 4-digit PIN offline was sitting in React
 * state on the family wall display.
 */
export function PinDialog({ householdId, onSuccess, onCancel }: PinDialogProps) {
  const [digits, setDigits] = useState<string[]>([])
  const [error, setError] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  /**
   * Set when the server reports a lockout (five wrong PINs). The keypad is
   * retired rather than shaken: the throttle is enforced in the database, so
   * further taps would only extend the lockout while looking like ordinary
   * failures.
   */
  const [throttled, setThrottled] = useState(false)

  const handleDigit = useCallback(
    async (digit: string) => {
      if (checking || throttled) return
      setError(false)
      setMessage(null)

      const next = [...digits, digit]
      setDigits(next)

      if (next.length === 4) {
        setChecking(true)
        try {
          const result = await unlockParentalLock(householdId, next.join(''))

          if (result.success && result.expiresAt) {
            onSuccess(result.expiresAt)
            return
          }

          setError(true)
          setMessage(result.error ?? 'Incorrect PIN')
          if (result.throttled) {
            setThrottled(true)
            setDigits([])
            setChecking(false)
            return
          }
        } catch {
          setError(true)
          setMessage('Could not reach the server. Try again.')
        }

        setTimeout(() => {
          setDigits([])
          setError(false)
          setChecking(false)
        }, 600)
      }
    },
    [digits, checking, throttled, householdId, onSuccess]
  )

  const handleBackspace = useCallback(() => {
    if (checking || throttled) return
    setDigits((prev) => prev.slice(0, -1))
    setError(false)
    setMessage(null)
  }, [checking, throttled])

  // Keyboard support
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key >= '0' && e.key <= '9') {
        handleDigit(e.key)
      } else if (e.key === 'Backspace') {
        handleBackspace()
      } else if (e.key === 'Escape') {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleDigit, handleBackspace, onCancel])

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-xs rounded-xl bg-background p-6 shadow-lg ring-1 ring-foreground/10">
        <div className="mb-2 text-center">
          <h3 className="text-base font-medium">Enter PIN</h3>
          <p className="text-sm text-muted-foreground">
            Enter your 4-digit parental lock PIN
          </p>
        </div>

        {/* Dot indicators */}
        <div
          className={`my-6 flex items-center justify-center gap-4 ${error ? 'animate-shake' : ''}`}
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`h-4 w-4 rounded-full border-2 transition-colors ${
                digits[i]
                  ? error
                    ? 'border-destructive bg-destructive'
                    : 'border-primary bg-primary'
                  : 'border-muted-foreground bg-transparent'
              }`}
            />
          ))}
        </div>

        {message && (
          <p
            role="alert"
            aria-live="assertive"
            className="mb-4 text-center text-sm text-destructive"
          >
            {message}
          </p>
        )}

        {/* Keypad — withdrawn entirely while locked out, since every further
            attempt is rejected before the PIN is even compared. */}
        {!throttled && (
          <div className="grid grid-cols-3 gap-3">
            {keys.map((key, i) => {
              if (key === '') {
                return <div key={i} />
              }
              if (key === 'del') {
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={handleBackspace}
                    aria-label="Delete last digit"
                    className="flex h-16 items-center justify-center rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:bg-muted active:bg-muted/80"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z" />
                      <line x1="18" x2="12" y1="9" y2="15" />
                      <line x1="12" x2="18" y1="9" y2="15" />
                    </svg>
                  </button>
                )
              }
              return (
                <button
                  key={i}
                  type="button"
                  disabled={checking}
                  onClick={() => handleDigit(key)}
                  className="flex h-16 items-center justify-center rounded-lg bg-muted text-xl font-semibold transition-colors hover:bg-muted/80 active:bg-muted/60 disabled:opacity-60"
                >
                  {key}
                </button>
              )
            })}
          </div>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="mt-4 w-full rounded-lg py-3 text-sm text-muted-foreground transition-colors hover:bg-muted"
        >
          {throttled ? 'Close' : 'Cancel'}
        </button>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-6px); }
          80% { transform: translateX(6px); }
        }
        .animate-shake {
          animation: shake 0.4s ease-in-out;
        }
      ` }} />
    </div>
  )
}
