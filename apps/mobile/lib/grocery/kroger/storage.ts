/**
 * Where the Kroger credentials and tokens live: the iOS Keychain through expo-secure-store, this
 * device only, under the SECURE_KEYS names, so erase and restore wipe them and no backup carries
 * them. Nothing is cached in memory here, and nothing is logged.
 */
import * as SecureStore from 'expo-secure-store'
import { SECURE_KEYS } from '../../db/kv'
import type { KrogerCredentials, KrogerTokens } from './oauth'

const options = (): SecureStore.SecureStoreOptions => ({
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
})

export interface KrogerStorage {
  getCredentials(): Promise<KrogerCredentials | null>
  saveCredentials(creds: KrogerCredentials): Promise<void>
  getTokens(): Promise<KrogerTokens | null>
  saveTokens(tokens: KrogerTokens & { refreshToken: string }): Promise<void>
  /** Removes the tokens only (the user must sign in again). */
  clearTokens(): Promise<void>
  /** Removes the credentials and the tokens. */
  clearAll(): Promise<void>
}

/**
 * Resolves when the Keychain is known to be free of a previous install's secrets, and rejects when it is
 * not. The PIN writes wait for the same check (lib/pin.ts): a Kroger key written before the fresh-install
 * reset finished would be wiped by it, or would make the leftover-keys check refuse the user's first PIN.
 */
export type SecureReady = () => Promise<void>

/** The check used on the device. Loaded on demand because the database needs expo-sqlite. */
const deviceReady: SecureReady = async () => {
  const [{ getDb }, { assertSecureReady }] = await Promise.all([import('../../db/client'), import('../../db/kv')])
  await assertSecureReady(await getDb())
}

export function createKeychainStorage(ready: SecureReady): KrogerStorage {
  return {
    async getCredentials() {
      const clientId = await SecureStore.getItemAsync(SECURE_KEYS.krogerClientId)
      const clientSecret = await SecureStore.getItemAsync(SECURE_KEYS.krogerClientSecret)
      return clientId && clientSecret ? { clientId, clientSecret } : null
    },
    async saveCredentials(creds) {
      await ready()
      await SecureStore.setItemAsync(SECURE_KEYS.krogerClientId, creds.clientId, options())
      await SecureStore.setItemAsync(SECURE_KEYS.krogerClientSecret, creds.clientSecret, options())
    },
    async getTokens() {
      const accessToken = await SecureStore.getItemAsync(SECURE_KEYS.krogerAccessToken)
      const refreshToken = await SecureStore.getItemAsync(SECURE_KEYS.krogerRefreshToken)
      const exp = await SecureStore.getItemAsync(SECURE_KEYS.krogerExpiresAt)
      const expiresAt = exp && /^[0-9]{1,16}$/.test(exp) ? Number(exp) : NaN
      if (!accessToken || !refreshToken || !Number.isFinite(expiresAt)) return null
      return { accessToken, refreshToken, expiresAt }
    },
    async saveTokens(tokens) {
      await ready()
      // The refresh token goes first: Kroger kills the old one on use, so it is the one that must not be lost.
      await SecureStore.setItemAsync(SECURE_KEYS.krogerRefreshToken, tokens.refreshToken, options())
      await SecureStore.setItemAsync(SECURE_KEYS.krogerAccessToken, tokens.accessToken, options())
      await SecureStore.setItemAsync(SECURE_KEYS.krogerExpiresAt, String(Math.floor(tokens.expiresAt)), options())
    },
    async clearTokens() {
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerAccessToken)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerRefreshToken)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerExpiresAt)
    },
    async clearAll() {
      await this.clearTokens()
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerClientId)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerClientSecret)
    },
  }
}

export const keychainStorage: KrogerStorage = createKeychainStorage(deviceReady)
