/**
 * Dark and Auto are offered in Settings > Appearance. They were hidden while
 * most screens painted hard-coded light colors; every screen now reads its
 * colors from useAppTheme(), and theme/no-color-literals.test.ts keeps it that
 * way. The flag stays as a kill switch: setting it to false hides Dark and Auto
 * again and replaces a stored hidden mode with the default (effectiveMode).
 * The registry, parseThemeMode and kv storage accept every mode either way.
 */
import { DEFAULT_THEME_MODE, THEME_MODES, type ThemeMode } from '../theme/themes'

export const THEMES_BETA_ENABLED = true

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
