/**
 * Persisting the chosen theme mode in kv (device-level, never synced; also not
 * part of backups, see BACKUP_KV_KEYS in lib/db/backup.ts).
 *
 * parse/serialize are pure. The stored string is the mode itself ('pastel',
 * 'dark', 'auto', ...), so it matches the web's `skylite-theme-mode` value.
 */
import type { Driver } from '../lib/db/driver'
import { KV_KEYS, kvGet, kvSet } from '../lib/db/kv'
import { DEFAULT_THEME_MODE, isThemeMode, type ThemeMode } from './themes'

/** A stored value to a mode; anything missing, unknown or corrupt falls back to the default. */
export function parseThemeMode(raw: string | null | undefined): ThemeMode {
  return isThemeMode(raw) ? raw : DEFAULT_THEME_MODE
}

export function serializeThemeMode(mode: ThemeMode): string {
  return mode
}

export async function loadThemeMode(d: Driver): Promise<ThemeMode> {
  return parseThemeMode(await kvGet(d, KV_KEYS.themeMode))
}

export async function saveThemeMode(d: Driver, mode: ThemeMode): Promise<void> {
  await kvSet(d, KV_KEYS.themeMode, serializeThemeMode(mode))
}
