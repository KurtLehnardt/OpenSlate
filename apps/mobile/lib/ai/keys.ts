/**
 * The family's own API key for an AI provider. It lives in the iOS Keychain only, for this device only,
 * under a SECURE_KEYS name, so erase and restore delete it and no backup or sync carries it. It is never
 * cached in memory, logged or put into an error. The screens get the last four characters at most; only
 * the guard reads the whole key, for one request at a time.
 */
import * as SecureStore from 'expo-secure-store'
import { SECURE_KEYS, type SecureKey } from '../db/kv'
import { logWarn } from '../logger'
import { fail } from './errors'
import type { ProviderId, Result } from './types'

const NAMES: Readonly<Record<ProviderId, SecureKey>> = { anthropic: SECURE_KEYS.aiKeyAnthropic }

/** Printable characters only, so a key can never add a second header line. */
const KEY_FORM = /^[A-Za-z0-9._~+/=-]{20,500}$/

const lastFour = (key: string) => key.slice(-4)

export interface AiKeyStore {
  /** Saves a pasted key and gives back its last four characters. */
  save(provider: ProviderId, pasted: string): Promise<Result<string>>
  /** The last four characters of the saved key, or null when there is none. */
  lastFour(provider: ProviderId): Promise<string | null>
  /** "Remove key". It reads back, because a failed Keychain delete does not report itself on iOS. */
  remove(provider: ProviderId): Promise<Result<null>>
  /** The whole key. Only for the guard. */
  read(provider: ProviderId): Promise<string | null>
}

/** The check of assertSecureReady: a key saved before the first-install reset would be deleted by it. */
export type SecureReady = () => Promise<void>

/** Loaded on demand because the database needs expo-sqlite. */
const deviceReady: SecureReady = async () => {
  const [{ getDb }, { assertSecureReady }] = await Promise.all([import('../db/client'), import('../db/kv')])
  await assertSecureReady(await getDb())
}

export function createAiKeyStore(ready: SecureReady = deviceReady): AiKeyStore {
  const read = (provider: ProviderId) => SecureStore.getItemAsync(NAMES[provider])
  /** Keychain errors are reported without their text, which could hold what was being written. */
  const notReady = (op: string) => {
    logWarn('ai-keys', 'the Keychain could not be used', { op })
    return fail('storage_not_ready')
  }
  return {
    read,
    async save(provider, pasted) {
      const key = pasted.trim()
      if (!KEY_FORM.test(key)) return fail('key_refused')
      try {
        await ready()
        await SecureStore.setItemAsync(NAMES[provider], key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
      } catch {
        return notReady('save')
      }
      return { ok: true, value: lastFour(key), usage: null }
    },
    async lastFour(provider) {
      const key = await read(provider)
      return key ? lastFour(key) : null
    },
    async remove(provider) {
      try {
        await SecureStore.deleteItemAsync(NAMES[provider])
        if ((await read(provider)) !== null) return notReady('remove')
      } catch {
        return notReady('remove')
      }
      return { ok: true, value: null, usage: null }
    },
  }
}
