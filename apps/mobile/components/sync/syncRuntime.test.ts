/**
 * The platform binding of household sync (components/sync/syncRuntime.ts; issue
 * #279): a build without OPENSLATE_ICLOUD_SYNC=1 behaves exactly as before (no
 * database access, no Keychain item, no listener, no CloudKit call, no Household
 * sharing row), and with the flag but sync off, the real runtime over the real
 * CloudKit transport calls nothing but isConfigured (16.2, the sync-off spy test).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from '../../lib/db/driver'

const state = vi.hoisted(() => ({
  native: null as unknown,
  db: null as unknown,
  appListeners: [] as ((s: string) => void)[],
  secure: new Map<string, string>(),
}))

const AppState = vi.hoisted(() => ({
  currentState: 'active',
  addEventListener: vi.fn((_event: string, fn: (s: string) => void) => {
    state.appListeners.push(fn)
    return { remove: () => void (state.appListeners = state.appListeners.filter((f) => f !== fn)) }
  }),
}))
const secureStore = vi.hoisted(() => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
  getItemAsync: vi.fn(async (key: string) => state.secure.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void state.secure.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void state.secure.delete(key)),
}))
const getDb = vi.hoisted(() => vi.fn(async () => state.db))
/** Every file the binding looked at (phase 5): none while sync is off. */
const fileSystem = vi.hoisted(() => {
  const touched: string[] = []
  class Directory {
    constructor(...parts: unknown[]) {
      touched.push(`dir:${parts.map(String).join('/')}`)
    }
  }
  class File {
    constructor(...parts: unknown[]) {
      touched.push(`file:${parts.map(String).join('/')}`)
    }
    get exists() {
      return false
    }
  }
  return { touched, module: { Directory, File, Paths: { document: 'documents' } } }
})

vi.mock('react-native', () => ({ AppState, Platform: { OS: 'ios', Version: '18.2' } }))
vi.mock('expo-secure-store', () => secureStore)
vi.mock('expo-file-system', () => fileSystem.module)
vi.mock('expo', () => ({ requireOptionalNativeModule: () => state.native }))
vi.mock('../../lib/db/client', () => ({ getDb }))
// What the command layer brings with it: no part of household sync.
vi.mock('expo-calendar', () => ({}))
vi.mock('../../lib/notifications/run', () => ({ rescheduleNotifications: async () => undefined }))
vi.mock('../../lib/app-info', () => ({ appBuildKey: () => '1.0.0 (7)' }))

const { openNodeDriver } = await import('../../lib/db/testing/node-driver')
const { MIGRATIONS, runMigrations } = await import('../../lib/db/migrations')

/** Fresh copies of the binding, the flags and the bus: the module wrapper caches the native module it found. */
async function load() {
  vi.resetModules()
  const presentation = (await import('../../lib/screensaver/presented')).presentation
  // Whether anything listens to the screensaver coming and going (#330 N3): only a build with sync.
  const subscribeOverlay = vi.spyOn(presentation, 'subscribeOverlay')
  return {
    runtimeModule: await import('./syncRuntime'),
    householdSyncFlags: (await import('./syncStore')).householdSyncFlags,
    emit: (await import('../../lib/db/bus')).emit,
    presentation,
    subscribeOverlay,
  }
}
let loaded: Awaited<ReturnType<typeof load>> | null = null

const METHODS = [
  'isConfigured',
  'accountStatus',
  'findZones',
  'createZone',
  'deleteZone',
  'fetchDatabaseChanges',
  'fetchZoneChanges',
  'modifyAtomic',
  'fetchMeta',
  'createMeta',
  'saveMeta',
  // Phase 4 (#280): sharing and invitations.
  'ensureShare',
  'resetPublicPermission',
  'presentShareSheet',
  'participants',
  'removeParticipant',
  'stopSharing',
  'takePendingInvitation',
  'fetchInvitation',
  'acceptInvitation',
  'leaveShare',
  'qrCodePng',
  // Phase 5 (#281): photos and pictures.
  'saveFile',
  'downloadFile',
] as const

/** A native module whose every method is a spy; only isConfigured answers, and the invitation slot is empty. */
function spyModule(configured: boolean) {
  const calls: string[] = []
  const mod: Record<string, unknown> = {}
  for (const m of METHODS) {
    mod[m] = vi.fn((..._args: unknown[]) => {
      calls.push(m)
      if (m === 'isConfigured') return configured
      // The pending-invitation slot is memory in the module, not a CloudKit call (section 5).
      if (m === 'takePendingInvitation') return Promise.resolve({ value: null })
      return Promise.resolve({ error: { code: 'internalError', message: 'not expected in this test' } })
    })
  }
  const listeners: string[] = []
  mod.addListener = vi.fn((event: string) => {
    listeners.push(event)
    return { remove: () => void listeners.splice(listeners.indexOf(event), 1) }
  })
  return { mod, calls, listeners }
}

