import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from './bus'
import { runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'

// The Keychain, as a Map. deleteItemAsync can be made to fail.
// iOS deleteItemAsync ignores SecItemDelete's result, so `silentDeleteFailure`
// models a delete that resolves without removing anything.
const secure = vi.hoisted(() => ({
  store: new Map<string, string>(),
  failDelete: false,
  silentDeleteFailure: false,
  failGet: false,
}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    if (secure.failDelete) throw new Error('errSecInteractionNotAllowed')
    if (!secure.silentDeleteFailure) secure.store.delete(key)
  },
  getItemAsync: async (key: string) => {
    if (secure.failGet) throw new Error('errSecInteractionNotAllowed')
    return secure.store.get(key) ?? null
  },
}))

const { KV_KEYS, KV_TABLE, SECURE_KEYS, assertSecureReady, clearSecureKeys, ensureFreshInstallSecureReset, kvGet, kvGetAll, kvRemove, kvSet, kvSetQuietly } =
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

  it('kvSetQuietly writes the same and says whether it changed, without an emit', async () => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    expect(await kvSetQuietly(db, KV_KEYS.commandsApplied, '["a"]')).toBe(true)
    expect(await kvSetQuietly(db, KV_KEYS.commandsApplied, '["a"]')).toBe(false)
    await nextTick()
    off()
    expect(await kvGet(db, KV_KEYS.commandsApplied)).toBe('["a"]')
    expect(seen).toEqual([])
  })

  it('emits nothing when kvSet writes the value already stored', async () => {
    await kvSet(db, KV_KEYS.currentMemberId, 'm1')
    await nextTick()
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await kvSet(db, KV_KEYS.currentMemberId, 'm1') // unchanged
    await nextTick()
    expect(seen).toEqual([])
    await kvSet(db, KV_KEYS.currentMemberId, 'm2') // changed
    await nextTick()
    await kvSet(db, KV_KEYS.currentMemberId, 'm2') // unchanged again
    await nextTick()
    off()
    expect(seen).toEqual([KV_TABLE])
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe('m2')
  })

  it('clearSecureKeys deletes every SECURE_KEYS entry and nothing else', async () => {
    for (const k of Object.values(SECURE_KEYS)) secure.store.set(k, 'old')
    secure.store.set('unrelated.key', 'keep')
    await clearSecureKeys()
    expect([...secure.store.keys()]).toEqual(['unrelated.key'])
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

  it('ensureFreshInstallSecureReset does not throw or set the flag when SecureStore rejects, and retries later', async () => {
    secure.store.set(SECURE_KEYS.pinHash, 'old-hash')
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    secure.failDelete = true
    try {
      await expect(ensureFreshInstallSecureReset(db)).resolves.toBe(false)
    } finally {
      secure.failDelete = false
    }
    expect(err).toHaveBeenCalled()
    err.mockRestore()
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
    expect(await ensureFreshInstallSecureReset(db)).toBe(true)
    expect(secure.store.size).toBe(0)
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
  })

  it('ensureFreshInstallSecureReset does not throw when the verification read fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    secure.failGet = true
    try {
      await expect(ensureFreshInstallSecureReset(db)).resolves.toBe(false)
    } finally {
      secure.failGet = false
      err.mockRestore()
    }
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
    expect(await ensureFreshInstallSecureReset(db)).toBe(true)
  })

  it('ensureFreshInstallSecureReset verifies the delete: a silently ignored delete leaves the flag unset', async () => {
    for (const k of Object.values(SECURE_KEYS)) secure.store.set(k, 'old')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    secure.silentDeleteFailure = true
    try {
      expect(await ensureFreshInstallSecureReset(db)).toBe(false)
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
      expect(secure.store.size).toBe(Object.keys(SECURE_KEYS).length)
    } finally {
      secure.silentDeleteFailure = false
      warn.mockRestore()
    }
    // Next launch the Keychain cooperates: reset completes and the flag is set.
    expect(await ensureFreshInstallSecureReset(db)).toBe(true)
    expect(secure.store.size).toBe(0)
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
  })

  it('ensureFreshInstallSecureReset leaves the flag unset when even one key survives', async () => {
    secure.store.set(SECURE_KEYS.pinLockedUntil, '2099-01-01T00:00:00.000Z')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    secure.silentDeleteFailure = true
    try {
      expect(await ensureFreshInstallSecureReset(db)).toBe(false)
    } finally {
      secure.silentDeleteFailure = false
      warn.mockRestore()
    }
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
    secure.store.clear()
  })

  describe('PIN race: failed reset, PIN set, next launch', () => {
    // What lib/pin.ts must do: gate every PIN write on assertSecureReady.
    const setPin = async (hash: string) => {
      await assertSecureReady(db)
      secure.store.set(SECURE_KEYS.pinHash, hash)
    }
    const quiet = () => [
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
    ]

    it('a locked-Keychain launch cannot be followed by a PIN write that the next reset deletes', async () => {
      const spies = quiet()
      secure.store.set(SECURE_KEYS.pinHash, 'stale-hash')
      secure.failDelete = true
      try {
        expect(await ensureFreshInstallSecureReset(db)).toBe(false) // launch 1: locked
        await expect(setPin('new-hash')).rejects.toThrow(/Secure storage is not ready/)
        expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('stale-hash') // nothing was written
      } finally {
        secure.failDelete = false
        spies.forEach((s) => s.mockRestore())
      }
      // Launch 2: the Keychain works. The reset clears the stale PIN first, then a PIN may be set.
      await setPin('new-hash')
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('new-hash')
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
      // Launch 3 never touches it again.
      expect(await ensureFreshInstallSecureReset(db)).toBe(false)
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('new-hash')
      secure.store.clear()
    })

    it('never deletes a PIN written after onboarding, even if a buggy writer skipped assertSecureReady', async () => {
      const spies = quiet()
      secure.failDelete = true
      try {
        expect(await ensureFreshInstallSecureReset(db)).toBe(false) // launch 1: locked, flag unset
      } finally {
        secure.failDelete = false
      }
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      secure.store.set(SECURE_KEYS.pinHash, 'user-pin') // written without the gate
      expect(await ensureFreshInstallSecureReset(db)).toBe(false) // launch 2
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('user-pin')
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBeNull()
      await expect(assertSecureReady(db)).rejects.toThrow(/not ready/)
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('user-pin')
      spies.forEach((s) => s.mockRestore())
      secure.store.clear()
    })

    it('Kroger keys in an install that is in use do not wedge the reset, so PIN and Kroger writes work again', async () => {
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      secure.store.set(SECURE_KEYS.krogerClientId, 'id')
      secure.store.set(SECURE_KEYS.krogerClientSecret, 'secret')
      secure.store.set(SECURE_KEYS.krogerRefreshToken, 'rt')
      secure.store.set(SECURE_KEYS.krogerTokenIssuer, '{"mode":"project","clientId":"p"}')
      await expect(assertSecureReady(db)).resolves.toBeUndefined()
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
      // The user's own sign-in is kept.
      expect(secure.store.get(SECURE_KEYS.krogerRefreshToken)).toBe('rt')
      secure.store.clear()
    })

    it('a PIN key in an install that is in use still blocks the reset, even with Kroger keys present', async () => {
      const spies = quiet()
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      secure.store.set(SECURE_KEYS.krogerClientId, 'id')
      secure.store.set(SECURE_KEYS.pinHash, 'user-pin')
      await expect(assertSecureReady(db)).rejects.toThrow(/not ready/)
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('user-pin')
      spies.forEach((s) => s.mockRestore())
      secure.store.clear()
    })

    it('after onboarding with an empty Keychain, the reset only sets the flag', async () => {
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      expect(await ensureFreshInstallSecureReset(db)).toBe(true)
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
      await expect(assertSecureReady(db)).resolves.toBeUndefined()
    })
  })

  it('assertSecureReady resolves when the flag is set and when a first reset succeeds', async () => {
    await expect(assertSecureReady(db)).resolves.toBeUndefined() // fresh db: runs the reset
    expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
    secure.failDelete = true // already done: the Keychain is not consulted again
    try {
      await expect(assertSecureReady(db)).resolves.toBeUndefined()
    } finally {
      secure.failDelete = false
    }
  })

  describe('secure_reset_pending (restore / erase-all)', () => {
    const quiet = () => [
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
    ]

    it('wipes the Keychain even after onboarding and with secure_reset_done set, then clears the flag', async () => {
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      await kvSet(db, KV_KEYS.secureResetDone, '1')
      await kvSet(db, KV_KEYS.secureResetPending, '1')
      for (const k of Object.values(SECURE_KEYS)) secure.store.set(k, 'old')
      expect(await ensureFreshInstallSecureReset(db)).toBe(true)
      expect(secure.store.size).toBe(0)
      expect(await kvGet(db, KV_KEYS.secureResetPending)).toBeNull()
      expect(await kvGet(db, KV_KEYS.secureResetDone)).toBe('1')
      // Afterwards back to normal: a PIN set later is never touched.
      secure.store.set(SECURE_KEYS.pinHash, 'new')
      expect(await ensureFreshInstallSecureReset(db)).toBe(false)
      expect(secure.store.get(SECURE_KEYS.pinHash)).toBe('new')
    })

    it('a failed wipe keeps the flag; assertSecureReady refuses PIN writes until a retry succeeds', async () => {
      const spies = quiet()
      await kvSet(db, KV_KEYS.onboardingComplete, '1')
      await kvSet(db, KV_KEYS.secureResetDone, '1')
      await kvSet(db, KV_KEYS.secureResetPending, '1')
      secure.store.set(SECURE_KEYS.pinHash, 'old')
      secure.silentDeleteFailure = true
      try {
        expect(await ensureFreshInstallSecureReset(db)).toBe(false)
        expect(await kvGet(db, KV_KEYS.secureResetPending)).toBe('1')
        await expect(assertSecureReady(db)).rejects.toThrow(/not ready/)
      } finally {
        secure.silentDeleteFailure = false
        spies.forEach((s) => s.mockRestore())
      }
      await expect(assertSecureReady(db)).resolves.toBeUndefined()
      expect(secure.store.has(SECURE_KEYS.pinHash)).toBe(false)
      expect(await kvGet(db, KV_KEYS.secureResetPending)).toBeNull()
    })
  })

  it('kvGetAll reads several values in one statement and leaves out what is not stored', async () => {
    await kvSet(db, KV_KEYS.deviceMode, 'shared')
    await kvSet(db, KV_KEYS.todayNotice, '')
    const all = vi.spyOn(db, 'all')
    expect(await kvGetAll(db, [KV_KEYS.deviceMode, KV_KEYS.todayNotice, KV_KEYS.todayDevice])).toEqual({ [KV_KEYS.deviceMode]: 'shared', [KV_KEYS.todayNotice]: '' })
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('keeps key names unique and SecureStore-safe', () => {
    const kv = Object.values(KV_KEYS)
    expect(new Set(kv).size).toBe(kv.length)
    const secure = Object.values(SECURE_KEYS)
    expect(new Set(secure).size).toBe(secure.length)
    for (const k of secure) expect(k).toMatch(/^[A-Za-z0-9._-]+$/)
  })
})
