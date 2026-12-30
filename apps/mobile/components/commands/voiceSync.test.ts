/**
 * Household sync after a write by voice (docs/specs/smart-home.md 5.5): the command runtime, the sync runtime, the
 * scheduler, the engine and the transport are the real ones. The phone was started by iOS for a command, without a
 * screen, and the iPad on the wall syncs for itself. iCloud, the queue of Swift, the Keychain and the clock are fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { makePair, putRow, type SimDevice } from '../../lib/sync/testing/device'
import { FakeCloudKit, type FakeCall } from '../../lib/sync/testing/fake-cloudkit'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'
import { SYNC_SHAPE_VERSION } from '../../lib/sync/codec'
import type { ZoneRef } from '../../lib/sync/types'
import type { CommandRequest, CommandsModule } from '../../modules/openslate-commands'

const MARKER = 'openslate.sync_device_marker'

const phoneOs = vi.hoisted(() => ({
  state: 'background',
  listeners: new Set<(s: string) => void>(),
  db: null as unknown,
  cloud: null as unknown,
  keychain: new Map<string, string>(),
  keychainError: null as Error | null,
  keychainReads: 0,
  log: [] as string[],
  filesTouched: 0,
}))
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', Version: '18.2', isPad: false },
  AppState: {
    get currentState() {
      return phoneOs.state
    },
    addEventListener: (_: string, fn: (s: string) => void) => (phoneOs.listeners.add(fn), { remove: () => void phoneOs.listeners.delete(fn) }),
  },
}))
vi.mock('expo-calendar', () => ({ getCalendarPermissionsAsync: async () => ({ status: 'denied', granted: false, canAskAgain: false }) }))
vi.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name === 'OpenSlateHouseholdSync' ? phoneOs.cloud : null) }))
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
  deleteItemAsync: async () => undefined,
  getItemAsync: async (key: string) => {
    if (key === MARKER) phoneOs.keychainReads++
    if (phoneOs.keychainError) throw phoneOs.keychainError
    return phoneOs.keychain.get(key) ?? null
  },
  setItemAsync: async (key: string, value: string) => void phoneOs.keychain.set(key, value),
}))
vi.mock('expo-file-system', () => {
  class Directory {
    constructor() {
      phoneOs.filesTouched++
    }
  }
  return { Directory, File: Directory, Paths: { document: 'documents' } }
})
vi.mock('../../lib/db/client', () => ({ getDb: async () => phoneOs.db }))
vi.mock('../../lib/notifications/run', () => ({ rescheduleNotifications: async () => void phoneOs.log.push('reminders') }))
vi.mock('../../lib/app-info', () => ({ appBuildKey: () => '1' }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const spoken = (n: number, command: Record<string, unknown>) =>
  JSON.stringify({ version: 1, id: id(n), command, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

let ck: FakeCloudKit
let phone: SimDevice
let wall: SimDevice
let zone: ZoneRef
let q: ReturnType<typeof fakeQueue>
let send: (request: CommandRequest) => void
let sync: () => Promise<typeof import('../sync/syncRuntime')>
let limitMs: number
let stop: () => void
/** Calls of the phone that reach iCloud, since the start of the test. */
let from: number
const cloud = (): FakeCall[] => ck.calls.slice(from).filter((c) => c.user === 'parent2')
/** Each cycle begins with one of these. */
const cycles = () => cloud().filter((c) => c.method === 'fetchDatabaseChanges').length

