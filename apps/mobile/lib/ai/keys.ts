/**
 * The family's own API key for an AI provider. It lives in the iOS Keychain only, for this device only,
 * under a SECURE_KEYS name, so erase and restore delete it and no backup or sync carries it. It is never
 * cached in memory, logged or put into an error.
 *
 * There are two ways in. The store is for the screens and gives the last four characters at most. The
 * reader gives the whole key and is only for the guard: components/ai/aiRuntime.ts hands it over
 * (lib/no-cloud-code.test.ts).
 */
import * as SecureStore from 'expo-secure-store'
import { KV_KEYS, SECURE_KEYS, kvGet, kvRemove, kvSet, type KvKey, type SecureKey } from '../db/kv'
import type { Driver } from '../db/driver'
import { logWarn } from '../logger'
import { fail } from './errors'
import type { ProviderId, Result } from './types'

const NAMES: Readonly<Record<ProviderId, SecureKey>> = { anthropic: SECURE_KEYS.aiKeyAnthropic }
const MARKS: Readonly<Record<ProviderId, KvKey>> = { anthropic: KV_KEYS.aiKeySavedAnthropic }

/** Printable characters only, so a key can never add a second header line. */
const KEY_FORM = /^[A-Za-z0-9._~+/=-]{20,500}$/

const lastFour = (key: string) => key.slice(-4)

export interface AiKeyStore {
  /** Saves a pasted key and gives back its last four characters. */
  save(provider: ProviderId, pasted: string): Promise<Result<string>>
  /** The last four characters of the saved key, or null when there is none. */
  lastFour(provider: ProviderId): Promise<Result<string | null>>
  /** "Remove key". It reads back, because a failed Keychain delete does not report itself on iOS. */
  remove(provider: ProviderId): Promise<Result<null>>
}

export interface AiKeyReader {
  /** The whole key, or null when there is none. Rejects when the Keychain cannot be used. */
  read(provider: ProviderId): Promise<string | null>
}

/**
 * The check of assertSecureReady. A key saved before the first-install reset would be deleted by it, and a
 * key found before it can be one of an earlier install, which must be neither shown nor used.
 */
export type SecureReady = () => Promise<void>

/** Loaded on demand because the database needs expo-sqlite. */
const deviceReady: SecureReady = async () => {
  const [{ getDb }, { assertSecureReady }] = await Promise.all([import('../db/client'), import('../db/kv')])
  await assertSecureReady(await getDb())
}

/**
 * The note in the database that there may be a key. With it the settings menu does not have to read the key. It is
 * set before a key is saved and removed after one is deleted, so no failed step can leave a key that nobody sees.
 */
export interface AiKeyMark {
  set(provider: ProviderId): Promise<void>
  clear(provider: ProviderId): Promise<void>
}

export const aiKeyMark = (open: () => Promise<Driver>): AiKeyMark => ({
  set: async (provider) => kvSet(await open(), MARKS[provider], '1'),
  clear: async (provider) => void (await kvRemove(await open(), MARKS[provider])),
})
const deviceMark = aiKeyMark(async () => (await import('../db/client')).getDb())

/** Whether a key may be saved on this device. It does not touch the Keychain. */
export async function mayHaveAiKey(d: Driver, provider: ProviderId): Promise<boolean> {
  return (await kvGet(d, MARKS[provider])) !== null
}

const stored = (provider: ProviderId) => SecureStore.getItemAsync(NAMES[provider])

export function createAiKeyReader(ready: SecureReady = deviceReady): AiKeyReader {
  return {
    async read(provider) {
      await ready()
      return stored(provider)
    },
  }
}

export function createAiKeyStore(ready: SecureReady = deviceReady, mark: AiKeyMark = deviceMark): AiKeyStore {
  /** Keychain errors are reported without their text, which could hold what was being written. */
  const notReady = (op: string) => {
    logWarn('ai-keys', 'the Keychain could not be used', { op })
    return fail('storage_not_ready')
  }
  /** Removes the mark when the Keychain says that there is no key. When that fails, the mark stays: it only shows a row too many. */
  const clearMark = async (provider: ProviderId) => {
    try {
      if ((await stored(provider)) === null) await mark.clear(provider)
    } catch {
      logWarn('ai-keys', 'the mark of a saved key stays', { op: 'clearMark' })
    }
  }
  return {
    async save(provider, pasted) {
      const key = pasted.trim()
      if (!KEY_FORM.test(key)) return fail('key_refused')
      try {
        await ready()
        await mark.set(provider)
        await SecureStore.setItemAsync(NAMES[provider], key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
      } catch {
        await clearMark(provider)
        return notReady('save')
      }
      return { ok: true, value: lastFour(key), usage: null }
    },
    async lastFour(provider) {
      try {
        await ready()
        const key = await stored(provider)
        return { ok: true, value: key ? lastFour(key) : null, usage: null }
      } catch {
        return notReady('lastFour')
      }
    },
    async remove(provider) {
      try {
        await SecureStore.deleteItemAsync(NAMES[provider])
        if ((await stored(provider)) !== null) return notReady('remove')
      } catch {
        return notReady('remove')
      }
      await clearMark(provider)
      return { ok: true, value: null, usage: null }
    },
  }
}
