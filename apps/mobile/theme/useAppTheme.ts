import { useMemo } from 'react'
import { useColorScheme } from 'react-native'
import { useTheme } from '../contexts/ThemeContext'
import type { Palette } from './colors'
import { THEMES, resolveThemeName, type ThemeName } from './themes'

export interface AppTheme {
  /** The accent for buttons, links and active states: the theme's `primary`. */
  accent: string
  /** True when the resolved theme is a dark one. */
  isDark: boolean
  /** The resolved theme ('auto' already turned into light or dark). */
  themeName: ThemeName
  /** The active palette. Same keys in every theme. */
  colors: Palette
}

/**
 * The single hook components should use for color. Resolves the user's theme
 * choice (Settings > Appearance) against the device appearance for 'auto'.
 */
export function useAppTheme(): AppTheme {
  const scheme = useColorScheme()
  const { mode } = useTheme()

  return useMemo(() => {
    const themeName = resolveThemeName(mode, scheme)
    const theme = THEMES[themeName]
    return { accent: theme.palette.primary, isDark: theme.isDark, themeName, colors: theme.palette }
  }, [mode, scheme])
}
