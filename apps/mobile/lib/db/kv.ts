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
import { KV_KEYS, type KvKey } from './kv-keys'
import type { Driver } from './driver'

export { KV_KEYS }

export type { KvKey }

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
 *   - erase-all and restore from backup (lib/db/backup.ts): set kv
 *     secure_reset_pending inside the data transaction, then call
 *     ensureFreshInstallSecureReset(), which honours the pending flag; a
 *     failed clear is retried on the next launch and before any PIN write.
 */
export const SECURE_KEYS = {
  /**
   * The parental PIN record, "pbkdf2-sha256$<iterations>$<salt hex>$<key hex>"
   * (format and parsing in lib/pin.ts). The salt lives inside this record.
   */
  pinHash: 'openslate.parental_pin_hash',
  /**
   * UNUSED: the salt is stored inside pinHash so a PIN change is one write.
   * Kept so clearSecureKeys() and removePin() delete any value left by an
   * earlier build.
   */
  pinSalt: 'openslate.parental_pin_salt',
  /** Consecutive failed PIN attempts since the last success (decimal). */
  pinFailedAttempts: 'openslate.parental_pin_failed_attempts',
  /**
   * The lockout for a failure count: "<failure count>:<remaining ms>". The
   * remaining time counts down on the monotonic clock while the app runs
   * (the key name predates this format; see lib/pin.ts).
   */
  pinLockedUntil: 'openslate.parental_pin_locked_until',
  /**
   * The last "Forgot PIN" (device-auth) reset: "<UTC ISO-8601>", plus
   * ";acknowledged" once an admin has acknowledged the banner.
   */
  pinResetAt: 'openslate.parental_pin_reset_at',
  /**
   * The Kroger grocery cart (Labs, lib/grocery/kroger). The client id and secret of the user's own
   * Kroger developer app are pasted by the user, and the tokens come from the sign-in (with those
   * credentials, or with Sign in with Kroger). All six, with the token issuer below, are
   * Keychain-only, this device only, so they are in no backup file and are wiped by erase and restore.
   */
  krogerClientId: 'openslate.kroger_client_id',
  krogerClientSecret: 'openslate.kroger_client_secret',
  krogerAccessToken: 'openslate.kroger_access_token',
  krogerRefreshToken: 'openslate.kroger_refresh_token',
  /** When the access token expires: epoch milliseconds, decimal. */
  krogerExpiresAt: 'openslate.kroger_expires_at',
  /**
   * Which Kroger app issued the tokens: JSON {"mode":"byo"|"project","clientId":"..."}
   * (lib/grocery/kroger/storage.ts). Decides which way the tokens are refreshed.
   */
  krogerTokenIssuer: 'openslate.kroger_token_issuer',
  /**
   * The family's own Anthropic API key (Labs, lib/ai/keys.ts). Keychain-only, this device only, so it is
   * in no backup file and no sync, and is wiped by erase and restore.
   */
  aiKeyAnthropic: 'openslate.ai_key_anthropic',
  /** The same for OpenAI. */
  aiKeyOpenai: 'openslate.ai_key_openai',
  /** The same for an AI service at an address of the family's own: JSON { origin, key }. It is used for that origin only. */
  aiKeyCompatible: 'openslate.ai_key_compatible',
  /**
   * The connection to the family's own server for Alexa: JSON { token, household } (lib/alexa/token.ts). Keychain-only, this
   * device only, so it is in no backup file and no sync, and is wiped by erase and restore.
   */
  alexaConnection: 'openslate.alexa_connection',
} as const

/**
 * The Kroger Labs entries of SECURE_KEYS. In an install that is already in use they are the user's own
 * sign-in, not a previous install's leftovers, so they must not stop the reset from finishing (which
 * would block every PIN and Kroger write for good).
 */
