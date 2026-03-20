'use client'

import { useState, useEffect, useCallback } from 'react'
import { useHousehold } from '@/lib/hooks/use-household'
import { useSleepMode } from '@/lib/hooks/use-sleep-mode'

export function SleepMode() {
  const { household } = useHousehold()
  const { isSleepTime, dismiss } = useSleepMode(
    household.sleep_start,
    household.sleep_end,
    household.timezone
  )

  const [visible, setVisible] = useState(false)
  const [opacity, setOpacity] = useState(0)
  const [clock, setClock] = useState('')

  // Update clock every second when visible
  useEffect(() => {
    if (!visible) return
    function tick() {
      const now = new Date()
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: household.timezone,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(now)
      setClock(parts)
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [visible, household.timezone])

  // Fade in when sleep starts
  useEffect(() => {
    if (isSleepTime) {
      setVisible(true)
      // Small delay so the element mounts at opacity 0 first
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setOpacity(1)
        })
      })
    } else if (visible) {
      // Was visible, now waking — fade out
      setOpacity(0)
      const timeout = setTimeout(() => setVisible(false), 1000)
      return () => clearTimeout(timeout)
    }
  }, [isSleepTime]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleWake = useCallback(() => {
    setOpacity(0)
    setTimeout(() => {
      setVisible(false)
      dismiss()
    }, 1000)
  }, [dismiss])

  if (!visible) return null

  return (
    <div
      onClick={handleWake}
      onTouchStart={handleWake}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') handleWake()
      }}
      aria-label="Tap to wake"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        backgroundColor: '#000',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        opacity,
        transition: opacity === 1 ? 'opacity 2s ease-in' : 'opacity 1s ease-out',
        userSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      {/* Pulsing moon */}
      <div
        style={{
          fontSize: '3rem',
          marginBottom: '2rem',
          animation: 'sleepPulse 4s ease-in-out infinite',
          opacity: 0.4,
        }}
      >
        &#127769;
      </div>

      {/* Clock */}
      <div
        style={{
          fontSize: 'clamp(3rem, 10vw, 6rem)',
          fontWeight: 200,
          color: 'rgba(255,255,255,0.25)',
          fontVariantNumeric: 'tabular-nums',
          letterSpacing: '0.05em',
        }}
      >
        {clock}
      </div>

      {/* Good night message */}
      <div
        style={{
          marginTop: '1rem',
          fontSize: 'clamp(1rem, 3vw, 1.5rem)',
          color: 'rgba(255,255,255,0.15)',
          fontWeight: 300,
        }}
      >
        Good night, {household.name}
      </div>

      {/* Tap hint */}
      <div
        style={{
          position: 'absolute',
          bottom: '3rem',
          fontSize: '0.875rem',
          color: 'rgba(255,255,255,0.1)',
        }}
      >
        Tap anywhere to wake
      </div>

      {/* CSS animation for pulse */}
      <style>{`
        @keyframes sleepPulse {
          0%, 100% { opacity: 0.3; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(1.1); }
        }
      `}</style>
    </div>
  )
}
