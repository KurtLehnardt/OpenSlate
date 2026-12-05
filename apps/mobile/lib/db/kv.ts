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
import { logError, logWarn } from '../logger'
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

/** The SECURE_KEYS entries still present in SecureStore (empty when all are gone). */
async function remainingSecureKeys(): Promise<string[]> {
  const left: string[] = []
  for (const key of Object.values(SECURE_KEYS)) {
    if ((await SecureStore.getItemAsync(key)) !== null) left.push(key)
  }
  return left
}

/**
 * Once per database: when kv has no secure_reset_done flag (a database just
 * created by migration v1 -- first run or reinstall), clear SECURE_KEYS left
 * behind in the Keychain by an earlier install, verify they are gone, then
 * set the flag. Resolves true when it cleared and verified, false when there
 * was nothing to do (flag already set) or the reset did not complete.
 *
 * Why verify: expo-secure-store's iOS deleteItemAsync ignores the result of
 * SecItemDelete, so a failed delete (for example a locked device or a
 * Keychain access error) resolves as if it had worked. After deleting, every
 * SECURE_KEYS entry is read back with getItemAsync; the flag is set only if
 * all are gone.
 *
 * Never throws for a Keychain problem: getDb() awaits this on every launch,
 * and a locked device must not brick startup. A SecureStore rejection or a
 * key that survives the delete is logged, the flag stays unset, and the reset
 * runs again on the next launch (clearing before the flag also covers a crash
 * in between). A database failure (reading or writing the flag) still rejects.
 *
 * Consequence for lib/pin.ts: until this reset has succeeded, the Keychain
 * may still hold a PIN hash, salt and lockout state from an earlier install.
 * pin.ts must tolerate that stale state (for example by treating a PIN
 * verification against it as unreliable, and by never treating "a hash
 * exists" as proof the current household set a PIN) rather than assume the
 * Keychain is clean once getDb() has resolved.
 */
export async function ensureFreshInstallSecureReset(d: Driver): Promise<boolean> {
  if ((await kvGet(d, KV_KEYS.secureResetDone)) === '1') return false
  try {
    await clearSecureKeys()
    const left = await remainingSecureKeys()
    if (left.length > 0) {
      logWarn('kv', 'secure reset incomplete: SecureStore kept keys after delete; will retry next launch', { keys: left })
      return false
    }
  } catch (err) {
    logError('kv', err, { op: 'ensureFreshInstallSecureReset' })
    return false
  }
  await kvSet(d, KV_KEYS.secureResetDone, '1')
  return true
}

/** The table name emitted on the db bus when kv changes. */
export const KV_TABLE = 'kv'

export async function kvGet(d: Driver, key: KvKey): Promise<string | null> {
  const row = await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

/**
 * Insert or overwrite. Upsert via ON CONFLICT (never the OR-REPLACE form).
 * Emits on the bus only when the row changed: the DO UPDATE is skipped when
 * the stored value already equals the new one (IS NOT, so NULL-safe), which
 * reports 0 changes. 'kv' makes HouseholdContext refetch, and that refetch
 * may itself write kv, so an unconditional emit could loop.
 */
export async function kvSet(d: Driver, key: KvKey, value: string): Promise<void> {
  const { changes } = await d.run(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE kv.value IS NOT excluded.value',
    [key, value]
  )
  if (changes > 0) emit(KV_TABLE)
}

/** Resolves true when a value was removed. */
export async function kvRemove(d: Driver, key: KvKey): Promise<boolean> {
  const { changes } = await d.run('DELETE FROM kv WHERE key = ?', [key])
  if (changes > 0) emit(KV_TABLE)
  return changes > 0
}
