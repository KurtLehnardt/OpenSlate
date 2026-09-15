import { useMemo } from 'react'
import { useColorScheme } from 'react-native'
import { useTheme } from '../contexts/ThemeContext'
import { lightColors, darkColors, type Palette } from './colors'

/**
 * Dark mode is implemented in the token layer (`darkColors`) but is pinned OFF
 * until the whole surface area can be converted in one pass.
 *
 * Why pinned: every screen paints an opaque light background. Turning dark
 * tokens on for only *some* screens trades that bug for a worse one — a
 * half-dark app.
 *
 * Because the palette is pinned light, the OS-level knobs must be pinned to
 * match it. `style="auto"` and `userInterfaceStyle: 'automatic'` follow the
 * *device* color scheme, not this palette, so on a dark-mode device they paint
 * white status-bar glyphs over the light screens — the unreadable status bar
 * this flag exists to avoid. They are therefore pinned to light/dark-glyphs and
 * must be reverted to 'automatic'/"auto" in the same change that flips this flag.
 *
 * To finish the job (one-line flip here, plus the three items below):
 *   1. flip DARK_MODE_ENABLED to true
 *   2. revert app.config.ts to `userInterfaceStyle: 'automatic'` and
 *      app/_layout.tsx to `<StatusBar style="auto" />`
 *   3. convert the screens outside this module's ownership: app/event/[id].tsx,
 *      app/index.tsx, app/onboarding/**, components/ParentalLock.tsx
 */
const DARK_MODE_ENABLED = false

export interface AppTheme {
  /** User-selected accent color from ThemeContext (Appearance settings). */
  accent: string
  /** True when the dark palette is active. */
  isDark: boolean
  /** The active palette. Same keys in both modes. */
  colors: Palette
}

/**
 * The single hook components should use for color. Combines the user's accent
 * choice with the active light/dark palette.
 */
export function useAppTheme(): AppTheme {
  const scheme = useColorScheme()
  const { accent } = useTheme()

  return useMemo(() => {
    const isDark = DARK_MODE_ENABLED && scheme === 'dark'
    return { accent, isDark, colors: isDark ? darkColors : lightColors }
  }, [accent, scheme])
}