/** Lets everything run that is due now. The clock does not move. */
const settled = async () => {
  // Loading a file takes real time, which is not what is tested here.
  await sync()
  for (let i = 0; i < 60; i++) {
    await vi.advanceTimersByTimeAsync(0)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}
const say = async (n: number, command: Record<string, unknown>, opts?: { saved?: boolean }) => {
  const text = spoken(n, command)
  send({ id: q.intent(id(n), text, opts), kind: 'command', payload: text })
  await settled()
  return q.said.at(-1)?.sentence
}
const add = (n: number, items: string) => say(n, { kind: 'grocery.add', items })
const appState = async (next: string) => {
  phoneOs.state = next
  for (const fn of [...phoneOs.listeners]) fn(next)
  await settled()
}
const texts = async (d: SimDevice) => (await d.all('list_items')).map((r) => String(r.text)).sort()
const status = async () => JSON.parse((await phone.kv('sync.status')) ?? '{}') as { lastError?: string; paused?: string; notice?: string }
/** Holds the first call of this kind until it is let go. `each` sees every call of the phone. */
const holdNext = (method: string, each: () => void = () => undefined) => {
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  let first = true
  ck.onBefore((call) => {
    if (call.user !== 'parent2') return
    each()
    if (!first || call.method !== method) return
    first = false
    return held
  })
  return letGo
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-01T12:00:00Z') })
  ck = new FakeCloudKit()
  const pair = await makePair(ck)
  phone = pair.phone
  wall = pair.ipad
  zone = pair.zone
  Object.assign(phoneOs, { state: 'background', db: phone.db, cloud: fakeNativeModule(ck, 'parent2'), keychainError: null, keychainReads: 0, log: [], filesTouched: 0 })
  phoneOs.listeners.clear()
  phoneOs.keychain.clear()
  phoneOs.keychain.set(MARKER, phone.deviceId)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  // A new process.
  vi.resetModules()
  q = fakeQueue()
  const finish = q.finish.bind(q)
  q.finish = (...args) => (phoneOs.log.push('answer'), finish(...args))
  const module = Object.assign(q, {
    addListener: (_: string, fn: (r: CommandRequest) => void) => ((send = fn), { remove: () => undefined }),
    answer: () => true,
    fail: () => true,
  }) as unknown as CommandsModule
  const commands = await import('../../modules/openslate-commands')
  const runtime = await import('./commandRuntime')
  limitMs = (await import('./voiceSync')).VOICE_SYNC_LIMIT_MS
  sync = () => import('../sync/syncRuntime')
  commands.startCommands(module)
  stop = runtime.startCommandRuntime(module)
  from = ck.calls.length
})
afterEach(async () => {
  stop()
  ;(await sync()).resetHouseholdSyncForTests()
  await settled()
  phone.db.close()
  wall.db.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('spoken to a phone without a screen', () => {
  it('the item is on the wall after its own next sync, and the phone has done one run and nothing else', async () => {
    const taps = vi.spyOn(phoneOs.cloud as { takePendingInvitation(): unknown }, 'takePendingInvitation')
    ck.onBefore((call) => void (call.user === 'parent2' && phoneOs.log.push('iCloud')))
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    expect(cycles()).toBe(1)
    expect(phoneOs.log[0]).toBe('answer')
    expect(phoneOs.log.filter((l) => l === 'answer')).toHaveLength(1)
    expect(q.working.size).toBe(0)
    // No regular timer, no photo, no question about an invitation.
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(cycles()).toBe(1)
    expect(phoneOs.filesTouched).toBe(0)
    expect(taps).not.toHaveBeenCalled()

    await wall.sync()
    expect(await texts(wall)).toEqual(['Eggs', 'Milk'])
    expect(await texts(phone)).toEqual(['Eggs', 'Milk'])
  })

  it('an event: after the answer and the reminders', async () => {
    ck.onBefore((call) => void (call.user === 'parent2' && phoneOs.log.push('iCloud')))
    const event = { kind: 'event.add', title: 'Piano', start: '2026-12-05T15:00' }
    await say(1, event)
    // The question has started nothing.
    expect(phoneOs.log).toEqual(['answer'])
    const { runCommand } = await import('../../lib/commands/run')
    const asked = await runCommand(JSON.parse(spoken(1, event)), { db: async () => phone.db, claim: () => true, isPad: false })
    const token = asked.outcome.kind === 'confirm' ? asked.outcome.token : ''
    phoneOs.log.length = 0
    q.files.length = 0
    await say(1, { ...event, confirmed: token })
    expect(phoneOs.log.slice(0, 3)).toEqual(['answer', 'reminders', 'iCloud'])
    await wall.sync()
    expect((await wall.all('events')).map((e) => e.title)).toEqual(['Piano'])
  })

  it("Siri's answer does not wait for iCloud, and a run that takes too long is given up in time and ends later", async () => {
    const letGo = holdNext('fetchDatabaseChanges')
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    expect(q.working.size).toBe(1)
    await vi.advanceTimersByTimeAsync(limitMs - 1)
    expect(q.working.size).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(q.working.size).toBe(0)
    // The reminders may take 5 seconds before it, and iOS gives about 30.
    expect(limitMs + 5000).toBeLessThan(30_000)
    // The app was suspended here. It runs again, and so does the run.
    letGo()
    await settled()
    await wall.sync()
    expect(await texts(wall)).toEqual(['Eggs', 'Milk'])
  })
})

describe('nothing is started', () => {
  const nothing = () => {
    expect(cloud()).toEqual([])
    expect(phoneOs.keychainReads).toBe(0)
    expect(q.working.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  }

  it('by a question, a command that is not understood, and one that was done before', async () => {
    expect(await say(1, { kind: 'grocery.read' }, { saved: false })).toContain('milk')
    await say(2, { kind: 'grocery.add', items: '' })
    await say(3, { kind: 'no.such.thing' })
    nothing()
    await add(4, 'eggs')
    expect(cycles()).toBe(1)
    q.put(id(4), spoken(4, { kind: 'grocery.add', items: 'eggs' }))
    expect(await add(4, 'eggs')).toBe('That was already done.')
    expect(cycles()).toBe(1)
  })

  it('by a command that has to wait, because a backup runs or Siri has given up', async () => {
    const busy = await import('../../lib/backup/busy')
    busy.tryStartBackupJob('backup')
    expect(await add(1, 'eggs')).toContain('I saved that.')
    nothing()
    busy.endBackupJob('backup')
    q.clear([id(1)])
    q.claim = () => false
    await add(2, 'bread')
    nothing()
  })

  it('with household sharing off: the module for iCloud is not even asked whether it is set up', async () => {
    await phone.db.run(`UPDATE kv SET value = '0' WHERE key = 'sync.enabled'`)
    const asked = vi.spyOn(phoneOs.cloud as { isConfigured(): boolean }, 'isConfigured')
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    expect(asked).not.toHaveBeenCalled()
    nothing()
  })

  it.each([
    ['no module', null],
    ['a module that is not set up', { isConfigured: () => false }],
  ])('in a build without it (%s), also when the database says that sync was on', async (_, module) => {
    phoneOs.cloud = module
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    nothing()
    expect((await sync()).householdSyncRuntime()).toBeNull()
  })

  it.each([
    ['gives none', () => 0],
    ['fails', () => {
      throw new Error('gone')
    }],
  ])('when iOS %s of its time for the background', async (_, beginWork) => {
    q.beginWork = beginWork
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    nothing()
  })
})

describe('several commands', () => {
  it('said during a run are sent by one more run after it, never by two at once', async () => {
    let now = 0
    let most = 0
    ck.onAfter((call) => void (call.user === 'parent2' && now--))
    const letGo = holdNext('fetchChanges', () => (most = Math.max(most, ++now)))
    await add(1, 'eggs')
    await add(2, 'bread')
    await add(3, 'tea')
    expect(q.said.map((s) => s.sentence)).toEqual(['Added eggs to Groceries.', 'Added bread to Groceries.', 'Added tea to Groceries.'])
    expect(cycles()).toBe(1)
    letGo()
    await settled()
    expect(cycles()).toBe(2)
    expect(most).toBe(1)
    expect(q.working.size).toBe(0)
    await wall.sync()
    expect(await texts(wall)).toEqual(['Bread', 'Eggs', 'Milk', 'Tea'])
  })

  it('that waited in the queue are sent too', async () => {
    q.put(id(1), spoken(1, { kind: 'grocery.add', items: 'eggs' }))
    await add(2, 'bread')
    await wall.sync()
    expect(await texts(wall)).toEqual(['Bread', 'Eggs', 'Milk'])
    expect(q.working.size).toBe(0)
  })
})

describe('the screen', () => {
  it('comes during the run: the normal schedule begins after it, with one timer, and the runtime is the same', async () => {
    const letGo = holdNext('fetchDatabaseChanges')
    await add(1, 'eggs')
    const { householdSyncRuntime, startHouseholdSync } = await sync()
    const runtime = householdSyncRuntime()
    expect(runtime).not.toBeNull()
    await appState('active')
    expect(await startHouseholdSync()).toBe(runtime)
    expect(cycles()).toBe(1)
    letGo()
    await settled()
    // The return to the screen wants a run of its own, as always. It follows, with the photos.
    expect(cycles()).toBe(2)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(cycles()).toBe(2)
    await vi.advanceTimersByTimeAsync(1000)
    await settled()
    expect(cycles()).toBe(3)
    await appState('background')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(cycles()).toBe(3)
  })

  it('is there: the write is sent by the normal run 3 seconds later, once', async () => {
    await (await sync()).startHouseholdSync()
    await appState('active')
    const before = cycles()
    await add(1, 'eggs')
    // Siri over the app.
    await appState('inactive')
    expect(cycles()).toBe(before)
    await vi.advanceTimersByTimeAsync(3000)
    await settled()
    expect(cycles()).toBe(before + 1)
    await vi.advanceTimersByTimeAsync(20_000)
    await appState('background')
    expect(cycles()).toBe(before + 1)
  })

  it('goes dark right after the command: the run comes at once instead', async () => {
    await (await sync()).startHouseholdSync()
    await appState('active')
    const before = cycles()
    await add(1, 'eggs')
    await vi.advanceTimersByTimeAsync(1000)
    await appState('background')
    expect(cycles()).toBe(before + 1)
    expect(q.working.size).toBe(0)
    await wall.sync()
    expect(await texts(wall)).toEqual(['Eggs', 'Milk'])
  })
})

describe('the checks before iCloud', () => {
  it('a copied device: found out first, sync goes off, and no call is made', async () => {
    phoneOs.keychain.set(MARKER, 'the other phone')
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    expect(cloud()).toEqual([])
    expect(await phone.kv('sync.enabled')).not.toBe('1')
    expect((await status()).notice).toBe('device_copied')
    expect(await texts(phone)).toEqual(['Eggs', 'Milk'])
  })

  it('the Keychain cannot be read: no call, no change of the device, and the next normal run sends the item', async () => {
    phoneOs.keychainError = new Error('User interaction is not allowed.')
    expect(await add(1, 'eggs')).toBe('Added eggs to Groceries.')
    expect(cloud()).toEqual([])
    expect(q.working.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(await phone.kv('device_id')).toBe(phone.deviceId)
    expect(await phone.kv('sync.enabled')).toBe('1')
    phoneOs.keychainError = null
    await appState('active')
    expect((await status()).lastError ?? null).toBeNull()
    await wall.sync()
    expect(await texts(wall)).toEqual(['Eggs', 'Milk'])
  })

  it('another Apple Account: the run pauses with its first call and sends nothing', async () => {
    ck.inject({ method: 'fetchDatabaseChanges', code: 'accountChanged', user: 'parent2' })
    await add(1, 'eggs')
    expect(cloud().map((c) => c.method)).toEqual(['fetchDatabaseChanges'])
    expect((await status()).paused).toBe('account_changed')
  })

  it('a newer version has written to the household: the run pauses again each time and sends nothing', async () => {
    putRow(ck, zone, 'lists', { id: 'new', household_id: 'h1', name: 'New' }, '2026-12-01T11:00:00.000Z~x', SYNC_SHAPE_VERSION + 1)
    await add(1, 'eggs')
    await add(2, 'bread')
    expect(cycles()).toBe(2)
    expect((await status()).paused).toBe('newer_shape')
    expect(cloud().filter((c) => c.method === 'modifyAtomic')).toEqual([])
  })

  it('iCloud has asked the app to wait: no call', async () => {
    await phone.db.run(`INSERT INTO kv (key, value) VALUES ('sync.status', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [JSON.stringify({ retryAt: new Date(Date.now() + 60_000).toISOString() })])
    await add(1, 'eggs')
    expect(cloud()).toEqual([])
    expect(q.working.size).toBe(0)
  })
})
