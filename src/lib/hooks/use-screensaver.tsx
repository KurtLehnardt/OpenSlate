'use client'

import { useState, useEffect, useCallback, createContext, useContext } from 'react'
import { useIdle } from './use-idle'
import { useHousehold } from './use-household'
import { useSleepMode } from './use-sleep-mode'
import { getScreensaverPhotos } from '@/app/(dashboard)/photos/actions'
import type { Media } from '@/types/database'

export type TransitionStyle = 'fade' | 'slide' | 'ken-burns'

export interface ScreensaverPhoto extends Media {
  url: string
  thumbnail_url: string | null
}

export interface ScreensaverSettings {
  screensaver_idle_timeout: number
  screensaver_cycle_interval: number
  screensaver_transition: TransitionStyle
}

const DEFAULTS: ScreensaverSettings = {
  screensaver_idle_timeout: 300000, // 5 min
  screensaver_cycle_interval: 10000, // 10 sec
  screensaver_transition: 'fade',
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
  }
}

export interface UseScreensaverReturn {
  isActive: boolean
  dismiss: () => void
  preview: () => void
  photos: ScreensaverPhoto[]
  transition: TransitionStyle
  interval: number
}

// ---------------------------------------------------------------------------
// Context — shared between Screensaver component and any preview buttons
// ---------------------------------------------------------------------------
const ScreensaverContext = createContext<UseScreensaverReturn | null>(null)

export function useScreensaverContext(): UseScreensaverReturn {
  const ctx = useContext(ScreensaverContext)
  if (!ctx) throw new Error('useScreensaverContext must be used within ScreensaverProvider')
  return ctx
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

  // Fetch screensaver photos on mount
  useEffect(() => {
    let cancelled = false
    getScreensaverPhotos(household.id).then((result) => {
      if (!cancelled && result.photos) {
        setPhotos(result.photos as ScreensaverPhoto[])
      }
    })
    return () => {
      cancelled = true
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
    timeoutMs !== Infinity)

  return {
    isActive,
    dismiss,
    preview,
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
