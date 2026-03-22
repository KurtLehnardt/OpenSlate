'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useScreensaverContext, type TransitionStyle, type ScreensaverPhoto } from '@/lib/hooks/use-screensaver'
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
// Photo slide — uses z-index layering for transitions
// ---------------------------------------------------------------------------
function PhotoSlide({
  photo,
  visible,
  transition,
  zIndex,
}: {
  photo: ScreensaverPhoto
  visible: boolean
  transition: TransitionStyle
  zIndex: number
}) {
  const baseStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    backgroundImage: `url(${photo.url})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    zIndex,
  }

  if (transition === 'fade') {
    return (
      <div
        style={{
          ...baseStyle,
          opacity: visible ? 1 : 0,
          transition: 'opacity 1.2s ease-in-out',
        }}
      />
    )
  }

  if (transition === 'slide') {
    return (
      <div
        style={{
          ...baseStyle,
          transform: visible ? 'translateX(0)' : 'translateX(100%)',
          transition: 'transform 1.2s ease-in-out',
        }}
      />
    )
  }

  // ken-burns
  return (
    <div
      style={{
        ...baseStyle,
        opacity: visible ? 1 : 0,
        transition: 'opacity 1.5s ease-in-out',
        animation: visible ? 'kenBurns 12s ease-in-out infinite alternate' : 'none',
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// Video slide
// ---------------------------------------------------------------------------
function VideoSlide({
  photo,
  visible,
  muted,
  zIndex,
  onEnded,
  onToggleMute,
}: {
  photo: ScreensaverPhoto
  visible: boolean
  muted: boolean
  zIndex: number
  onEnded: () => void
  onToggleMute: (e: React.MouseEvent | React.TouchEvent) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!videoRef.current) return
    if (visible) {
      videoRef.current.currentTime = 0
      videoRef.current.play().catch(() => {
        // Autoplay may be blocked; silently ignore
      })
    } else {
      videoRef.current.pause()
    }
  }, [visible])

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
        opacity: visible ? 1 : 0,
        transition: 'opacity 1s ease-in-out',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#000',
        zIndex,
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
      {visible && (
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
// Uses a two-slot approach: slotA and slotB alternate being visible.
// The "active" slot fades in on top while the other fades out underneath.
// ---------------------------------------------------------------------------
export function Screensaver() {
  const { isActive, dismiss, photos, transition, interval } = useScreensaverContext()
  const { household } = useHousehold()

  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>('a')
  const [slotAIndex, setSlotAIndex] = useState(0)
  const [slotBIndex, setSlotBIndex] = useState(1)
  const [videoMuted, setVideoMuted] = useState(true)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Mutable index ref — the single source of truth for which photo is current.
  // State is only for triggering re-renders; the timer reads from this ref.
  const idxRef = useRef(0)
  const slotRef = useRef<'a' | 'b'>('a')

  const currentIndex = activeSlot === 'a' ? slotAIndex : slotBIndex
  const currentItem = photos[currentIndex] as ScreensaverPhoto | undefined
  const currentIsVideo = currentItem?.type === 'video'

  // Schedule the next advance. Called once after reset, then chains itself.
  const scheduleNext = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (photos.length <= 1) return

      const nextIdx = (idxRef.current + 1) % photos.length
      idxRef.current = nextIdx

      // Swap slot
      if (slotRef.current === 'a') {
        setSlotBIndex(nextIdx)
        requestAnimationFrame(() => {
          slotRef.current = 'b'
          setActiveSlot('b')
        })
      } else {
        setSlotAIndex(nextIdx)
        requestAnimationFrame(() => {
          slotRef.current = 'a'
          setActiveSlot('a')
        })
      }

      // Preload the one after next
      const preloadIdx = (nextIdx + 1) % photos.length
      if (photos[preloadIdx]?.type !== 'video') {
        const img = new Image()
        img.src = photos[preloadIdx].url
      }

      // Chain: schedule the next advance after this one completes
      scheduleNext()
    }, interval)
  }, [photos, interval])

  // Start/stop the cycling based on active state
  useEffect(() => {
    if (!isActive || photos.length <= 1 || currentIsVideo) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
      return
    }

    scheduleNext()

    return () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    }
  }, [isActive, photos.length, currentIsVideo, scheduleNext])

  // Reset when becoming active
  useEffect(() => {
    if (isActive) {
      idxRef.current = 0
      slotRef.current = 'a'
      setActiveSlot('a')
      setSlotAIndex(0)
      setSlotBIndex(photos.length > 1 ? 1 : 0)
      setVideoMuted(true)
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    }
  }, [isActive, photos.length])

  const handleVideoEnded = useCallback(() => {
    // Manually advance and restart the timer chain
    if (photos.length <= 1) return
    const nextIdx = (idxRef.current + 1) % photos.length
    idxRef.current = nextIdx
    if (slotRef.current === 'a') {
      setSlotBIndex(nextIdx)
      requestAnimationFrame(() => { slotRef.current = 'b'; setActiveSlot('b') })
    } else {
      setSlotAIndex(nextIdx)
      requestAnimationFrame(() => { slotRef.current = 'a'; setActiveSlot('a') })
    }
    scheduleNext()
  }, [photos.length, scheduleNext])

  const handleToggleMute = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation()
    setVideoMuted((prev) => !prev)
  }, [])

  const handleDismiss = useCallback(() => {
    dismiss()
  }, [dismiss])

  if (!isActive) return <div style={{ display: 'none' }} aria-hidden />

  const hasPhotos = photos.length > 0
  const photoA = photos[slotAIndex] as ScreensaverPhoto | undefined
  const photoB = photos[slotBIndex] as ScreensaverPhoto | undefined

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
            {/* Slot A */}
            {photoA && (
              photoA.type === 'video' ? (
                <VideoSlide
                  photo={photoA}
                  visible={activeSlot === 'a'}
                  muted={videoMuted}
                  zIndex={activeSlot === 'a' ? 1 : 0}
                  onEnded={handleVideoEnded}
                  onToggleMute={handleToggleMute}
                />
              ) : (
                <PhotoSlide
                  photo={photoA}
                  visible={activeSlot === 'a'}
                  transition={transition}
                  zIndex={activeSlot === 'a' ? 1 : 0}
                />
              )
            )}
            {/* Slot B */}
            {photoB && (
              photoB.type === 'video' ? (
                <VideoSlide
                  photo={photoB}
                  visible={activeSlot === 'b'}
                  muted={videoMuted}
                  zIndex={activeSlot === 'b' ? 1 : 0}
                  onEnded={handleVideoEnded}
                  onToggleMute={handleToggleMute}
                />
              ) : (
                <PhotoSlide
                  photo={photoB}
                  visible={activeSlot === 'b'}
                  transition={transition}
                  zIndex={activeSlot === 'b' ? 1 : 0}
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
            No photos for screensaver. Add photos to a screensaver album in Photos.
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
