'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useScreensaver, type TransitionStyle, type ScreensaverPhoto } from '@/lib/hooks/use-screensaver'
import { useHousehold } from '@/lib/hooks/use-household'
import { Volume2, VolumeX } from 'lucide-react'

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
// Video slide
// ---------------------------------------------------------------------------
function VideoSlide({
  photo,
  state,
  muted,
  onEnded,
  onToggleMute,
}: {
  photo: ScreensaverPhoto
  state: 'current' | 'next' | 'hidden'
  muted: boolean
  onEnded: () => void
  onToggleMute: (e: React.MouseEvent | React.TouchEvent) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const isVisible = state === 'current'

  useEffect(() => {
    if (!videoRef.current) return
    if (isVisible) {
      videoRef.current.currentTime = 0
      videoRef.current.play().catch(() => {
        // Autoplay may be blocked; silently ignore
      })
    } else {
      videoRef.current.pause()
    }
  }, [isVisible])

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted
    }
  }, [muted])

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        opacity: isVisible ? 1 : 0,
        transition: 'opacity 1s ease-in-out',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#000',
      }}
    >
      <video
        ref={videoRef}
        src={photo.url}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
        }}
        muted={muted}
        playsInline
        onEnded={onEnded}
      />
      {/* Mute/unmute indicator */}
      {isVisible && (
        <button
          type="button"
          onClick={onToggleMute}
          onTouchStart={onToggleMute}
          style={{
            position: 'absolute',
            bottom: '5rem',
            left: '2rem',
            background: 'rgba(0,0,0,0.5)',
            border: 'none',
            borderRadius: '50%',
            width: '3rem',
            height: '3rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            zIndex: 3,
          }}
          aria-label={muted ? 'Unmute video' : 'Mute video'}
        >
          {muted ? (
            <VolumeX style={{ width: '1.25rem', height: '1.25rem', color: 'rgba(255,255,255,0.7)' }} />
          ) : (
            <Volume2 style={{ width: '1.25rem', height: '1.25rem', color: 'rgba(255,255,255,0.7)' }} />
          )}
        </button>
      )}
    </div>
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
  const [videoMuted, setVideoMuted] = useState(true)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const transitionTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  const currentItem = photos[currentIndex] as ScreensaverPhoto | undefined
  const nextItem = photos[nextIndex] as ScreensaverPhoto | undefined
  const currentIsVideo = currentItem?.type === 'video'

  // Advance to next item
  const advanceToNext = useCallback(() => {
    if (photos.length <= 1) return
    if (transitionTimeoutRef.current) return // transition already in progress

    // Clear the cycling interval — it will be restarted after the transition
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }

    setShowNext(true)

    // After transition completes, swap current to next and restart interval
    transitionTimeoutRef.current = setTimeout(() => {
      setCurrentIndex((prev) => {
        const next = (prev + 1) % photos.length
        setNextIndex((next + 1) % photos.length)
        return next
      })
      setShowNext(false)
      transitionTimeoutRef.current = null
    }, 1200)
  }, [photos.length])

  // Preload next image (only for photos)
  useEffect(() => {
    if (!isActive || photos.length === 0) return
    const idx = (currentIndex + 1) % photos.length
    const nextPhoto = photos[idx]
    if (nextPhoto?.type !== 'video') {
      const img = new Image()
      img.src = nextPhoto.url
    }
  }, [isActive, currentIndex, photos])

  // Photo cycling — only for photo items (videos advance on onEnded)
  // Depends on currentIndex so the interval restarts after each transition completes
  useEffect(() => {
    if (!isActive || photos.length <= 1) return

    // If current item is a video, don't start interval — video ends via onEnded
    if (currentIsVideo) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
      return
    }

    intervalRef.current = setInterval(() => {
      advanceToNext()
    }, interval)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
      if (transitionTimeoutRef.current) clearTimeout(transitionTimeoutRef.current)
    }
  }, [isActive, photos.length, interval, currentIsVideo, currentIndex, advanceToNext])

  // Reset indices when becoming active
  useEffect(() => {
    if (isActive) {
      setCurrentIndex(0)
      setNextIndex(1)
      setShowNext(false)
      setVideoMuted(true)
    }
  }, [isActive])

  // Handle video ended
  const handleVideoEnded = useCallback(() => {
    advanceToNext()
  }, [advanceToNext])

  // Handle mute toggle — stop event propagation so it doesn't dismiss screensaver
  const handleToggleMute = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation()
    setVideoMuted((prev) => !prev)
  }, [])

  // Dismiss handler that ignores clicks on the mute button
  const handleDismiss = useCallback(() => {
    dismiss()
  }, [dismiss])

  if (!isActive) return <div style={{ display: 'none' }} aria-hidden />

  const hasPhotos = photos.length > 0

  return (
    <>
      <div
        onClick={handleDismiss}
        onTouchStart={handleDismiss}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') handleDismiss()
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
            {/* Current item */}
            {currentItem && (
              currentItem.type === 'video' ? (
                <VideoSlide
                  photo={currentItem}
                  state="current"
                  muted={videoMuted}
                  onEnded={handleVideoEnded}
                  onToggleMute={handleToggleMute}
                />
              ) : (
                <PhotoSlide
                  photo={currentItem}
                  state="current"
                  transition={transition}
                />
              )
            )}
            {/* Next item (during transition) */}
            {showNext && nextItem && photos.length > 1 && (
              nextItem.type === 'video' ? (
                <VideoSlide
                  photo={nextItem}
                  state={showNext ? 'current' : 'next'}
                  muted={videoMuted}
                  onEnded={handleVideoEnded}
                  onToggleMute={handleToggleMute}
                />
              ) : (
                <PhotoSlide
                  photo={nextItem}
                  state={showNext ? 'current' : 'next'}
                  transition={transition}
                />
              )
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
