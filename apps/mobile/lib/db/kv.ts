/**
 * Typed access to the `kv` table: small device-level string settings that are
 * not synced (kv is never written to change_log).
 *
 * Secrets never go here. The parental PIN hash/salt and its lockout state
 * live in SecureStore under SECURE_KEYS (lib/pin.ts, a later task).
 *
 * Pass the driver you are on: inside `tx(fn)` that is the transaction's.
 */
import * as SecureStore from 'expo-secure-store'
import { emit } from './bus'
import type { Driver } from './driver'

export const KV_KEYS = {
  /** The member using this device (the "who am I" picker). */
  currentMemberId: 'current_member_id',
  /** '1' once onboarding has finished. */
  onboardingComplete: 'onboarding_complete',
  /** UTC ISO-8601 time of the last successful backup. */
  lastBackupAt: 'last_backup_at',
  /** Seeded by migration v1; identifies this device to a future sync engine. Do not remove. */
  deviceId: 'device_id',
  /**
   * '1' once ensureFreshInstallSecureReset() has cleared SECURE_KEYS for this
   * database. Absent means the database is new (first run, reinstall).
   */
  secureResetDone: 'secure_reset_done',
} as const

export type KvKey = (typeof KV_KEYS)[keyof typeof KV_KEYS]

/**
 * expo-secure-store key names (allowed characters: letters, digits, '.', '-',
 * '_'). Values are strings; numbers are stored as decimal text.
 *
 * The iOS Keychain survives app uninstall, while openslate.db does not. So a
 * reinstall (or a household wipe) would otherwise inherit the old PIN hash
 * and lockout state. Every flow that starts the local data over MUST call
 * clearSecureKeys():
 *   - first run / reinstall: covered by ensureFreshInstallSecureReset(),
 *     which lib/db/client.ts calls right after migrations;
 *   - erase-all (households.remove + kv reset): call clearSecureKeys() itself;
 *   - restore from backup: call clearSecureKeys() after the restore (the
 *     backup may carry secure_reset_done, so the first-run check alone will
 *     not fire; the restored household's PIN must be set again).
 */
export const SECURE_KEYS = {
  /** Hex-encoded hash of the parental PIN. */
  pinHash: 'openslate.parental_pin_hash',
  /** Hex-encoded random salt for pinHash. */
  pinSalt: 'openslate.parental_pin_salt',
  /** Consecutive failed PIN attempts since the last success. */
  pinFailedAttempts: 'openslate.parental_pin_failed_attempts',
  /** UTC ISO-8601 time until which PIN entry is locked out; absent when not locked. */
  pinLockedUntil: 'openslate.parental_pin_locked_until',
} as const

export type SecureKey = (typeof SECURE_KEYS)[keyof typeof SECURE_KEYS]

/** Delete every SECURE_KEYS entry from SecureStore. Deleting a missing key is a no-op. */
export async function clearSecureKeys(): Promise<void> {
  for (const key of Object.values(SECURE_KEYS)) await SecureStore.deleteItemAsync(key)
}

/**
 * Once per database: when kv has no secure_reset_done flag (a database just
 * created by migration v1 -- first run or reinstall), clear SECURE_KEYS left
 * behind in the Keychain by an earlier install, then set the flag. Resolves
 * true when it cleared. Clears before setting the flag, so a crash in between
 * just clears again next launch. A SecureStore failure rejects (and the flag
 * stays unset), so a stale PIN is never silently kept.
 */
export async function ensureFreshInstallSecureReset(d: Driver): Promise<boolean> {
  if ((await kvGet(d, KV_KEYS.secureResetDone)) === '1') return false
  await clearSecureKeys()
  await kvSet(d, KV_KEYS.secureResetDone, '1')
  return true
}

/** The table name emitted on the db bus when kv changes. */
export const KV_TABLE = 'kv'

export async function kvGet(d: Driver, key: KvKey): Promise<string | null> {
  const row = await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

/** Insert or overwrite. Upsert via ON CONFLICT (never the OR-REPLACE form). */
export async function kvSet(d: Driver, key: KvKey, value: string): Promise<void> {
  await d.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    key,
    value,
  ])
  emit(KV_TABLE)
}

/** Resolves true when a value was removed. */
export async function kvRemove(d: Driver, key: KvKey): Promise<boolean> {
  const { changes } = await d.run('DELETE FROM kv WHERE key = ?', [key])
  if (changes > 0) emit(KV_TABLE)
  return changes > 0
}
