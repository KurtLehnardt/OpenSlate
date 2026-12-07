/**
 * Persisting the chosen theme mode in kv (device-level, never synced; also not
 * part of backups, see BACKUP_KV_KEYS in lib/db/backup.ts). Parsing and the
 * legacy-accent cleanup live in ./mode-codec.
 */
import type { Driver } from '../lib/db/driver'
import { KV_KEYS, kvGet, kvSet } from '../lib/db/kv'
import { parseThemeMode, serializeThemeMode } from './mode-codec'
import type { ThemeMode } from './themes'

export { parseThemeMode, serializeThemeMode, clearLegacyAccent, LEGACY_ACCENT_KEY } from './mode-codec'

export async function loadThemeMode(d: Driver): Promise<ThemeMode> {
  return parseThemeMode(await kvGet(d, KV_KEYS.themeMode))
}

export async function saveThemeMode(d: Driver, mode: ThemeMode): Promise<void> {
  await kvSet(d, KV_KEYS.themeMode, serializeThemeMode(mode))
}