/** The module calls that reach CloudKit: everything but isConfigured and the invitation slot. */
const cloudCalls = (calls: string[]) => calls.filter((m) => m !== 'isConfigured' && m !== 'takePendingInvitation')

async function freshDb(): Promise<Driver & { close(): void }> {
  const db = openNodeDriver()
  await runMigrations(db, MIGRATIONS)
  return db
}

const kvDump = (db: Driver) => db.all<{ key: string; value: string | null }>('SELECT key, value FROM kv ORDER BY key')

beforeEach(() => {
  state.secure.clear()
  state.appListeners = []
  AppState.addEventListener.mockClear()
  secureStore.getItemAsync.mockClear()
  secureStore.setItemAsync.mockClear()
  secureStore.deleteItemAsync.mockClear()
  getDb.mockClear()
  fileSystem.touched.length = 0
})

afterEach(() => {
  loaded?.runtimeModule.resetHouseholdSyncForTests()
  loaded = null
  vi.useRealTimers()
})

describe('a build without household sync behaves exactly as before', () => {
  it.each([
    ['no native module (Expo Go, Android, the web)', null],
    ['the module, but built without OPENSLATE_ICLOUD_SYNC=1', 'unconfigured'],
  ] as const)('%s: nothing is read, written, listened to or called', async (_name, kind) => {
    const spy = spyModule(false)
    state.native = kind === null ? null : spy.mod
    const db = await freshDb()
    state.db = db
    const before = await kvDump(db)
    loaded = await load()
    const { runtimeModule, householdSyncFlags, emit } = loaded

    expect(await runtimeModule.startHouseholdSync()).toBeNull()
    expect(runtimeModule.householdSyncRuntime()).toBeNull()
    emit('list_items')
    await new Promise((r) => setTimeout(r, 0))

    expect(getDb).not.toHaveBeenCalled()
    expect(secureStore.getItemAsync).not.toHaveBeenCalled()
    expect(secureStore.setItemAsync).not.toHaveBeenCalled()
    expect(AppState.addEventListener).not.toHaveBeenCalled()
    expect(await kvDump(db)).toEqual(before)
    expect(spy.calls.filter((m) => m !== 'isConfigured')).toEqual([])
    // Phase 5: no photo or picture file is looked at.
    expect(fileSystem.touched).toEqual([])
    // Phase 4: no invitation slot read and no event listener either.
    expect(spy.mod.addListener).not.toHaveBeenCalled()
    // #330 N3: nothing listens to the screensaver either.
    expect(loaded.subscribeOverlay).not.toHaveBeenCalled()
    expect(runtimeModule.householdSyncRuntime()).toBeNull()
    // No Household sharing row, no picture placeholder, no restore note: the flags stay off.
    expect(householdSyncFlags.get()).toEqual({ available: false, enabled: false })
  })
})

describe('a build with household sync, sync off', () => {
  it('app start, foreground, local writes and ten minutes of timers make no CloudKit call (the real runtime and transport)', async () => {
    vi.useFakeTimers()
    const spy = spyModule(true)
    state.native = spy.mod
    const db = await freshDb()
    state.db = db
    const deviceId = (await db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'device_id'`))!.value
    loaded = await load()
    const { runtimeModule, householdSyncFlags, emit } = loaded

    const rt = await runtimeModule.startHouseholdSync()
    expect(rt).not.toBeNull()
    expect(householdSyncFlags.get()).toEqual({ available: true, enabled: false })
    // No marker yet: the database gets a device_id of its own, and the marker names it, saved this device only.
    const newId = (await db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'device_id'`))!.value
    expect(newId).not.toBe(deviceId)
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(runtimeModule.SYNC_DEVICE_MARKER_KEY, newId, {
      keychainAccessible: secureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    })

    for (const fn of state.appListeners) fn('background')
    for (const fn of state.appListeners) fn('active')
    emit('list_items')
    emit('tasks')
    // Phase 5: a photo and a reward picture added while sync is off share nothing.
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    await db.exec(`INSERT INTO media (id, household_id, file_name) VALUES ('x1', 'h1', 'x1.jpg')`)
    await db.exec(`INSERT INTO rewards (id, household_id, title, star_cost, image_url) VALUES ('rw1', 'h1', 'Park', 3, 'file:rw1.jpg')`)
    emit('media')
    emit('rewards')
    // The screensaver comes and goes (#330 N3: the runtime listens to it now).
    expect(loaded.subscribeOverlay).toHaveBeenCalledTimes(1)
    loaded.presentation.overlayShown()
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    loaded.presentation.overlayHidden()
    loaded.presentation.overlayDismissed()
    expect(loaded.presentation.isOverlayActive()).toBe(true)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(loaded.presentation.isOverlayActive()).toBe(false)
    expect(await rt!.syncNow()).toBeNull()

    expect(cloudCalls(spy.calls)).toEqual([])
    expect(spy.calls).not.toContain('saveFile')
    expect(spy.calls).not.toContain('downloadFile')
    expect(fileSystem.touched).toEqual([])
    expect(await db.all('SELECT * FROM sync_files')).toEqual([])
    // The invitation slot is read at start and on the return to the foreground (section 5), and the
    // module's event is listened to, so an invitation reaches a device whose sync is off.
    expect(spy.calls.filter((m) => m === 'takePendingInvitation').length).toBeGreaterThanOrEqual(2)
    expect(spy.listeners).toEqual(['onInvitation'])
    expect((await rt!.view()).enabled).toBe(false)
    // Nothing of sync's own was written: no sync.* key.
    expect((await kvDump(db)).filter((r) => r.key.startsWith('sync.'))).toEqual([])
  })
})

