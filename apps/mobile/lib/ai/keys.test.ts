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
const { BACKUP_KV_KEYS, eraseAll, exportJson, importBackup } = await import('../db/backup')
const { completeOnboarding } = await import('../onboarding/setup')
const { createRepos } = await import('../db/repos')
const { aiKeyMark, createAiKeyReader, createAiKeyStore, mayHaveAiKey, providersWithKey } = await import('./keys')
const { DUMMY_KEY, HOME, OWN, addressOf } = await import('./testing/fakes')

const NAME = SECURE_KEYS.aiKeyAnthropic
const noMark = { set: async () => undefined, clear: async () => undefined }
const store = createAiKeyStore(async () => undefined, noMark)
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

describe('one key for each provider, and for one address', () => {
  const GROQ = 'gsk_dummynotarealkey2222'

  it('each provider has its own entry, and no other one gets the key', async () => {
    await store.save('anthropic', DUMMY_KEY)
    await store.save('openai', 'sk-proj-dummy-not-a-real-key-1111')
    await store.save(OWN, GROQ)
    expect([await reader.read('anthropic'), await reader.read('openai'), await reader.read(OWN)]).toEqual([DUMMY_KEY, 'sk-proj-dummy-not-a-real-key-1111', GROQ])
    expect([...secure.store.keys()].sort()).toEqual([...AI_SECURE_KEYS].sort())
    for (const k of AI_SECURE_KEYS) expect(secure.options.get(k)).toEqual({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' })
    await store.remove('openai')
    expect([await reader.read('anthropic'), await reader.read('openai'), await reader.read(OWN)]).toEqual([DUMMY_KEY, null, GROQ])
  })

  it.each(['https://ai.example.org:8443/v1', 'http://192.168.1.20/v1', 'https://example.org/v1', 'https://ai.example.org.evil.example/v1', 'https://x.ai.example.org/v1'])('the key for one address is not given out for %s', async (other) => {
    await store.save(OWN, GROQ)
    expect(await reader.read(addressOf(other))).toBeNull()
    expect(await store.lastFour(addressOf(other))).toEqual(last(null))
    // For "Remove key" it is there, whatever the address is.
    expect(await store.lastFour('compatible')).toEqual(last('2222'))
  })

  it('is given out for another path on the same host', async () => {
    await store.save(OWN, GROQ)
    expect(await reader.read(addressOf('https://ai.example.org/v2'))).toBe(GROQ)
  })

  it.each(['not JSON', '{"key":"abcdefghijklmnop"}', '{"origin":"https://ai.example.org"}', 'null'])('an entry that cannot be read (%s) goes nowhere, and can be removed', async (entry) => {
    secure.store.set(SECURE_KEYS.aiKeyCompatible, entry)
    expect(await reader.read(OWN)).toBeNull()
    expect(await store.lastFour('compatible')).toEqual(last(''))
    expect(await store.remove('compatible')).toMatchObject({ ok: true })
    expect(secure.store.size).toBe(0)
  })

  it('a short key is fine for an own address, and most of it is never shown', async () => {
    expect(await store.save(HOME, 'ollama')).toEqual(last(''))
    expect(await reader.read(HOME)).toBe('ollama')
    for (const bad of ['', 'a b', 'a\nb', 'é', 'a'.repeat(501)]) expect(await store.save(HOME, bad)).toMatchObject({ code: 'key_refused' })
    expect(await store.save('openai', 'ollama')).toMatchObject({ code: 'key_refused' })
  })
})

describe('erase, restore, backup and the first PIN', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())
  const real = () => createAiKeyStore(() => assertSecureReady(db), aiKeyMark(async () => db))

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

/** The settings menu learns from this note whether there may be a key, and does not read the key for it. */
describe('the note that a key is saved', () => {
  let db: ReturnType<typeof openNodeDriver>
  const noted = () => mayHaveAiKey(db, 'anthropic')
  const marked = () => createAiKeyStore(() => assertSecureReady(db), aiKeyMark(async () => db))
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    await assertSecureReady(db)
  })
  afterEach(() => db.close())

  it('is there while a key is, and asking for it does not touch the Keychain', async () => {
    expect(await noted()).toBe(false)
    await marked().save('anthropic', DUMMY_KEY)
    secure.failGet = true
    expect(await noted()).toBe(true)
    secure.failGet = false
    await marked().remove('anthropic')
    expect(await noted()).toBe(false)
  })

  it('is written before the key and removed after it', async () => {
    const order: string[] = []
    const mark = {
      set: async () => void order.push(`set, key saved: ${secure.store.has(NAME)}`),
      clear: async () => void order.push(`clear, key saved: ${secure.store.has(NAME)}`),
    }
    const s = createAiKeyStore(async () => undefined, mark)
    await s.save('anthropic', DUMMY_KEY)
    await s.remove('anthropic')
    expect(order).toEqual(['set, key saved: false', 'clear, key saved: false'])
  })

  it('no key is saved when the note cannot be written', async () => {
    const s = createAiKeyStore(async () => undefined, { ...noMark, set: async () => Promise.reject(new Error('disk full')) })
    expect(await s.save('anthropic', DUMMY_KEY)).toMatchObject({ code: 'storage_not_ready' })
    expect(secure.store.size).toBe(0)
  })

  it('a key that was not saved leaves no note, and one that was not replaced keeps it', async () => {
    secure.failSet = true
    expect(await marked().save('anthropic', DUMMY_KEY)).toMatchObject({ code: 'storage_not_ready' })
    expect(await noted()).toBe(false)
    secure.failSet = false
    await marked().save('anthropic', DUMMY_KEY)
    secure.failSet = true
    await marked().save('anthropic', `${DUMMY_KEY}-2`)
    expect(await noted()).toBe(true)
  })

  it.each(['failDelete', 'silentDelete', 'failGet'] as const)('stays when the key may still be there (%s)', async (how) => {
    await marked().save('anthropic', DUMMY_KEY)
    secure[how] = true
    expect(await marked().remove('anthropic')).toMatchObject({ code: 'storage_not_ready' })
    expect(await noted()).toBe(true)
  })

  it('is in no backup, and a restore neither brings one nor keeps the one of a key it deletes', async () => {
    await completeOnboarding(createRepos(db), db, { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Mom', role: 'admin', color: '#123456' }] })
    await marked().save('anthropic', DUMMY_KEY)
    const backup = await exportJson(db)
    expect(JSON.stringify(backup)).not.toContain('ai.keySaved')
    await importBackup(db, backup)
    expect([secure.store.has(NAME), await noted()]).toEqual([false, false])
    const forged = structuredClone(backup)
    ;(forged.tables.kv as unknown[]).push({ key: KV_KEYS.aiKeySavedAnthropic, value: '1' })
    await importBackup(db, forged)
    expect(await noted()).toBe(false)
  })

  it('stays after a restore that could not delete the key', async () => {
    await completeOnboarding(createRepos(db), db, { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Mom', role: 'admin', color: '#123456' }] })
    await marked().save('anthropic', DUMMY_KEY)
    const backup = await exportJson(db)
    secure.silentDelete = true
    await importBackup(db, backup)
    expect([secure.store.has(NAME), await noted()]).toEqual([true, true])
  })

  it('goes with Erase all data, for every provider', async () => {
    await marked().save('anthropic', DUMMY_KEY)
    await marked().save('openai', DUMMY_KEY)
    await marked().save(OWN, DUMMY_KEY)
    expect(await providersWithKey(db)).toEqual(['anthropic', 'openai', 'compatible'])
    await eraseAll(db)
    expect(secure.store.size).toBe(0)
    expect(await providersWithKey(db)).toEqual([])
  })
})
