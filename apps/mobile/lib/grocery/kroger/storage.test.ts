import { beforeEach, describe, expect, it, vi } from 'vitest'

const secure = vi.hoisted(() => ({ store: new Map<string, string>(), options: new Map<string, unknown>() }))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string, o?: unknown) => void (secure.store.set(k, v), secure.options.set(k, o)),
  deleteItemAsync: async (k: string) => void secure.store.delete(k),
}))

const { SECURE_KEYS, KV_KEYS, clearSecureKeys } = await import('../../db/kv')
const { BACKUP_KV_KEYS } = await import('../../db/backup')
const { keychainStorage } = await import('./storage')

const KROGER_KEYS = [
  SECURE_KEYS.krogerClientId,
  SECURE_KEYS.krogerClientSecret,
  SECURE_KEYS.krogerAccessToken,
  SECURE_KEYS.krogerRefreshToken,
  SECURE_KEYS.krogerExpiresAt,
]

beforeEach(() => {
  secure.store.clear()
  secure.options.clear()
})

describe('Kroger secure storage', () => {
  it('keeps the credentials and tokens only in the Keychain, this device only', async () => {
    await keychainStorage.saveCredentials({ clientId: 'id-1', clientSecret: 'secret-1' })
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 123456 })
    expect([...secure.store.keys()].sort()).toEqual([...KROGER_KEYS].sort())
    for (const k of KROGER_KEYS) expect(secure.options.get(k)).toEqual({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' })
  })

  it('reads back what it wrote', async () => {
    await keychainStorage.saveCredentials({ clientId: 'id-1', clientSecret: 'secret-1' })
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 123456 })
    expect(await keychainStorage.getCredentials()).toEqual({ clientId: 'id-1', clientSecret: 'secret-1' })
    expect(await keychainStorage.getTokens()).toEqual({ accessToken: 'a', refreshToken: 'r', expiresAt: 123456 })
  })

  it('says not connected when a part is missing or the expiry is not a number', async () => {
    expect(await keychainStorage.getTokens()).toBeNull()
    secure.store.set(SECURE_KEYS.krogerAccessToken, 'a')
    secure.store.set(SECURE_KEYS.krogerRefreshToken, 'r')
    secure.store.set(SECURE_KEYS.krogerExpiresAt, 'soon')
    expect(await keychainStorage.getTokens()).toBeNull()
    expect(await keychainStorage.getCredentials()).toBeNull()
  })

  it('writes the refresh token before the access token', async () => {
    const order: string[] = []
    const set = secure.store.set.bind(secure.store)
    secure.store.set = (k: string, v: string) => (order.push(k), set(k, v))
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1 })
    expect(order[0]).toBe(SECURE_KEYS.krogerRefreshToken)
    secure.store.set = set
  })

  it('clearTokens keeps the credentials; clearAll removes everything', async () => {
    await keychainStorage.saveCredentials({ clientId: 'id-1', clientSecret: 'secret-1' })
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1 })
    await keychainStorage.clearTokens()
    expect(await keychainStorage.getTokens()).toBeNull()
    expect(await keychainStorage.getCredentials()).not.toBeNull()
    await keychainStorage.clearAll()
    expect(secure.store.size).toBe(0)
  })

  it('is wiped by clearSecureKeys, the call erase all and restore make', async () => {
    for (const k of KROGER_KEYS) secure.store.set(k, 'x')
    await clearSecureKeys()
    expect(secure.store.size).toBe(0)
  })

  it('has no Kroger value in the backup key list', () => {
    const backed = new Set<string>(BACKUP_KV_KEYS)
    expect(backed.has(KV_KEYS.krogerLabs)).toBe(false)
    expect(backed.has(KV_KEYS.krogerStore)).toBe(false)
    for (const k of KROGER_KEYS) expect(backed.has(k)).toBe(false)
  })
})
