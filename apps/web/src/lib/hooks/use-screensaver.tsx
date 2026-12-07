'use client'

import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react'
import { useIdle } from './use-idle'
import { useHousehold } from './use-household'
import { useSleepMode } from './use-sleep-mode'
import { getScreensaverPhotos } from '@/app/(dashboard)/photos/actions'
import { getScreensaverSettings } from '@/app/(dashboard)/household/actions'
import {
  parseSettings,
  type ScreensaverSettings,
  type TransitionStyle,
  type PhotoOrder,
} from '@/lib/screensaver-settings'
import { resolveIdleTimeoutMs } from '@/lib/screensaver-idle'
import {
  mergeFreshPhotoUrls,
  shouldRefreshPhotoUrls,
} from '@/lib/screensaver-photos'
import type { Media } from '@/types/database'

export type { TransitionStyle, PhotoOrder, ScreensaverSettings }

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

export interface UseScreensaverReturn {
  isActive: boolean
  dismiss: () => void
  preview: () => void
  refreshPhotos: () => void
  photos: ScreensaverPhoto[]
  transition: TransitionStyle
  interval: number
  /**
   * Push settings the user just saved into the running provider. The layout
   * that supplies `household.settings` is not re-rendered on client navigation,
   * so without this the idle timer keeps using the value from page load.
   */
  applySettings: (partial: Partial<ScreensaverSettings>) => void
  /** Idle timer state for the development debug indicator. */
  idleTimeoutMs: number | null
  getSecondsUntilIdle: () => number | null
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
  applySettings: () => {},
  idleTimeoutMs: null,
  getSecondsUntilIdle: () => null,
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
const SETTINGS_REFRESH_MS = 5 * 60 * 1000
const PHOTO_CHECK_INTERVAL_MS = 5 * 60 * 1000

function useScreensaverInternal(): UseScreensaverReturn {
  const { household } = useHousehold()

  // Settings saved after page load, or read back from the database. Layered
  // over `household.settings`, which is frozen at whatever the layout rendered.
  const [settingsOverride, setSettingsOverride] = useState<Partial<ScreensaverSettings>>({})
  const baseSettings =
    household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings)
      ? (household.settings as Record<string, unknown>)
      : {}
  const config = parseSettings({ ...baseSettings, ...settingsOverride })

  // null = "Never" (0 or negative). Malformed values fall back to the default.
  const idleTimeoutMs = resolveIdleTimeoutMs(config.screensaver_idle_timeout)

  const { isIdle, reset: resetIdle, getSecondsUntilIdle } = useIdle(idleTimeoutMs)

  const { isSleepTime } = useSleepMode(
    household.sleep_start,
    household.sleep_end,
    household.timezone
  )

  const [photos, setPhotos] = useState<ScreensaverPhoto[]>([])
  const [dismissed, setDismissed] = useState(false)
  const [forceActive, setForceActive] = useState(false)
  const photosFetchedAtRef = useRef(0)
  const photoOrderRef = useRef(config.screensaver_photo_order)
  useEffect(() => {
    photoOrderRef.current = config.screensaver_photo_order
  }, [config.screensaver_photo_order])

  const applySettings = useCallback((partial: Partial<ScreensaverSettings>) => {
    setSettingsOverride((prev) => ({ ...prev, ...partial }))
  }, [])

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
        photosFetchedAtRef.current = Date.now()
        setPhotos(applyOrder(result.photos as ScreensaverPhoto[], config.screensaver_photo_order))
      }
    })
  }, [household.id, config.screensaver_photo_order])

  // Fetch on mount and when order setting changes
  useEffect(() => {
    fetchPhotos()
  }, [fetchPhotos])

  // Read the settings back from the database, so a timeout saved from another
  // device (or after this page loaded) reaches a display that is left open.
  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      getScreensaverSettings(household.id)
        .then((result) => {
          if (cancelled || !('settings' in result) || !result.settings) return
          const parsed = parseSettings(result.settings)
          setSettingsOverride(parsed)
        })
        .catch(() => {
          // Offline or transient: keep the settings we have.
        })
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const id = setInterval(refresh, SETTINGS_REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [household.id])

  // Keep signed photo URLs fresh. They expire after an hour, and a display
  // that loaded the page once would otherwise show a black screen the next
  // time the screensaver ran. Applies to every photo, not only Google Photos,
  // and runs whether or not the screensaver is up.
  useEffect(() => {
    const refreshIfStale = () => {
      if (!shouldRefreshPhotoUrls(photosFetchedAtRef.current, Date.now())) return
      getScreensaverPhotos(household.id)
        .then((result) => {
          if (!result.photos) return
          photosFetchedAtRef.current = Date.now()
          const fresh = result.photos as ScreensaverPhoto[]
          setPhotos((prev) =>
            prev.length === 0
              ? applyOrder(fresh, photoOrderRef.current)
              : mergeFreshPhotoUrls(prev, fresh)
          )
        })
        .catch(() => {
          // Keep what we have; the next tick retries.
        })
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshIfStale()
    }
    const id = setInterval(refreshIfStale, PHOTO_CHECK_INTERVAL_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [household.id])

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
    idleTimeoutMs !== null)

  return {
    isActive,
    dismiss,
    preview,
    refreshPhotos: fetchPhotos,
    photos,
    transition: config.screensaver_transition,
    interval: config.screensaver_cycle_interval,
    applySettings,
    idleTimeoutMs,
    getSecondsUntilIdle,
  }
}

/**
 * @deprecated Use useScreensaverContext() instead. This hook creates isolated state.
 */
export function useScreensaver(): UseScreensaverReturn {
  return useScreensaverInternal()
}
