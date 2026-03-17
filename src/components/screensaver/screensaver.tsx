'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useScreensaver, type TransitionStyle, type ScreensaverPhoto } from '@/lib/hooks/use-screensaver'
import { useHousehold } from '@/lib/hooks/use-household'

// ---------------------------------------------------------------------------
// Clock overlay
// ---------------------------------------------------------------------------
function ClockOverlay({ timezone }: { timezone: string }) {
  const [time, setTime] = useState('')

  useEffect(() => {
    function tick() {
      setTime(
        new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        }).format(new Date())
      )
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timezone])

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '2rem',
        right: '2rem',
        color: 'rgba(255,255,255,0.35)',
        fontSize: 'clamp(1rem, 3vw, 1.5rem)',
        fontWeight: 300,
        fontVariantNumeric: 'tabular-nums',
        letterSpacing: '0.05em',
        pointerEvents: 'none',
        zIndex: 2,
      }}
    >
      {time}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Photo slide
// ---------------------------------------------------------------------------
function PhotoSlide({
  photo,
  state,
  transition,
}: {
  photo: ScreensaverPhoto
  state: 'current' | 'next' | 'hidden'
  transition: TransitionStyle
}) {
  const baseStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    backgroundImage: `url(${photo.url})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
  }

  if (transition === 'fade') {
    return (
      <div
        style={{
          ...baseStyle,
          opacity: state === 'current' ? 1 : 0,
          transition: 'opacity 1s ease-in-out',
        }}
      />
    )
  }

  if (transition === 'slide') {
    const transform =
      state === 'current'
        ? 'translateX(0)'
        : state === 'next'
          ? 'translateX(100%)'
          : 'translateX(-100%)'
    return (
      <div
        style={{
          ...baseStyle,
          transform,
          transition: 'transform 1s ease-in-out',
        }}
      />
    )
  }

  // ken-burns
  const isVisible = state === 'current'
  return (
    <div
      style={{
        ...baseStyle,
        opacity: isVisible ? 1 : 0,
        transition: 'opacity 1.5s ease-in-out',
        animation: isVisible ? 'kenBurns 12s ease-in-out infinite alternate' : 'none',
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// Main screensaver component
// ---------------------------------------------------------------------------
export function Screensaver() {
  const { isActive, dismiss, photos, transition, interval } = useScreensaver()
  const { household } = useHousehold()

  const [currentIndex, setCurrentIndex] = useState(0)
  const [nextIndex, setNextIndex] = useState(1)
  const [showNext, setShowNext] = useState(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Preload next image
  useEffect(() => {
    if (!isActive || photos.length === 0) return
    const idx = (currentIndex + 1) % photos.length
    const img = new Image()
    img.src = photos[idx].url
  }, [isActive, currentIndex, photos])

  // Photo cycling
  useEffect(() => {
    if (!isActive || photos.length <= 1) return

    intervalRef.current = setInterval(() => {
      setShowNext(true)
      setNextIndex((prev) => (prev + 1) % photos.length)

      // After transition completes, swap current to next
      setTimeout(() => {
        setCurrentIndex((prev) => (prev + 1) % photos.length)
        setShowNext(false)
      }, 1200)
    }, interval)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [isActive, photos.length, interval])

  // Reset indices when becoming active
  useEffect(() => {
    if (isActive) {
      setCurrentIndex(0)
      setNextIndex(1)
      setShowNext(false)
    }
  }, [isActive])

  if (!isActive) return null

  const hasPhotos = photos.length > 0

  return (
    <>
      <div
        onClick={dismiss}
        onTouchStart={dismiss}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') dismiss()
        }}
        aria-label="Tap to dismiss screensaver"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 99998,
          backgroundColor: '#000',
          cursor: 'pointer',
          userSelect: 'none',
          WebkitTapHighlightColor: 'transparent',
          overflow: 'hidden',
        }}
      >
        {hasPhotos ? (
          <>
            <PhotoSlide
              photo={photos[currentIndex]}
              state="current"
              transition={transition}
            />
            {showNext && photos.length > 1 && (
              <PhotoSlide
                photo={photos[nextIndex]}
                state={showNext ? 'current' : 'next'}
                transition={transition}
              />
            )}
          </>
        ) : (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'rgba(255,255,255,0.15)',
              fontSize: '1.125rem',
              fontWeight: 300,
            }}
          >
            No photos for screensaver
          </div>
        )}

        <ClockOverlay timezone={household.timezone} />

        {/* Tap hint */}
        <div
          style={{
            position: 'absolute',
            bottom: '2rem',
            left: '2rem',
            color: 'rgba(255,255,255,0.15)',
            fontSize: '0.875rem',
            fontWeight: 300,
            pointerEvents: 'none',
            zIndex: 2,
          }}
        >
          Tap anywhere to dismiss
        </div>
      </div>

      {/* Ken Burns animation keyframes */}
      <style>{`
        @keyframes kenBurns {
          0% { transform: scale(1) translate(0, 0); }
          100% { transform: scale(1.1) translate(-2%, -1%); }
        }
      `}</style>
    </>
  )
}
