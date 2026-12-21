import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer } from 'react'
import { Appearance } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import * as SplashScreen from 'expo-splash-screen'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { mark, markError } from '../lib/startup/trace'
import { effectiveMode } from '../lib/theme-flags'
import { clearLegacyAccent } from '../theme/mode-codec'
import { loadThemeMode, saveThemeMode } from '../theme/persistence'
import { INITIAL_THEME_STATE, themeReducer } from '../theme/provider-state'
import { DEFAULT_THEME_MODE, nativeSchemeFor, type ThemeMode } from '../theme/themes'

// Keep the native splash up until the stored mode is read, so a stored theme
// never flashes Pastel. Called at import time, before the first render.
SplashScreen.preventAutoHideAsync().catch(() => {})

interface ThemeContextType {
  /** The mode in effect: a web theme name or 'auto' (hidden modes already replaced). Resolve it with useAppTheme(). */
  mode: ThemeMode
  /** Applies at once and persists to kv (theme_mode). */
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextType>({
  mode: DEFAULT_THEME_MODE,
  setMode: () => {},
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(themeReducer, INITIAL_THEME_STATE)

  useEffect(() => {
    let cancelled = false
    mark('theme:load')
    getDb()
      .then(async (d) => {
        const stored = await loadThemeMode(d)
        mark('theme:loaded')
        if (!cancelled) dispatch({ type: 'loaded', stored })
      })
      .catch((err) => {
        markError('theme:load', err)
        logError('theme', err, { op: 'load' })
        if (!cancelled) dispatch({ type: 'load-failed' })
      })
    // The old accent picker's value is ignored now: drop it.
    clearLegacyAccent(SecureStore.deleteItemAsync).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const mode = effectiveMode(state.mode)

  // Native chrome (keyboard, alerts, pickers) follows the theme, not the device,
  // except in 'auto' where null hands control back to the device.
  useEffect(() => {
    if (state.loaded) Appearance.setColorScheme(nativeSchemeFor(mode))
  }, [mode, state.loaded])

  useEffect(() => {
    if (!state.loaded) return
    mark('splash:hide')
    SplashScreen.hideAsync().catch((err) => markError('splash:hide', err))
  }, [state.loaded])

  const setMode = useCallback((next: ThemeMode) => {
    dispatch({ type: 'choose', mode: next })
    getDb()
      .then((d) => saveThemeMode(d, next))
      .catch((err) => logError('theme', err, { op: 'save' }))
  }, [])

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode])
  // Nothing renders until the mode is known (the splash covers this).
  if (!state.loaded) return null
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
