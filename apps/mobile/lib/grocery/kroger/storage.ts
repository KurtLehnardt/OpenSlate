/**
 * Where the Kroger credentials and tokens live: the iOS Keychain through expo-secure-store, this
 * device only, under the SECURE_KEYS names, so erase and restore wipe them and no backup carries
 * them. Nothing is cached in memory here, and nothing is logged.
 */
import * as SecureStore from 'expo-secure-store'
import { SECURE_KEYS } from '../../db/kv'
import { logError } from '../../logger'
import { KrogerHttpError } from './http'
import type { KrogerCredentials, KrogerTokens, TokenIssuer } from './oauth'

const options = (): SecureStore.SecureStoreOptions => ({
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
})

/** The saved issuer, or undefined when it is missing or not one we wrote. */
export function parseIssuer(raw: string | null): TokenIssuer | undefined {
  if (!raw) return undefined
  try {
    const v = JSON.parse(raw) as unknown
    if (!v || typeof v !== 'object') return undefined
    const { mode, clientId } = v as Record<string, unknown>
    if ((mode === 'byo' || mode === 'project') && typeof clientId === 'string' && clientId !== '') return { mode, clientId }
  } catch {
    // fall through
  }
  return undefined
}

export interface KrogerStorage {
  getCredentials(): Promise<KrogerCredentials | null>
  saveCredentials(creds: KrogerCredentials): Promise<void>
  getTokens(): Promise<KrogerTokens | null>
  /**
   * Saves the tokens. With `replacing`, the write happens only while the refresh token on file is still that
   * one (checked right before writing), and the answer is false when it is not, so a refresh that was
   * overtaken by Disconnect or a newer sign-in does not write back.
   */
  saveTokens(tokens: KrogerTokens & { refreshToken: string }, replacing?: string): Promise<boolean>
  /**
   * Resolves when tokens and credentials can be written, rejects with a KrogerHttpError (storage_not_ready)
   * when they cannot. Callers run it before anything single use is spent (a sign-in code, a refresh token).
   */
  ensureWritable(): Promise<void>
  /** Removes the tokens only (the user must sign in again). */
  clearTokens(): Promise<void>
  /** Removes the client id and secret of the user's own developer app only. */
  clearCredentials(): Promise<void>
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

export function createKeychainStorage(check: SecureReady): KrogerStorage {
  // A failed check becomes a message the screens can show, not "Something went wrong".
  const ready: SecureReady = async () => {
    try {
      await check()
    } catch (err) {
      logError('kroger-storage', err)
      throw new KrogerHttpError('storage_not_ready')
    }
  }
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
      const issuer = parseIssuer(await SecureStore.getItemAsync(SECURE_KEYS.krogerTokenIssuer))
      return issuer ? { accessToken, refreshToken, expiresAt, issuer } : { accessToken, refreshToken, expiresAt }
    },
    ensureWritable: () => ready(),
    async saveTokens(tokens, replacing) {
      await ready()
      if (replacing !== undefined && (await SecureStore.getItemAsync(SECURE_KEYS.krogerRefreshToken)) !== replacing) return false
      // The old issuer goes before anything new is written, and the new one is written last, so a save that
      // stops part-way never leaves new tokens marked with the app that issued the old ones.
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerTokenIssuer)
      // The refresh token goes first: Kroger kills the old one on use, so it is the one that must not be lost.
      await SecureStore.setItemAsync(SECURE_KEYS.krogerRefreshToken, tokens.refreshToken, options())
      await SecureStore.setItemAsync(SECURE_KEYS.krogerAccessToken, tokens.accessToken, options())
      await SecureStore.setItemAsync(SECURE_KEYS.krogerExpiresAt, String(Math.floor(tokens.expiresAt)), options())
      if (tokens.issuer) {
        await SecureStore.setItemAsync(SECURE_KEYS.krogerTokenIssuer, JSON.stringify({ mode: tokens.issuer.mode, clientId: tokens.issuer.clientId }), options())
      }
      return true
    },
    async clearTokens() {
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerAccessToken)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerRefreshToken)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerExpiresAt)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerTokenIssuer)
    },
    async clearCredentials() {
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerClientId)
      await SecureStore.deleteItemAsync(SECURE_KEYS.krogerClientSecret)
    },
    async clearAll() {
      await this.clearTokens()
      await this.clearCredentials()
    },
  }
}

export const keychainStorage: KrogerStorage = createKeychainStorage(deviceReady)
