import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const secure = vi.hoisted(() => ({ store: new Map<string, string>(), options: new Map<string, unknown>(), failSet: false, failDelete: false, silentDelete: false, failGet: false }))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async (k: string) => {
    if (secure.failGet) throw new Error('errSecInteractionNotAllowed')
    return secure.store.get(k) ?? null
  },
  setItemAsync: async (k: string, v: string, o?: unknown) => {
    if (secure.failSet) throw new Error(`could not write ${v}`)
    secure.store.set(k, v)
    secure.options.set(k, o)
  },
  deleteItemAsync: async (k: string) => {
    if (secure.failDelete) throw new Error('errSecInteractionNotAllowed')
    if (!secure.silentDelete) secure.store.delete(k)
  },
}))

const { AI_SECURE_KEYS, KV_KEYS, SECURE_KEYS, assertSecureReady, clearSecureKeys, kvGet, kvSet } = await import('../db/kv')
const { runMigrations } = await import('../db/migrations')
const { openNodeDriver } = await import('../db/testing/node-driver')
const { BACKUP_KV_KEYS } = await import('../db/backup')
const { createAiKeyReader, createAiKeyStore } = await import('./keys')
const { DUMMY_KEY } = await import('./testing/fakes')

const NAME = SECURE_KEYS.aiKeyAnthropic
const store = createAiKeyStore(async () => undefined)
const reader = createAiKeyReader(async () => undefined)
const last = (value: string | null) => ({ ok: true, value, usage: null })
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  secure.store.clear()
  secure.options.clear()
  secure.failSet = secure.failDelete = secure.silentDelete = secure.failGet = false
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('the key of an AI provider', () => {
  it('is saved in the Keychain, this device only, and only its last four characters come back', async () => {
    expect(await store.save('anthropic', `  ${DUMMY_KEY}\n`)).toEqual({ ok: true, value: '0000', usage: null })
    expect([...secure.store]).toEqual([[NAME, DUMMY_KEY]])
    expect(secure.options.get(NAME)).toEqual({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' })
    expect(await store.lastFour('anthropic')).toEqual(last('0000'))
    expect(await reader.read('anthropic')).toBe(DUMMY_KEY)
  })

  it.each([['short'], ['a'.repeat(19)], [''], [`${DUMMY_KEY}\r\nx-other: 1`], [`${DUMMY_KEY} ${DUMMY_KEY}`], ['é'.repeat(30)], ['a'.repeat(501)]])('refuses %j, which cannot be a key', async (pasted) => {
    expect(await store.save('anthropic', pasted)).toMatchObject({ code: 'key_refused' })
    expect(secure.store.size).toBe(0)
  })

  it('gives the screens no way to the whole key', () => {
    expect(Object.keys(store).sort()).toEqual(['lastFour', 'remove', 'save'])
  })

  it('is a failure for the screens, not a raw error, when the Keychain cannot be read', async () => {
    secure.failGet = true
    expect(await store.lastFour('anthropic')).toMatchObject({ ok: false, code: 'storage_not_ready' })
    await expect(reader.read('anthropic')).rejects.toThrow()
  })

  it('is gone after Remove key', async () => {
    await store.save('anthropic', DUMMY_KEY)
    expect(await store.remove('anthropic')).toMatchObject({ ok: true })
    expect(secure.store.size).toBe(0)
    expect(await store.lastFour('anthropic')).toEqual(last(null))
  })

  it.each(['failDelete', 'silentDelete'] as const)('says so when it could not be removed (%s)', async (how) => {
    await store.save('anthropic', DUMMY_KEY)
    secure[how] = true
    expect(await store.remove('anthropic')).toMatchObject({ code: 'storage_not_ready' })
  })

  it('is in no result and no log when the Keychain fails', async () => {
    secure.failSet = true
    // In a form the logger does not know, so this does not pass only because the logger blanked it.
    const plain = 'dummy.not.a.real.key.5555'
    const result = await store.save('anthropic', plain)
    expect(result).toMatchObject({ code: 'storage_not_ready' })
    expect(warn).toHaveBeenCalled()
    expect(JSON.stringify([result, warn.mock.calls])).not.toContain(plain)
  })
})

describe('erase, restore, backup and the first PIN', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())
  const real = () => createAiKeyStore(() => assertSecureReady(db))

  it('is deleted by clearSecureKeys, the call erase and restore make', async () => {
    await store.save('anthropic', DUMMY_KEY)
    await clearSecureKeys()
    expect(secure.store.size).toBe(0)
  })

  it('is in no table of the database and not among the keys of a backup', async () => {
    expect(await real().save('anthropic', DUMMY_KEY)).toMatchObject({ ok: true })
    expect(secure.store.get(NAME)).toBe(DUMMY_KEY)
    const tables = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    expect(tables.length).toBeGreaterThan(5)
    for (const { name } of tables) expect(JSON.stringify(await db.all(`SELECT * FROM "${name}"`))).not.toContain(DUMMY_KEY)
    for (const k of AI_SECURE_KEYS) expect(new Set<string>(BACKUP_KV_KEYS).has(k)).toBe(false)
  })

  it('is no sign of an earlier install: in a household in use it is kept, and a PIN can be set', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    secure.store.set(NAME, DUMMY_KEY)
    await expect(assertSecureReady(db)).resolves.toBeUndefined()
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
    expect(secure.store.get(NAME)).toBe(DUMMY_KEY)
  })

  it('from an earlier install is deleted with the PIN when the app is new', async () => {
    secure.store.set(NAME, DUMMY_KEY)
    await assertSecureReady(db)
    expect(secure.store.size).toBe(0)
  })

  it('of an earlier install is neither shown nor used', async () => {
    secure.store.set(NAME, DUMMY_KEY)
    expect(await real().lastFour('anthropic')).toEqual(last(null))
    secure.store.set(NAME, DUMMY_KEY)
    await db.run("DELETE FROM kv WHERE key = 'secure_reset_done'")
    expect(await createAiKeyReader(() => assertSecureReady(db)).read('anthropic')).toBeNull()
  })

  it('is not read while the Keychain reset cannot finish', async () => {
    secure.store.set(NAME, DUMMY_KEY)
    secure.silentDelete = true
    expect(await real().lastFour('anthropic')).toMatchObject({ code: 'storage_not_ready' })
    await expect(createAiKeyReader(() => assertSecureReady(db)).read('anthropic')).rejects.toThrow(/not ready/)
  })

  it('is not written while the Keychain reset cannot finish', async () => {
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    secure.store.set(SECURE_KEYS.pinHash, 'a-pin')
    expect(await real().save('anthropic', DUMMY_KEY)).toMatchObject({ code: 'storage_not_ready' })
    expect([...secure.store.keys()]).toEqual([SECURE_KEYS.pinHash])
  })
})
