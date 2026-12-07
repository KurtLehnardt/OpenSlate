/**
 * Dark and Auto are built (theme/themes.ts) but hidden from Settings >
 * Appearance while most screens still paint hard-coded light colors: on Dark
 * they give unreadable controls (white label on the light-gray primary, dark
 * text on the dark page). The registry, parseThemeMode and kv storage keep
 * accepting every mode so unhiding is one flag.
 *
 * To unhide (tracked in the follow-up issue "Convert hard-coded hex colors to
 * theme tokens"): convert the hard-coded colors, set this to true, and flip
 * `userInterfaceStyle` in app.config.ts to 'automatic'.
 */
import { DEFAULT_THEME_MODE, THEME_MODES, type ThemeMode } from '../theme/themes'

export const THEMES_BETA_ENABLED = false

/** Modes that stay hidden until THEMES_BETA_ENABLED. */
export const BETA_THEME_MODES: readonly ThemeMode[] = ['dark', 'auto']

/** Modes the Appearance picker offers, in order. */
export function selectableModes(betaEnabled: boolean = THEMES_BETA_ENABLED): readonly ThemeMode[] {
  return betaEnabled ? THEME_MODES : THEME_MODES.filter((m) => !BETA_THEME_MODES.includes(m))
}

/**
 * The mode to actually apply. A hidden mode that is somehow stored (a build
 * that had the flag on, or a restored value) falls back to the default
 * rather than rendering a half-converted theme the user cannot leave by choice.
 */
export function effectiveMode(mode: ThemeMode, betaEnabled: boolean = THEMES_BETA_ENABLED): ThemeMode {
  return selectableModes(betaEnabled).includes(mode) ? mode : DEFAULT_THEME_MODE
}
