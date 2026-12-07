import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Appearance } from 'react-native'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { loadThemeMode, saveThemeMode } from '../theme/persistence'
import { DEFAULT_THEME_MODE, nativeSchemeFor, type ThemeMode } from '../theme/themes'

interface ThemeContextType {
  /** The stored choice: a web theme name or 'auto'. Resolve it with useAppTheme(). */
  mode: ThemeMode
  /** Applies at once and persists to kv (theme_mode). */
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextType>({
  mode: DEFAULT_THEME_MODE,
  setMode: () => {},
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE)
  // A choice made before the stored value finished loading must win over it.
  const touched = useRef(false)

  useEffect(() => {
    let cancelled = false
    getDb()
      .then(loadThemeMode)
      .then((stored) => {
        if (!cancelled && !touched.current) setModeState(stored)
      })
      .catch((err) => logError('theme', err, { op: 'load' }))
    return () => {
      cancelled = true
    }
  }, [])

  // Native chrome (keyboard, alerts, pickers) follows the theme, not the device,
  // except in 'auto' where null hands control back to the device.
  useEffect(() => {
    Appearance.setColorScheme(nativeSchemeFor(mode))
  }, [mode])

  const setMode = useCallback((next: ThemeMode) => {
    touched.current = true
    setModeState(next)
    getDb()
      .then((d) => saveThemeMode(d, next))
      .catch((err) => logError('theme', err, { op: 'save' }))
  }, [])

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
