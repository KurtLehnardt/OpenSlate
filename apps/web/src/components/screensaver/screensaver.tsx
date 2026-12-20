'use client'

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react'
import { useScreensaverContext, type TransitionStyle, type ScreensaverPhoto } from '@/lib/hooks/use-screensaver'
import { useHousehold } from '@/lib/hooks/use-household'
import { warnTransformFallback } from '@/lib/image-transform'
import { isScreensaverDebugEnabled, isTapShieldActive } from '@/lib/screensaver-idle'
import { formatTime, getTimeFormat, type TimeFormat } from '@/lib/time-format'
import { Volume2, VolumeX } from 'lucide-react'

// ---------------------------------------------------------------------------
// prefers-reduced-motion
// ---------------------------------------------------------------------------
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia(REDUCED_MOTION_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => (typeof window !== 'undefined' && !!window.matchMedia
      ? window.matchMedia(REDUCED_MOTION_QUERY).matches
      : false),
    () => false
  )
}

// ---------------------------------------------------------------------------
// Tap shield: a transparent layer over the page for a moment after the
// screensaver goes away, so the tap that dismissed it does not also click
// whatever was underneath (iOS fires the click after the overlay is gone).
// ---------------------------------------------------------------------------
function TapShield({ until }: { until: number }) {
  const [visible, setVisible] = useState(() => isTapShieldActive(until, Date.now()))

  useEffect(() => {
    if (!visible) return
    const remaining = Math.max(0, until - Date.now())
    const id = setTimeout(() => setVisible(false), remaining)
    // Belt and braces: a click already targeted at an element below the shield
    // (touchstart landed before it mounted) is swallowed in the capture phase.
    const swallow = (e: Event) => {
      if (!isTapShieldActive(until, Date.now())) return
      e.stopPropagation()
      e.preventDefault()
    }
    window.addEventListener('click', swallow, true)
    return () => {
      clearTimeout(id)
      window.removeEventListener('click', swallow, true)
    }
  }, [visible, until])

  if (!visible) return null
  return (
    <div
      data-testid="screensaver-tap-shield"
      aria-hidden
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99997,
        background: 'transparent',
        touchAction: 'none',
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// Clock overlay
// ---------------------------------------------------------------------------
function ClockOverlay({ timezone, timeFormat }: { timezone: string; timeFormat: TimeFormat }) {
  const [time, setTime] = useState('')

  useEffect(() => {
    function tick() {
      setTime(formatTime(new Date(), timeFormat, timezone))
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timezone, timeFormat])

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '2rem',
        right: '2rem',
        color: 'rgba(255,255,255,0.9)',
        fontSize: 'clamp(4rem, 12vw, 6rem)',
        fontWeight: 300,
        fontVariantNumeric: 'tabular-nums',
        letterSpacing: '0.05em',
        textShadow: '0 2px 8px rgba(0,0,0,0.7), 0 0 30px rgba(0,0,0,0.5), 0 0 2px rgba(0,0,0,0.9)',
        pointerEvents: 'none',
        zIndex: 2,
      }}
    >
      {time}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Empty state: no photos to show (no photos uploaded, or none could be loaded).
// A large clock and date, so the display visibly entered screensaver mode
// instead of looking like nothing happened.
// ---------------------------------------------------------------------------
function ClockFallback({ timezone, timeFormat }: { timezone: string; timeFormat: TimeFormat }) {
  // Only mounted once the screensaver is active, i.e. never during SSR.
  const [now, setNow] = useState<Date>(() => new Date())

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const time = formatTime(now, timeFormat, timezone)
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(now)

  return (
    <div
      data-testid="screensaver-empty-state"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.75rem',
        color: 'rgba(255,255,255,0.9)',
        textAlign: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          fontSize: 'clamp(5rem, 22vw, 14rem)',
          fontWeight: 200,
          fontVariantNumeric: 'tabular-nums',
          letterSpacing: '0.03em',
          lineHeight: 1,
        }}
      >
        {time}
      </div>
      <div style={{ fontSize: 'clamp(1.25rem, 4vw, 2.5rem)', fontWeight: 300, opacity: 0.8 }}>
        {date}
      </div>
      <div style={{ marginTop: '1.5rem', fontSize: '0.875rem', fontWeight: 300, opacity: 0.35 }}>
        No photos for the screensaver. Add photos in Photos to see a slideshow here.
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Development debug indicator: seconds until the screensaver starts.
// Shown when NODE_ENV is development or the URL has ?debugScreensaver=1.
// ---------------------------------------------------------------------------
const subscribeNever = () => () => {}

function ScreensaverDebug() {
  const { isActive, idleTimeoutMs, getSecondsUntilIdle, photos } = useScreensaverContext()
  // Read once; false on the server so hydration matches.
  const enabled = useSyncExternalStore(
    subscribeNever,
    () => isScreensaverDebugEnabled(window.location.search, process.env.NODE_ENV),
    () => false
  )
  const [seconds, setSeconds] = useState<number | null>(null)

  // Tick only while the indicator is actually shown.
  useEffect(() => {
    if (!enabled) return
    const tick = () => setSeconds(getSecondsUntilIdle())
    const first = setTimeout(tick, 0)
    const id = setInterval(tick, 500)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [enabled, getSecondsUntilIdle])

  if (!enabled) return null

  let status: string
  if (idleTimeoutMs === null) status = 'disabled (timeout: never)'
  else if (isActive) status = 'ACTIVE'
  else status = `idle in ${seconds ?? '?'}s`

  return (
    <div
      data-testid="screensaver-debug"
      aria-hidden
      style={{
        position: 'fixed',
        top: 'calc(env(safe-area-inset-top, 0px) + 0.5rem)',
        left: '0.5rem',
        zIndex: 100000,
        pointerEvents: 'none',
        background: 'rgba(0,0,0,0.75)',
        color: '#7CFC9A',
        font: '12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace',
        padding: '0.25rem 0.5rem',
        borderRadius: '0.375rem',
      }}
    >
      screensaver: {status}
      {idleTimeoutMs !== null ? ` / timeout ${Math.round(idleTimeoutMs / 1000)}s` : ''} / photos {photos.length}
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
  const reducedMotion = usePrefersReducedMotion()
  /**
   * The URL whose transformed rendition failed, if any.
   *
   * Compared against the *current* `photo.url` rather than held as a boolean:
   * the two slots are long-lived component instances whose `photo` prop
   * changes on every advance, so a boolean would leak one photo's failure onto
   * the next. Comparing URLs makes the reset automatic and needs no `key` and
   * no state update inside an effect.
   */
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  const fallbackUrl = photo.original_url
  const hasFallback = !!fallbackUrl && fallbackUrl !== photo.url
  const src = hasFallback && failedUrl === photo.url ? fallbackUrl : photo.url

  /**
   * A CSS `background-image` reports no load or error events, so probe the URL
   * with an Image first. The browser serves both from the same cache entry, so
   * this is not a second download.
   */
  useEffect(() => {
    if (!hasFallback) return
    const probe = new Image()
    probe.onerror = () => {
      warnTransformFallback('screensaver')
      setFailedUrl(photo.url)
    }
    probe.src = photo.url
    return () => {
      probe.onerror = null
    }
  }, [photo.url, hasFallback])

  const baseStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    backgroundImage: `url(${src})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    zIndex,
  }

  // Reduced motion: no sliding, no Ken Burns pan/zoom, no animated crossfade.
  if (reducedMotion) {
    return (
      <div
        style={{
          ...baseStyle,
          opacity: visible ? 1 : 0,
          transition: 'none',
        }}
      />
    )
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
  const { isActive, dismiss, photos, transition, interval, tapShieldUntil } = useScreensaverContext()
  const { household } = useHousehold()
  const timeFormat = getTimeFormat(household.settings)

  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>('a')
  const [slotAIndex, setSlotAIndex] = useState(0)
  const [slotBIndex, setSlotBIndex] = useState(1)
  const [videoMuted, setVideoMuted] = useState(true)

  // ALL mutable state for the interval — refs only, zero closures over React state.
  const idxRef = useRef(0)
  const slotRef = useRef<'a' | 'b'>('a')
  const photosRef = useRef(photos)
  const intervalMsRef = useRef(interval)
  const intervalIdRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Keep refs in sync with props (no re-renders, no effect re-runs)
  photosRef.current = photos
  intervalMsRef.current = interval

  const currentIndex = activeSlot === 'a' ? slotAIndex : slotBIndex
  const currentItem = photos[currentIndex] as ScreensaverPhoto | undefined
  const currentIsVideo = currentItem?.type === 'video'

  // The advance function — reads ONLY from refs, never stale
  function advance() {
    const p = photosRef.current
    if (p.length <= 1) return

    const nextIdx = (idxRef.current + 1) % p.length
    idxRef.current = nextIdx

    if (slotRef.current === 'a') {
      setSlotBIndex(nextIdx)
      slotRef.current = 'b'
      setActiveSlot('b')
    } else {
      setSlotAIndex(nextIdx)
      slotRef.current = 'a'
      setActiveSlot('a')
    }

    // Preload next
    const preloadIdx = (nextIdx + 1) % p.length
    if (p[preloadIdx]?.type !== 'video') {
      const img = new Image()
      img.src = p[preloadIdx].url
    }
  }

  // Single interval — created once when screensaver activates, destroyed when it deactivates.
  // The interval callback calls advance() which reads from refs. Never goes stale.
  useEffect(() => {
    if (!isActive || photos.length <= 1) {
      if (intervalIdRef.current) { clearInterval(intervalIdRef.current); intervalIdRef.current = null }
      return
    }

    // Create one interval. It lives for the entire screensaver session.
    intervalIdRef.current = setInterval(() => {
      // Skip if current item is a video (videos advance via onEnded)
      const currentIdx = idxRef.current
      const item = photosRef.current[currentIdx]
      if (item?.type === 'video') return

      advance()
    }, interval)

    return () => {
      if (intervalIdRef.current) { clearInterval(intervalIdRef.current); intervalIdRef.current = null }
    }
  // Only re-create interval when screensaver activates/deactivates or interval changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, photos.length, interval])

  // Reset when becoming active
  useEffect(() => {
    if (isActive) {
      idxRef.current = 0
      slotRef.current = 'a'
      setActiveSlot('a')
      setSlotAIndex(0)
      setSlotBIndex(photos.length > 1 ? 1 : 0)
      setVideoMuted(true)
    }
  }, [isActive, photos.length])

  const handleVideoEnded = useCallback(() => {
    advance()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleToggleMute = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation()
    setVideoMuted((prev) => !prev)
  }, [])

  const handleDismiss = useCallback(() => {
    dismiss()
  }, [dismiss])

  if (!isActive) {
    return (
      <>
        <div style={{ display: 'none' }} aria-hidden />
        <TapShield key={tapShieldUntil} until={tapShieldUntil} />
        <ScreensaverDebug />
      </>
    )
  }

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
          <ClockFallback timezone={household.timezone} timeFormat={timeFormat} />
        )}

        {hasPhotos && <ClockOverlay timezone={household.timezone} timeFormat={timeFormat} />}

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

      <ScreensaverDebug />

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