describe('a start that failed (#561)', () => {
  it('without a screen, does not leave the screen that comes later without sync', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    state.native = spyModule(true).mod
    state.db = await freshDb()
    loaded = await load()
    getDb.mockRejectedValueOnce(new Error('unable to open database file'))
    await loaded.runtimeModule.syncAfterVoiceWrite()
    expect(loaded.runtimeModule.householdSyncRuntime()).toBeNull()
    expect(await loaded.runtimeModule.startHouseholdSync()).not.toBeNull()
    vi.mocked(console.error).mockRestore()
  })
})

describe('a build with household sync: what counts as a return to the foreground (#341 N2)', () => {
  it("only 'active' after the background (through 'inactive' or not); 'inactive' and back (Face ID, Control Center) is not one", async () => {
    const spy = spyModule(true)
    state.native = spy.mod
    state.db = await freshDb()
    loaded = await load()
    await loaded.runtimeModule.startHouseholdSync()
    // The invitation slot is read on every return to the foreground (section 5): it counts them here.
    const takes = () => spy.calls.filter((m) => m === 'takePendingInvitation').length
    const send = (s: string) => {
      for (const fn of state.appListeners) fn(s)
    }
    const settle = () => new Promise((r) => setTimeout(r, 0))
    await settle()
    const start = takes()
    send('inactive')
    send('active')
    send('inactive')
    send('active')
    await settle()
    expect(takes()).toBe(start)
    send('inactive')
    send('background')
    send('inactive')
    send('active')
    await settle()
    expect(takes()).toBe(start + 1)
    send('background')
    send('active')
    send('active')
    await settle()
    expect(takes()).toBe(start + 2)
    expect(cloudCalls(spy.calls)).toEqual([])
  })
})

describe('a build with household sync: a tapped invitation reaches the join sheet (phase 4)', () => {
  it("the module's event wakes the runtime, which takes the invitation from the slot and offers it to the sheet; nothing is accepted", async () => {
    const spy = spyModule(true)
    const invitation = { id: 'i1', title: 'Home', ownerName: 'Alex', url: 'https://www.icloud.com/share/x', zoneName: 'household', zoneOwner: '_o', isOwner: false }
    let held: typeof invitation | null = null
    spy.mod.takePendingInvitation = vi.fn(async () => {
      spy.calls.push('takePendingInvitation')
      const v = held
      held = null
      return { value: v }
    })
    let wake: () => void = () => undefined
    spy.mod.addListener = vi.fn((_e: string, fn: () => void) => {
      wake = fn
      return { remove: () => undefined }
    })
    state.native = spy.mod
    state.db = await freshDb()
    loaded = await load()
    const join = (await import('./syncStore')).householdJoin
    await loaded.runtimeModule.startHouseholdSync()
    expect(join.get()).toEqual({ invitation: null, open: false, paste: false })
    held = invitation
    wake()
    await new Promise((r) => setTimeout(r, 0))
    await new Promise((r) => setTimeout(r, 0))
    expect(join.get()).toEqual({
      invitation: { id: 'i1', title: 'Home', ownerName: 'Alex', url: 'https://www.icloud.com/share/x', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false },
      open: true,
      paste: false,
    })
    expect(cloudCalls(spy.calls)).toEqual([])
    // Cancel in the sheet: the runtime forgets it and so does the sheet's state.
    loaded.runtimeModule.householdSyncRuntime()!.dismissInvitation()
    expect(join.get().invitation).toBeNull()
  })
})
