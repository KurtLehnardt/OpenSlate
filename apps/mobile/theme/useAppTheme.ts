import { useMemo } from 'react'
import { useColorScheme } from 'react-native'
import { useTheme } from '../contexts/ThemeContext'
import { lightColors, darkColors, type Palette } from './colors'

/**
 * Dark mode is implemented in the token layer (`darkColors`) but is pinned OFF
 * until the whole surface area can be converted in one pass.
 *
 * Why pinned: `app.config.ts` declares `userInterfaceStyle: 'automatic'` and
 * `app/_layout.tsx` renders `<StatusBar style="auto" />`, but every screen paints
 * an opaque `#fff` background. On a dark-mode device that yields white status-bar
 * glyphs on a white page. Turning dark tokens on for only *some* screens trades
 * that bug for a worse one — a half-dark app.
 *
 * To finish the job (one-line flip here, plus the three items below):
 *   1. flip DARK_MODE_ENABLED to true
 *   2. app.config.ts / app/_layout.tsx keep `automatic` + `style="auto"` (already correct)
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