export const KROGER_SECURE_KEYS = [
  SECURE_KEYS.krogerClientId,
  SECURE_KEYS.krogerClientSecret,
  SECURE_KEYS.krogerAccessToken,
  SECURE_KEYS.krogerRefreshToken,
  SECURE_KEYS.krogerExpiresAt,
  SECURE_KEYS.krogerTokenIssuer,
] as const

/** The AI provider keys in SECURE_KEYS. Like the Kroger entries, they are no sign of an earlier install. */
export const AI_SECURE_KEYS = [SECURE_KEYS.aiKeyAnthropic, SECURE_KEYS.aiKeyOpenai, SECURE_KEYS.aiKeyCompatible] as const

/** The notes in kv that one of these keys may be there (lib/ai/keys.ts). */
export const AI_KEY_MARKS = [KV_KEYS.aiKeySavedAnthropic, KV_KEYS.aiKeySavedOpenai, KV_KEYS.aiKeySavedCompatible] as const

/** The entries that say nothing about an earlier install when the household is already in use. */
const USER_SECURE_KEYS: readonly string[] = [...KROGER_SECURE_KEYS, ...AI_SECURE_KEYS, SECURE_KEYS.alexaConnection]

export type SecureKey = (typeof SECURE_KEYS)[keyof typeof SECURE_KEYS]

/** Delete every SECURE_KEYS entry from SecureStore. Deleting a missing key is a no-op. */
export async function clearSecureKeys(): Promise<void> {
  for (const key of Object.values(SECURE_KEYS)) await SecureStore.deleteItemAsync(key)
}

/** The SECURE_KEYS entries still present in SecureStore (empty when all are gone). */
async function remainingSecureKeys(ignoreUserKeys = false): Promise<string[]> {
  const left: string[] = []
  for (const key of Object.values(SECURE_KEYS)) {
    if (ignoreUserKeys && USER_SECURE_KEYS.includes(key)) continue
    if ((await SecureStore.getItemAsync(key)) !== null) left.push(key)
  }
  return left
}

/**
 * Once per database: when kv has no secure_reset_done flag (a database just
 * created by migration v1 -- first run or reinstall), clear SECURE_KEYS left
 * behind in the Keychain by an earlier install, verify they are gone, then
 * set the flag. Resolves true when the reset completed and the flag was set
 * by this call, false when there was nothing to do (flag already set) or the
 * reset did not complete.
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
 * EXPLICIT WIPE: when kv secure_reset_pending is '1' (set by restore and
 * erase-all inside their transactions) the reset runs regardless of
 * secure_reset_done and onboarding_complete, and on a verified clear sets
 * secure_reset_done and removes the pending flag. No PIN can have been set
 * since the flag was written: every PIN write goes through
 * assertSecureReady, which finishes this reset first.
 *
 * Otherwise NEVER DESTRUCTIVE AFTER ONBOARDING: once kv onboarding_complete is '1' the
 * household has been using this install, so a key in the Keychain may be a
 * PIN the user set after an earlier launch whose reset failed. Deleting it
 * would silently remove the user's PIN. In that state this function only
 * reads: it sets the flag when no key exists, and otherwise leaves the keys
 * alone, logs, and returns false (the user can reset the PIN through the
 * explicit clearSecureKeys() flow).
 *
 * Because getDb() resolves even when the reset failed, the PIN code MUST NOT
 * assume a clean Keychain. lib/pin.ts (the PIN PR) must:
 *   - call assertSecureReady(d) before ANY PIN write (set, change, lockout
 *     counters) and refuse to set a PIN when it throws, telling the user to
 *     retry; otherwise a later successful reset would delete the new PIN;
 *   - tolerate a stale PIN hash, salt and lockout state, left by an earlier
 *     install, until the reset has succeeded (do not treat "a hash exists" as
 *     proof this household set a PIN).
 */
