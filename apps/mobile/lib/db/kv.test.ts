import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from './bus'
import { runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'

// The Keychain, as a Map. deleteItemAsync can be made to fail.
const secure = vi.hoisted(() => ({ store: new Map<string, string>(), failDelete: false }))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    if (secure.failDelete) throw new Error('errSecInteractionNotAllowed')
    secure.store.delete(key)
  },
}))

const { KV_KEYS, KV_TABLE, SECURE_KEYS, clearSecureKeys, ensureFreshInstallSecureReset, kvGet, kvRemove, kvSet } =
  await import('./kv')

let db: ReturnType<typeof openNodeDriver>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

const nextTick = () => new Promise<void>((r) => setTimeout(r, 0))

describe('kv', () => {
  it('gets null for a missing key, then set/overwrite/remove', async () => {
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
    await kvSet(db, KV_KEYS.currentMemberId, 'm1')
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe('m1')
    await kvSet(db, KV_KEYS.currentMemberId, 'm2')
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe('m2')
    expect(await db.get(`SELECT count(*) AS n FROM kv WHERE key = 'current_member_id'`)).toEqual({ n: 1 })
    expect(await kvRemove(db, KV_KEYS.currentMemberId)).toBe(true)
    expect(await kvRemove(db, KV_KEYS.currentMemberId)).toBe(false)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
  })

  it('reads the device_id seeded by migration v1', async () => {
    expect(await kvGet(db, KV_KEYS.deviceId)).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('works on a transaction driver and rolls back with it', async () => {
    await db
      .tx(async (t) => {
        await kvSet(t, KV_KEYS.onboardingComplete, '1')
        expect(await kvGet(t, KV_KEYS.onboardingComplete)).toBe('1')
        throw new Error('abort')
      })
      .catch(() => undefined)
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBeNull()
  })

  it('never logs to change_log', async () => {
    await kvSet(db, KV_KEYS.lastBackupAt, '2026-12-05T17:00:00.000Z')
    expect(await db.get(`SELECT count(*) AS n FROM change_log`)).toEqual({ n: 0 })
  })

  it('emits kv on the bus for writes that change something', async () => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await kvSet(db, KV_KEYS.currentMemberId, 'm1')
    await nextTick()
    await kvRemove(db, KV_KEYS.lastBackupAt) // nothing to remove
    await nextTick()
    off()
    expect(seen).toEqual([KV_TABLE])
  })

  it('clearSecureKeys deletes every SECURE_KEYS entry and nothing else', async () => {
    for (const k of Object.values(SECURE_KEYS)) secure.store.set(k, 'old')
    secure.store.set('supabase.session', 'keep')
    await clearSecureKeys()
    expect([...secure.store.keys()]).toEqual(['supabase.session'])
    secure.store.clear()
  })

  it('ensureFreshInstallSecureReset clears a reinstall-inherited PIN once, then never again', async () => {
    secure.store.set(SECURE_KEYS.pinHash, 'old-hash')
    secure.store.set(SECURE_KEYS.pinLockedUntil, '2099-01-01T00:00:00.000Z')
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull() // fresh database
    expect(await ensureFreshInstallSecureReset(db)).toBe(true)
    expect(secure.store.size).toBe(0)
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
    // A PIN set after first run survives later launches.
    secure.store.set(SECURE_KEYS.pinHash, 'new-hash')
    expect(await ensureFreshInstallSecureReset(db)).toBe(false)
    expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('new-hash')
    secure.store.clear()
  })

  it('ensureFreshInstallSecureReset leaves the flag unset when SecureStore fails, so it retries', async () => {
    secure.failDelete = true
    try {
      await expect(ensureFreshInstallSecureReset(db)).rejects.toThrow(/errSec/)
    } finally {
      secure.failDelete = false
    }
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
    expect(await ensureFreshInstallSecureReset(db)).toBe(true)
  })

  it('keeps key names unique and SecureStore-safe', () => {
    const kv = Object.values(KV_KEYS)
    expect(new Set(kv).size).toBe(kv.length)
    const secure = Object.values(SECURE_KEYS)
    expect(new Set(secure).size).toBe(secure.length)
    for (const k of secure) expect(k).toMatch(/^[A-Za-z0-9._-]+$/)
  })
})
