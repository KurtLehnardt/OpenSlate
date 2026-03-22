'use client'

import { createContext, useState, useEffect, useCallback, useRef } from 'react'
import { useContext as useReactContext } from 'react'

export type Theme = 'light' | 'dark' | 'high-contrast' | 'sepia' | 'pastel'
export type ThemeMode = Theme | 'auto'

export interface ThemeContextType {
  theme: Theme
  mode: ThemeMode
  setMode: (m: ThemeMode) => void
}

export const ThemeContext = createContext<ThemeContextType | null>(null)

const THEME_CLASSES: Theme[] = ['light', 'dark', 'high-contrast', 'sepia', 'pastel']

const THEME_COLORS: Record<Theme, string> = {
  light: '#3B82F6',
  dark: '#1a1a1a',
  sepia: '#d4a574',
  'high-contrast': '#000000',
  pastel: '#2d8086',
}

const STORAGE_KEY = 'skylite-theme-mode'

function applyThemeToDOM(theme: Theme) {
  const el = document.documentElement
  THEME_CLASSES.forEach((cls) => el.classList.remove(cls))
  if (theme !== 'light') {
    el.classList.add(theme)
  }
  // Also set data-theme attribute as a fallback selector
  el.setAttribute('data-theme', theme)

  // Update meta theme-color
  let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = THEME_COLORS[theme]
}

interface HouseholdSleepInfo {
  sleep_start: string | null
  sleep_end: string | null
  timezone: string
}

function isInSleepWindow(sleepStart: string, sleepEnd: string, timezone: string): boolean {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now)

  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10)
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10)
  const nowMin = hour * 60 + minute

  const [sh, sm] = sleepStart.split(':').map(Number)
  const [eh, em] = sleepEnd.split(':').map(Number)
  const startMin = sh * 60 + sm
  const endMin = eh * 60 + em

  if (startMin === endMin) return false
  if (startMin > endMin) {
    return nowMin >= startMin || nowMin < endMin
  }
  return nowMin >= startMin && nowMin < endMin
}

function resolveAutoTheme(household?: HouseholdSleepInfo | null): Theme {
  // If household sleep settings are available, use time-based switching
  if (household?.sleep_start && household?.sleep_end) {
    return isInSleepWindow(household.sleep_start, household.sleep_end, household.timezone)
      ? 'dark'
      : 'light'
  }

  // Fall back to prefers-color-scheme
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

export function ThemeProvider({
  children,
  initialMode,
  household,
}: {
  children: React.ReactNode
  initialMode?: ThemeMode
  household?: HouseholdSleepInfo | null
}) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return initialMode ?? 'pastel'
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as ThemeMode | null
      if (stored && ['light', 'dark', 'high-contrast', 'sepia', 'pastel', 'auto'].includes(stored)) {
        return stored
      }
    } catch {}
    return initialMode ?? 'pastel'
  })

  const [theme, setTheme] = useState<Theme>(() => {
    if (mode === 'auto') {
      // Can't resolve on server
      if (typeof window === 'undefined') return 'light'
      return resolveAutoTheme(household)
    }
    return mode
  })

  const householdRef = useRef(household)
  householdRef.current = household

  // Apply theme to DOM whenever it changes
  useEffect(() => {
    applyThemeToDOM(theme)
  }, [theme])

  // Handle auto mode: set up interval to re-check every 60s
  useEffect(() => {
    if (mode !== 'auto') return

    const check = () => {
      const resolved = resolveAutoTheme(householdRef.current)
      setTheme(resolved)
    }

    check()
    const interval = setInterval(check, 60_000)
    return () => clearInterval(interval)
  }, [mode])

  // Listen to prefers-color-scheme changes when in auto mode without household
  useEffect(() => {
    if (mode !== 'auto') return
    if (householdRef.current?.sleep_start && householdRef.current?.sleep_end) return

    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = () => {
      setTheme(resolveAutoTheme(householdRef.current))
    }
    mql.addEventListener('change', handler)
    return () => mql.removeEventListener('change', handler)
  }, [mode])

  const setMode = useCallback(
    (m: ThemeMode) => {
      setModeState(m)
      try {
        localStorage.setItem(STORAGE_KEY, m)
      } catch {}

      if (m === 'auto') {
        setTheme(resolveAutoTheme(householdRef.current))
      } else {
        setTheme(m)
      }
    },
    []
  )

  return (
    <ThemeContext.Provider value={{ theme, mode, setMode }}>
      {children}
    </ThemeContext.Provider>
  )
}
