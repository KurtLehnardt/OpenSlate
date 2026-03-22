'use client'

import { useState, useCallback, useEffect } from 'react'
import { verifyPin } from '@/lib/pin'
import { useHousehold } from '@/lib/hooks/use-household'

interface PinDialogProps {
  onSuccess: () => void
  onCancel: () => void
}

export function PinDialog({ onSuccess, onCancel }: PinDialogProps) {
  const { household } = useHousehold()
  const [digits, setDigits] = useState<string[]>([])
  const [error, setError] = useState(false)
  const [checking, setChecking] = useState(false)

  const pinHash = household.parental_lock_pin_hash
  const pinSalt = household.parental_lock_pin_salt

  const handleDigit = useCallback(
    async (digit: string) => {
      if (checking) return
      setError(false)

      const next = [...digits, digit]
      setDigits(next)

      if (next.length === 4) {
        setChecking(true)
        const pin = next.join('')
        const valid = pinHash && pinSalt ? await verifyPin(pin, pinHash, pinSalt) : false

        if (valid) {
          onSuccess()
        } else {
          setError(true)
          setTimeout(() => {
            setDigits([])
            setError(false)
            setChecking(false)
          }, 600)
        }
      }
    },
    [digits, checking, pinHash, pinSalt, onSuccess]
  )

  const handleBackspace = useCallback(() => {
    if (checking) return
    setDigits((prev) => prev.slice(0, -1))
    setError(false)
  }, [checking])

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

        {/* Keypad */}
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
                onClick={() => handleDigit(key)}
                className="flex h-16 items-center justify-center rounded-lg bg-muted text-xl font-semibold transition-colors hover:bg-muted/80 active:bg-muted/60"
              >
                {key}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="mt-4 w-full rounded-lg py-3 text-sm text-muted-foreground transition-colors hover:bg-muted"
        >
          Cancel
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
