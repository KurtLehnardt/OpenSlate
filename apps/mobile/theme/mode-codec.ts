/**
 * Pure parts of theme persistence (no kv, no native modules, so they test and
 * import anywhere). The stored string is the mode itself ('pastel', 'dark',
 * 'auto', ...), matching the web's `skylite-theme-mode` value.
 */
import { DEFAULT_THEME_MODE, isThemeMode, type ThemeMode } from './themes'

/** A stored value to a mode; anything missing, unknown or corrupt falls back to the default. */
export function parseThemeMode(raw: string | null | undefined): ThemeMode {
  return isThemeMode(raw) ? raw : DEFAULT_THEME_MODE
}

export function serializeThemeMode(mode: ThemeMode): string {
  return mode
}

/**
 * The accent color picker this replaced stored its hex in SecureStore under
 * this key. It is ignored now; remove it so the Keychain does not keep an
 * orphan (the Keychain survives reinstalls). Deleting a missing key is a no-op.
 */
export const LEGACY_ACCENT_KEY = 'skylite_accent_color'

export async function clearLegacyAccent(deleteItem: (key: string) => Promise<void>): Promise<void> {
  await deleteItem(LEGACY_ACCENT_KEY)
}
