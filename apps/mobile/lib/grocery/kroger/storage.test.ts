import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const secure = vi.hoisted(() => ({
  store: new Map<string, string>(),
  options: new Map<string, unknown>(),
  failDelete: false,
  /** When set, writing this key fails (the Keychain locked part-way through a save). */
  failSetOn: null as string | null,
  /** Every write and delete, in order. */
  ops: [] as string[],
}))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string, o?: unknown) => {
    if (secure.failSetOn === k) throw new Error('errSecInteractionNotAllowed')
    secure.ops.push(`set ${k}`)
    secure.store.set(k, v)
    secure.options.set(k, o)
  },
  deleteItemAsync: async (k: string) => {
    if (secure.failDelete) throw new Error('errSecInteractionNotAllowed')
    secure.ops.push(`delete ${k}`)
    secure.store.delete(k)
  },
}))

const { SECURE_KEYS, KV_KEYS, assertSecureReady, clearSecureKeys, kvSet } = await import('../../db/kv')
const { runMigrations } = await import('../../db/migrations')
const { openNodeDriver } = await import('../../db/testing/node-driver')
const { BACKUP_KV_KEYS } = await import('../../db/backup')
const { createKeychainStorage } = await import('./storage')
const keychainStorage = createKeychainStorage(async () => undefined)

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
  secure.failDelete = false
  secure.failSetOn = null
  secure.ops = []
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

  it('saves the issuer next to the tokens, this device only, and reads it back', async () => {
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 123456, issuer: { mode: 'project', clientId: 'proj-1' } })
    expect(await keychainStorage.getTokens()).toEqual({ accessToken: 'a', refreshToken: 'r', expiresAt: 123456, issuer: { mode: 'project', clientId: 'proj-1' } })
    expect(secure.options.get(SECURE_KEYS.krogerTokenIssuer)).toEqual({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' })
    // Tokens saved without an issuer do not inherit an old one.
    await keychainStorage.saveTokens({ accessToken: 'a2', refreshToken: 'r2', expiresAt: 1 })
    expect(await keychainStorage.getTokens()).toEqual({ accessToken: 'a2', refreshToken: 'r2', expiresAt: 1 })
    expect(secure.store.has(SECURE_KEYS.krogerTokenIssuer)).toBe(false)
  })

  it('ignores an issuer it did not write', async () => {
    for (const raw of ['nope', '{"mode":"other","clientId":"x"}', '{"mode":"byo"}', '{"mode":"byo","clientId":""}', '[]']) {
      await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1 })
      secure.store.set(SECURE_KEYS.krogerTokenIssuer, raw)
      expect((await keychainStorage.getTokens())?.issuer).toBeUndefined()
    }
  })

  it('clearTokens removes the issuer with the tokens; clearCredentials keeps the tokens', async () => {
    await keychainStorage.saveCredentials({ clientId: 'id-1', clientSecret: 'secret-1' })
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1, issuer: { mode: 'project', clientId: 'proj-1' } })
    await keychainStorage.clearCredentials()
    expect(await keychainStorage.getCredentials()).toBeNull()
    expect((await keychainStorage.getTokens())?.issuer).toEqual({ mode: 'project', clientId: 'proj-1' })
    await keychainStorage.clearTokens()
    expect(secure.store.size).toBe(0)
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

  it('removes the old issuer before writing the refresh token, and writes the new issuer last', async () => {
    await keychainStorage.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1, issuer: { mode: 'byo', clientId: 'byo-1' } })
    secure.ops = []
    await keychainStorage.saveTokens({ accessToken: 'a2', refreshToken: 'r2', expiresAt: 2, issuer: { mode: 'project', clientId: 'proj-1' } })
    expect(secure.ops[0]).toBe(`delete ${SECURE_KEYS.krogerTokenIssuer}`)
    expect(secure.ops[1]).toBe(`set ${SECURE_KEYS.krogerRefreshToken}`)
    expect(secure.ops.at(-1)).toBe(`set ${SECURE_KEYS.krogerTokenIssuer}`)
  })

  it.each([
    ['the access token', SECURE_KEYS.krogerAccessToken],
    ['the expiry', SECURE_KEYS.krogerExpiresAt],
    ['the issuer', SECURE_KEYS.krogerTokenIssuer],
  ])('a save that fails at %s never leaves the new refresh token marked with the old issuer', async (_name, failing) => {
    await keychainStorage.saveTokens({ accessToken: 'a1', refreshToken: 'r1', expiresAt: 1, issuer: { mode: 'byo', clientId: 'byo-1' } })
    secure.failSetOn = failing
    await expect(keychainStorage.saveTokens({ accessToken: 'a2', refreshToken: 'r2', expiresAt: 2, issuer: { mode: 'project', clientId: 'proj-1' } })).rejects.toThrow()
    secure.failSetOn = null
    // The new refresh token is kept (Kroger has retired the old one), and no issuer claims it.
    expect(secure.store.get(SECURE_KEYS.krogerRefreshToken)).toBe('r2')
    expect(secure.store.has(SECURE_KEYS.krogerTokenIssuer)).toBe(false)
    expect((await keychainStorage.getTokens())?.issuer).toBeUndefined()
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

describe('Kroger writes wait for the Keychain reset, like PIN writes', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())
  const storage = () => createKeychainStorage(() => assertSecureReady(db))

  it('on a fresh install the first save runs the reset, then writes; the first PIN is not blocked afterwards', async () => {
    secure.store.set(SECURE_KEYS.pinHash, 'stale-pin-from-an-earlier-install')
    await storage().saveCredentials({ clientId: 'id', clientSecret: 'secret' })
    await storage().saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1 })
    expect(secure.store.has(SECURE_KEYS.pinHash)).toBe(false)
    expect(await storage().getCredentials()).toEqual({ clientId: 'id', clientSecret: 'secret' })
    // The PIN path: Kroger keys in the Keychain do not trip the leftover-keys check.
    await expect(assertSecureReady(db)).resolves.toBeUndefined()
  })

  it('refuses to write while the reset cannot complete, and leaves no Kroger key behind to block a PIN', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    secure.store.set(SECURE_KEYS.pinHash, 'a-pin')
    secure.failDelete = true
    await expect(storage().saveCredentials({ clientId: 'id', clientSecret: 'secret' })).rejects.toThrow(/not ready/)
    await expect(storage().saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 1 })).rejects.toThrow(/not ready/)
    expect([...secure.store.keys()]).toEqual([SECURE_KEYS.pinHash])
  })

  it('saveTokens with a replaced refresh token writes only while that token is still on file', async () => {
    secure.failDelete = false
    await storage().saveTokens({ accessToken: 'a1', refreshToken: 'r1', expiresAt: 1 })
    expect(await storage().saveTokens({ accessToken: 'a2', refreshToken: 'r2', expiresAt: 2 }, 'r1')).toBe(true)
    // A newer sign-in or a Disconnect changed it meanwhile.
    expect(await storage().saveTokens({ accessToken: 'a3', refreshToken: 'r3', expiresAt: 3 }, 'r1')).toBe(false)
    await storage().clearTokens()
    expect(await storage().saveTokens({ accessToken: 'a4', refreshToken: 'r4', expiresAt: 4 }, 'r2')).toBe(false)
    expect(await storage().getTokens()).toBeNull()
  })

  it('ensureWritable rejects while the reset cannot complete', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    secure.store.set(SECURE_KEYS.pinHash, 'a-pin')
    secure.failDelete = true
    await expect(storage().ensureWritable()).rejects.toMatchObject({ code: 'storage_not_ready' })
  })

  it('reading and clearing never wait for the reset', async () => {
    secure.failDelete = false
    secure.store.set(SECURE_KEYS.krogerClientId, 'x')
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    await expect(storage().getTokens()).resolves.toBeNull()
    await storage().clearAll()
    expect(secure.store.size).toBe(0)
  })
})