export async function ensureFreshInstallSecureReset(d: Driver): Promise<boolean> {
  const pending = (await kvGet(d, KV_KEYS.secureResetPending)) === '1'
  if (!pending && (await kvGet(d, KV_KEYS.secureResetDone)) === '1') return false
  const inUse = !pending && (await kvGet(d, KV_KEYS.onboardingComplete)) === '1'
  try {
    if (!inUse) {
      await clearSecureKeys()
    }
    const left = await remainingSecureKeys(inUse)
    if (left.length > 0) {
      logWarn(
        'kv',
        inUse
          ? 'secure reset skipped: onboarding is complete, so existing SecureStore keys are kept (use the explicit PIN reset)'
          : 'secure reset incomplete: SecureStore kept keys after delete; will retry next launch',
        { keys: left, pending }
      )
      return false
    }
    // The key is gone, and only now: a wipe that failed leaves the key where a parent can still find it.
    if (!inUse) for (const mark of AI_KEY_MARKS) await kvRemove(d, mark)
  } catch (err) {
    logError('kv', err, { op: 'ensureFreshInstallSecureReset' })
    return false
  }
  await kvSet(d, KV_KEYS.secureResetDone, '1')
  // After the done flag: a crash in between only repeats a harmless clear.
  if (pending) await kvRemove(d, KV_KEYS.secureResetPending)
  return true
}

/**
 * Resolves once the Keychain is known to be free of a previous install's
 * secrets; throws a clear error when it is not (the fresh-install reset
 * failed or could not run safely, see ensureFreshInstallSecureReset).
 * lib/pin.ts must await this before any PIN write and refuse to set a PIN
 * when it throws. Retries the reset itself, so it succeeds as soon as the
 * Keychain is available.
 */
export async function assertSecureReady(d: Driver): Promise<void> {
  const pending = (await kvGet(d, KV_KEYS.secureResetPending)) === '1'
  if (!pending && (await kvGet(d, KV_KEYS.secureResetDone)) === '1') return
  if (await ensureFreshInstallSecureReset(d)) return
  throw new Error(
    'Secure storage is not ready: the fresh-install reset of the Keychain has not completed (it may be locked or ' +
      'still hold a previous install\'s PIN). Try again once the device is unlocked.'
  )
}

/** The table name emitted on the db bus when kv changes. */
export const KV_TABLE = 'kv'

export async function kvGet(d: Driver, key: KvKey): Promise<string | null> {
  const row = await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

/** Several values in one statement. A key that is not stored is missing. */
export async function kvGetAll(d: Driver, keys: readonly KvKey[]): Promise<Partial<Record<KvKey, string>>> {
  const rows = await d.all<{ key: KvKey; value: string | null }>(`SELECT key, value FROM kv WHERE key IN (${keys.map(() => '?').join(', ')})`, [...keys])
  return Object.fromEntries(rows.filter((row) => row.value !== null).map((row) => [row.key, row.value]))
}

/**
 * Insert or overwrite. Upsert via ON CONFLICT (never the OR-REPLACE form).
 * Emits on the bus only when the row changed: the DO UPDATE is skipped when
 * the stored value already equals the new one (IS NOT, so NULL-safe), which
 * reports 0 changes. 'kv' makes HouseholdContext refetch, and that refetch
 * may itself write kv, so an unconditional emit could loop.
 */
export async function kvSet(d: Driver, key: KvKey, value: string): Promise<void> {
  if (await kvSetQuietly(d, key, value)) emit(KV_TABLE)
}

/**
 * kvSet without the emit, for a value that no screen shows: every open screen would read its settings again for nothing.
 * Resolves true when the value changed.
 */
export async function kvSetQuietly(d: Driver, key: KvKey, value: string): Promise<boolean> {
  const { changes } = await d.run(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE kv.value IS NOT excluded.value',
    [key, value]
  )
  return changes > 0
}

/** Resolves true when a value was removed. */
export async function kvRemove(d: Driver, key: KvKey): Promise<boolean> {
  const { changes } = await d.run('DELETE FROM kv WHERE key = ?', [key])
  if (changes > 0) emit(KV_TABLE)
  return changes > 0
}
