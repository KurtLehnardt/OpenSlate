'use client'

import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react'
import { useIdle } from './use-idle'
import { useHousehold } from './use-household'
import { useSleepMode } from './use-sleep-mode'
import {
  parseSettings,
  SCREENSAVER_DEFAULTS,
  type ScreensaverSettings,
  type TransitionStyle,
  type PhotoOrder,
} from '@/lib/screensaver-settings'
import { resolveIdleTimeoutMs, TAP_SHIELD_MS } from '@/lib/screensaver-idle'
import { reconcilePhotos, shouldRefreshPhotoUrls } from '@/lib/screensaver-photos'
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
  /** Effective settings (page-load values with saved and polled changes applied). */
  settings: ScreensaverSettings
  /** Idle timer state for the development debug indicator. */
  idleTimeoutMs: number | null
  getSecondsUntilIdle: () => number | null
  /** Epoch ms until which a transparent shield should cover the page after dismissal. */
  tapShieldUntil: number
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
  settings: SCREENSAVER_DEFAULTS,
  idleTimeoutMs: null,
  getSecondsUntilIdle: () => null,
  tapShieldUntil: 0,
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

/** Apply ordering to photos */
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

interface ScreensaverPoll {
  settings?: Record<string, unknown>
  photos?: ScreensaverPhoto[]
  photosError?: string
}

/**
 * Plain GET, not a server action: after a redeploy a long-open page can no
 * longer call its server actions (UnrecognizedActionError) but can still fetch
 * a stable route path.
 */
async function pollScreensaver(householdId: string, withPhotos: boolean): Promise<ScreensaverPoll> {
  const qs = new URLSearchParams({ householdId })
  if (withPhotos) qs.set('photos', '1')
  const res = await fetch(`/api/screensaver?${qs}`, { cache: 'no-store', credentials: 'same-origin' })
  if (!res.ok) throw new Error(`screensaver poll failed: ${res.status}`)
  return (await res.json()) as ScreensaverPoll
}

function useScreensaverInternal(): UseScreensaverReturn {
  const { household } = useHousehold()

  // Settings saved after page load, or read back from the database. Layered
  // over `household.settings`, which is frozen at whatever the layout rendered.
  const [settingsOverride, setSettingsOverride] = useState<Partial<ScreensaverSettings>>({})
  const settingsVersionRef = useRef(0)
  const baseSettings =
    household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings)
      ? (household.settings as Record<string, unknown>)
      : {}
  const config = parseSettings({ ...baseSettings, ...settingsOverride })

  // null = "Never" (0 or negative). Malformed values fall back to the default.
  const idleTimeoutMs = resolveIdleTimeoutMs(config.screensaver_idle_timeout)

  const [tapShieldUntil, setTapShieldUntil] = useState(0)
  const armTapShield = useCallback(() => setTapShieldUntil(Date.now() + TAP_SHIELD_MS), [])

  // The idle timer's own onActive (activity ended an idle period) arms the
  // shield: the overlay is about to disappear under the user's finger.
  const { isIdle, reset: resetIdle, getSecondsUntilIdle } = useIdle(idleTimeoutMs, armTapShield)

  const { isSleepTime } = useSleepMode(
    household.sleep_start,
    household.sleep_end,
    household.timezone
  )

  const [photos, setPhotos] = useState<ScreensaverPhoto[]>([])
  const [forceActive, setForceActive] = useState(false)

  // No separate "dismissed" flag: dismissing resets the idle timer, and the
  // timer's own idle flag is the single source of truth for "idle". A second
  // flag that only cleared on an idle->active transition swallowed the next
  // idle period after a Preview (which is never idle).
  const isActive = forceActive || (isIdle && !isSleepTime && idleTimeoutMs !== null)

  const photosRef = useRef(photos)
  const isActiveRef = useRef(isActive)
  const photoOrderRef = useRef(config.screensaver_photo_order)
  const photosFetchedAtRef = useRef(0)
  const needsReplaceRef = useRef(false)
  useEffect(() => {
    photosRef.current = photos
    isActiveRef.current = isActive
    photoOrderRef.current = config.screensaver_photo_order
  }, [photos, isActive, config.screensaver_photo_order])

  const applySettings = useCallback((partial: Partial<ScreensaverSettings>) => {
    settingsVersionRef.current += 1
    setSettingsOverride((prev) => ({ ...prev, ...partial }))
  }, [])

  /**
   * Fetch photos (and settings) and fold them into state. `forceReplace`
   * re-orders and replaces the list (mount, order change, upload); otherwise
   * the result is merged or replaced according to reconcilePhotos.
   */
  const loadPhotos = useCallback(
    (forceReplace: boolean) => {
      const version = settingsVersionRef.current
      pollScreensaver(household.id, true)
        .then((result) => {
          if (result.settings && version === settingsVersionRef.current) {
            setSettingsOverride(parseSettings(result.settings))
          }
          if (!result.photos) return
          photosFetchedAtRef.current = Date.now()
          const next = reconcilePhotos(photosRef.current, result.photos, {
            screensaverActive: isActiveRef.current,
            forceReplace,
            order: (items) => applyOrder(items, photoOrderRef.current),
          })
          needsReplaceRef.current = next.needsReplace
          photosRef.current = next.photos
          setPhotos(next.photos)
        })
        .catch(() => {
          // Offline or transient: keep what we have; the next tick retries.
        })
    },
    [household.id]
  )

  // Fetch on mount and when the household or order setting changes.
  useEffect(() => {
    loadPhotos(true)
  }, [loadPhotos, config.screensaver_photo_order])

  // Settings poll: a timeout saved from another device (or after this page
  // loaded) reaches a display that is left open. A poll that STARTED before the
  // latest local save is discarded so it cannot overwrite a fresh timeout.
  useEffect(() => {
    const refresh = () => {
      const version = settingsVersionRef.current
      pollScreensaver(household.id, false)
        .then((result) => {
          if (!result.settings || version !== settingsVersionRef.current) return
          setSettingsOverride(parseSettings(result.settings))
        })
        .catch(() => {})
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const id = setInterval(refresh, SETTINGS_REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [household.id])

  // Keep signed photo URLs fresh (they expire after an hour) and pick up added
  // or deleted photos. Runs whether or not the screensaver is up, but while it
  // is up only when the URLs are near expiry (see shouldRefreshPhotoUrls).
  useEffect(() => {
    const refreshIfStale = () => {
      if (!shouldRefreshPhotoUrls(photosFetchedAtRef.current, Date.now(), isActiveRef.current)) return
      loadPhotos(false)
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
  }, [loadPhotos])

  // A photo was added or deleted while the screensaver was showing: apply the
  // new list as soon as it goes away.
  useEffect(() => {
    if (!isActive && needsReplaceRef.current) loadPhotos(false)
  }, [isActive, loadPhotos])

  const dismiss = useCallback(() => {
    setForceActive(false)
    armTapShield()
    resetIdle()
  }, [resetIdle, armTapShield])

  const preview = useCallback(() => {
    setForceActive(true)
  }, [])

  const refreshPhotos = useCallback(() => loadPhotos(true), [loadPhotos])

  return {
    isActive,
    dismiss,
    preview,
    refreshPhotos,
    photos,
    transition: config.screensaver_transition,
    interval: config.screensaver_cycle_interval,
    applySettings,
    settings: config,
    idleTimeoutMs,
    getSecondsUntilIdle,
    tapShieldUntil,
  }
}

/**
 * @deprecated Use useScreensaverContext() instead. This hook creates isolated state.
 */
export function useScreensaver(): UseScreensaverReturn {
  return useScreensaverInternal()
}
