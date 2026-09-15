'use client'

import { useState, useEffect, useCallback, createContext, useContext } from 'react'
import { useIdle } from './use-idle'
import { useHousehold } from './use-household'
import { useSleepMode } from './use-sleep-mode'
import { getScreensaverPhotos } from '@/app/(dashboard)/photos/actions'
import type { Media } from '@/types/database'

export type TransitionStyle = 'fade' | 'slide' | 'ken-burns'
export type PhotoOrder = 'shuffle' | 'newest' | 'oldest'

export interface ScreensaverPhoto extends Media {
  url: string
  /**
   * Untransformed signed URL for the same object.
   *
   * `url` is downscaled by Supabase Storage's image transformer, which is a
   * Pro-plan feature; on Free the render endpoint rejects and `url` will not
   * load. PhotoSlide falls back to this so the screensaver degrades to
   * full-size originals rather than to a blank screen. Equal to `url` when
   * there is nothing to fall back from (videos, Google Photos references).
   */
  original_url: string | null
  thumbnail_url: string | null
}

export interface ScreensaverSettings {
  screensaver_idle_timeout: number
  screensaver_cycle_interval: number
  screensaver_transition: TransitionStyle
  screensaver_photo_order: PhotoOrder
}

const DEFAULTS: ScreensaverSettings = {
  screensaver_idle_timeout: 300000, // 5 min
  screensaver_cycle_interval: 10000, // 10 sec
  screensaver_transition: 'fade',
  screensaver_photo_order: 'shuffle',
}

function parseSettings(settings: unknown): ScreensaverSettings {
  if (!settings || typeof settings !== 'object') return DEFAULTS
  const s = settings as Record<string, unknown>
  return {
    screensaver_idle_timeout:
      typeof s.screensaver_idle_timeout === 'number'
        ? s.screensaver_idle_timeout
        : DEFAULTS.screensaver_idle_timeout,
    screensaver_cycle_interval:
      typeof s.screensaver_cycle_interval === 'number'
        ? s.screensaver_cycle_interval
        : DEFAULTS.screensaver_cycle_interval,
    screensaver_transition:
      s.screensaver_transition === 'fade' ||
      s.screensaver_transition === 'slide' ||
      s.screensaver_transition === 'ken-burns'
        ? s.screensaver_transition
        : DEFAULTS.screensaver_transition,
    screensaver_photo_order:
      s.screensaver_photo_order === 'shuffle' ||
      s.screensaver_photo_order === 'newest' ||
      s.screensaver_photo_order === 'oldest'
        ? s.screensaver_photo_order
        : DEFAULTS.screensaver_photo_order,
  }
}

export interface UseScreensaverReturn {
  isActive: boolean
  dismiss: () => void
  preview: () => void
  refreshPhotos: () => void
  photos: ScreensaverPhoto[]
  transition: TransitionStyle
  interval: number
}

// ---------------------------------------------------------------------------
// Context — shared between Screensaver component and any preview buttons
// ---------------------------------------------------------------------------
const ScreensaverContext = createContext<UseScreensaverReturn | null>(null)

const FALLBACK: UseScreensaverReturn = {
  isActive: false,
  refreshPhotos: () => {},
  dismiss: () => {},
  preview: () => {},
  photos: [],
  transition: 'fade',
  interval: 10000,
}

export function useScreensaverContext(): UseScreensaverReturn {
  const ctx = useContext(ScreensaverContext)
  return ctx ?? FALLBACK
}

/**
 * Provider that manages screensaver state. Mount once in the dashboard layout.
 * Both the Screensaver component and settings preview button read from this.
 */
export function ScreensaverProvider({ children }: { children: React.ReactNode }) {
  const value = useScreensaverInternal()
  return (
    <ScreensaverContext.Provider value={value}>
      {children}
    </ScreensaverContext.Provider>
  )
}

// ---------------------------------------------------------------------------
// Internal hook (only used by the provider)
// ---------------------------------------------------------------------------
function useScreensaverInternal(): UseScreensaverReturn {
  const { household } = useHousehold()
  const config = parseSettings(household.settings)

  // 0 or negative timeout means "Never"
  const timeoutMs = config.screensaver_idle_timeout > 0 ? config.screensaver_idle_timeout : Infinity

  const { isIdle, reset: resetIdle } = useIdle(
    timeoutMs === Infinity ? 999999999 : timeoutMs
  )

  const { isSleepTime } = useSleepMode(
    household.sleep_start,
    household.sleep_end,
    household.timezone
  )

  const [photos, setPhotos] = useState<ScreensaverPhoto[]>([])
  const [dismissed, setDismissed] = useState(false)
  const [forceActive, setForceActive] = useState(false)

  // Apply ordering to photos
  function applyOrder(items: ScreensaverPhoto[], order: string): ScreensaverPhoto[] {
    if (order === 'shuffle') {
      const shuffled = [...items]
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
      }
      return shuffled
    }
    if (order === 'newest') {
      return [...items].sort((a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
    }
    if (order === 'oldest') {
      return [...items].sort((a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      )
    }
    return items
  }

  // Fetch and order photos — callable from outside via refreshPhotos
  const fetchPhotos = useCallback(() => {
    getScreensaverPhotos(household.id).then((result) => {
      if (result.photos) {
        setPhotos(applyOrder(result.photos as ScreensaverPhoto[], config.screensaver_photo_order))
      }
    })
  }, [household.id, config.screensaver_photo_order])

  // Fetch on mount and when order setting changes
  useEffect(() => {
    fetchPhotos()
  }, [fetchPhotos])

  // Reset dismissed state when user becomes active again
  useEffect(() => {
    if (!isIdle) {
      setDismissed(false)
    }
  }, [isIdle])

  const dismiss = useCallback(() => {
    setDismissed(true)
    setForceActive(false)
    resetIdle()
  }, [resetIdle])

  const preview = useCallback(() => {
    setForceActive(true)
    setDismissed(false)
  }, [])

  const isActive =
    forceActive ||
    (isIdle &&
    !dismissed &&
    !isSleepTime &&
    timeoutMs !== Infinity)

  // Refresh Google Photos URLs every 30 minutes while screensaver is active
  // baseUrls expire after ~1 hour, so we refresh at 30min to stay ahead
  useEffect(() => {
    if (!isActive || photos.length === 0) return
    const hasGooglePhotos = photos.some((p: any) => p.google_photos_id)
    if (!hasGooglePhotos) return

    const interval = setInterval(() => {
      getScreensaverPhotos(household.id).then((result) => {
        if (result.photos) {
          setPhotos((prev) => prev.map((p) => {
            const fresh = (result.photos as ScreensaverPhoto[]).find((f) => f.id === p.id)
            return fresh
              ? {
                  ...p,
                  url: fresh.url,
                  // Must be refreshed too: it is a signed URL with the same
                  // 1h expiry, so keeping the stale one would leave the
                  // fallback broken exactly when it is needed.
                  original_url: fresh.original_url,
                  thumbnail_url: fresh.thumbnail_url,
                }
              : p
          }))
        }
      })
    }, 30 * 60 * 1000)

    return () => clearInterval(interval)
  }, [isActive, photos.length, household.id])

  return {
    isActive,
    dismiss,
    preview,
    refreshPhotos: fetchPhotos,
    photos,
    transition: config.screensaver_transition,
    interval: config.screensaver_cycle_interval,
  }
}

/**
 * @deprecated Use useScreensaverContext() instead. This hook creates isolated state.
 */
export function useScreensaver(): UseScreensaverReturn {
  return useScreensaverInternal()
}
