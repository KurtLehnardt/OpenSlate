/**
 * The household sync runtime (lib/sync/runtime.ts; docs/specs/household-sync.md
 * 8.8, 16.2; issue #279): sync off means no call through the real runtime, the
 * first upload and its resume, the stopped-upload and re-enable choices, the
 * same-Apple-ID join, responseLost treated as networkUnavailable, erase pushing
 * nothing, and the copied-device check (F12), all against FakeCloudKit.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBus } from '../db/bus'
import { openNodeDriver } from '../db/testing/node-driver'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, ownerZone, seedHousehold, SimDevice } from './testing/device'
import { checkDeviceCopy, createSyncRuntime, type DeviceMarker, type SyncRuntime } from './runtime'
import { FOREGROUND_INTERVAL_MS, DIMMED_INTERVAL_MS, LOCAL_WRITE_DELAY_MS } from './scheduler'
import { errorText, WAITING_FOR_CONNECTION } from './sharing-copy'
import { STALE_UPLOAD_MS } from './engine'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { eraseAll } = await import('../db/backup')

/** Let the bus flush (setTimeout 0) and pending promise chains run. */
const settle = async (rounds = 5) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0))
}

interface Timers {
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (h: unknown) => void
  /** The delays of the timers waiting now. */
  pending(): number[]
  /** Fire every waiting timer once, then let the runs finish. */
  fire(): Promise<void>
}

function fakeTimers(): Timers {
  let seq = 0
  const timers = new Map<number, { fn: () => void; ms: number }>()
  return {
    setTimer: (fn, ms) => {
      timers.set(++seq, { fn, ms })
      return seq
    },
    clearTimer: (h) => void timers.delete(h as number),
    pending: () => [...timers.values()].map((t) => t.ms),
    fire: async () => {
      const due = [...timers.values()]
      timers.clear()
      for (const t of due) t.fn()
      await settle()
    },
  }
}

function fakeAppState(active: boolean) {
  const listeners = new Set<(active: boolean) => void>()
  let now = active
  return {
    isActive: () => now,
    subscribe(fn: (active: boolean) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    set(next: boolean) {
      now = next
      for (const fn of [...listeners]) fn(next)
    },
    listenerCount: () => listeners.size,
  }
}

/** A Keychain marker in memory; null: this device's Keychain has none. */
function memoryMarker(value: string | null): DeviceMarker & { value: string | null; failWrites: boolean } {
  const m = {
    value,
    failWrites: false,
    read: async () => m.value,
    write: async (v: string) => {
      if (m.failWrites) throw new Error('the Keychain is locked')
      m.value = v
    },
  }
  return m
}

interface Harness {
  rt: SyncRuntime
  timers: Timers
  app: ReturnType<typeof fakeAppState>
  bus: ReturnType<typeof createBus>
  marker: ReturnType<typeof memoryMarker>
  errors: unknown[]
  flags: { blocked: boolean; dimmed: boolean }
  /** Set the screensaver state and tell the runtime, as the presentation gate does. */
  dim(dimmed: boolean): void
}

const runtimes: SyncRuntime[] = []
afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.stop()
})

function harness(
  ck: FakeCloudKit,
  d: SimDevice,
  opts: { marker?: string | null; active?: boolean; engine?: { batchSize?: number }; waitingCommands?: { ids(): readonly string[]; clear(ids: readonly string[]): boolean } } = {}
): Harness {
  const timers = fakeTimers()
  const app = fakeAppState(opts.active ?? true)
  const bus = createBus()
  const marker = memoryMarker(opts.marker === undefined ? d.deviceId : opts.marker)
  const errors: unknown[] = []
  const flags = { blocked: false, dimmed: false }
  const dimListeners = new Set<() => void>()
  const rt = createSyncRuntime({
    db: d.db,
    transport: (scope) => ck.transport(d.user, scope),
    marker,
    build: d.build,
    osVersion: d.osVersion,
    appState: app,
    bus,
    emit: bus.emit,
    emitAll: bus.emitAll,
    isBlocked: () => flags.blocked,
    isDimmed: () => flags.dimmed,
    subscribeDimmed: (fn) => {
      dimListeners.add(fn)
      return () => void dimListeners.delete(fn)
    },
    now: () => new Date(d.clock),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onError: (err) => errors.push(err),
    engine: opts.engine,
    waitingCommands: opts.waitingCommands,
  })
  runtimes.push(rt)
  const dim = (dimmed: boolean) => {
    flags.dimmed = dimmed
    for (const fn of [...dimListeners]) fn()
  }
  return { rt, timers, app, bus, marker, errors, flags, dim }
}

const callsOf = (ck: FakeCloudKit, user: string, from = 0) => ck.calls.slice(from).filter((c) => c.user === user)

/** Turn on through the runtime and wait for the upload the scheduler runs. */
async function turnOnAndUpload(h: Harness) {
  const r = await h.rt.turnOn()
  expect(r.kind).toBe('uploading')
  await h.rt.syncNow()
  await settle()
  return r
}

async function owner(ck: FakeCloudKit, name = 'ipad', start?: string) {
  const d = await makeDevice(ck, { name, user: 'owner', scope: 'private', ...(start ? { start } : {}) })
  await seedHousehold(d)
  return d
}

describe('sync off: no call through the real runtime (16.2, rule 5)', () => {
  it('app start, foreground, local writes and timers call nothing, with sync off', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    await settle()
    // Foreground, background, foreground again.
    h.app.set(false)
    h.app.set(true)
    await settle()
    // Local writes of synced tables, and an emitAll (a restore or an erase).
    await d.insert('list_items', { id: 'li9', list_id: 'l1', text: 'Eggs' })
    h.bus.emit('list_items')
    h.bus.emitAll()
    await settle()
    expect(h.timers.pending().length).toBeGreaterThan(0)
    for (let i = 0; i < 5; i++) await h.timers.fire()
    // The screen's Sync now does nothing while off.
    expect(await h.rt.syncNow()).toBeNull()
    expect(ck.calls).toEqual([])
    expect((await h.rt.view()).enabled).toBe(false)
    expect(h.errors).toEqual([])
  })

  it('a lock held (backup, restore, erase, join, photo import) or the background: no call either, with sync on', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    await turnOnAndUpload(h)
    const from = ck.calls.length
    h.flags.blocked = true
    await h.timers.fire()
    expect(await h.rt.syncNow()).toBeNull()
    h.flags.blocked = false
    h.app.set(false)
    await h.timers.fire()
    expect(h.timers.pending()).toEqual([])
    expect(callsOf(ck, 'owner', from)).toEqual([])
    // Back in the foreground it syncs again.
    h.app.set(true)
    await settle()
    expect(callsOf(ck, 'owner', from).length).toBeGreaterThan(0)
  })
})

describe('turning on through the runtime: the first upload and its resume (7.2, 8.1 step 6)', () => {
  it('Turn on uploads the household without another tap, and ordinary cycles follow', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    await turnOnAndUpload(h)
    const zone = ownerZone('owner')
    expect(ck.meta(zone)).toMatchObject({ ready: 1, uploader: d.deviceId })
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['households:h1', 'members:m1', 'list_items:li1', 'tasks:t1']))
    const v = await h.rt.view()
    expect(v).toMatchObject({ enabled: true, upload: null, pending: 0, zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' } })
    expect(v.status.lastSuccessAt).not.toBeNull()
    // A local write is pushed about 3 seconds later by the scheduler.
    await d.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Bread' })
    h.bus.emit('list_items')
    await settle()
    expect(h.timers.pending()).toContain(LOCAL_WRITE_DELAY_MS)
    await h.timers.fire()
    expect(ck.rowNames(zone)).toContain('list_items:li2')
  })

  it('an upload stopped part way (no network) resumes at the next app start, without a tap and without saving a row twice', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d, { engine: { batchSize: 1 } })
    await h.rt.start()
    let saves = 0
    ck.onAfter(async (c) => {
      if (c.method === 'modifyAtomic' && ++saves === 2) ck.network = false
    })
    expect((await h.rt.turnOn()).kind).toBe('uploading')
    await h.rt.syncNow()
    ck.onAfter(null)
    const zone = ownerZone('owner')
    expect(ck.meta(zone)?.ready).toBe(0)
    expect((await h.rt.view()).upload).not.toBeNull()
    // The app is closed and opened again with the network back.
    h.rt.stop()
    ck.network = true
    const from = ck.calls.length
    const h2 = harness(ck, d, { engine: { batchSize: 1 } })
    await h2.rt.start()
    await h2.rt.syncNow()
    await settle()
    expect(ck.meta(zone)?.ready).toBe(1)
    expect((await h2.rt.view()).upload).toBeNull()
    const saved = ck.calls
      .slice(from)
      .filter((c) => c.method === 'modifyAtomic')
      .flatMap((c) => c.saves ?? [])
    expect(new Set(saved).size).toBe(saved.length)
    expect(saved).not.toContain('households:h1')
  })

  it('Turn on with no iCloud account explains and changes nothing; a locked Keychain stops it before any call', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    ck.accountStatuses.set('owner', 'noAccount')
    expect(await h.rt.turnOn()).toEqual({ kind: 'no_account', status: 'noAccount' })
    expect((await h.rt.view()).enabled).toBe(false)
    ck.accountStatuses.delete('owner')
    h.marker.value = null
    h.marker.failWrites = true
    const from = ck.calls.length
    expect(await h.rt.turnOn()).toEqual({ kind: 'marker_failed' })
    expect(ck.calls.length).toBe(from)
    expect((await h.rt.view()).enabled).toBe(false)
  })
})

describe('the stopped-upload choices (7.2 step 4)', () => {
  /** The wall iPad starts the first upload and stops after one batch (no network). */
  async function stalledUpload(ck: FakeCloudKit) {
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a, { engine: { batchSize: 1 } })
    await ha.rt.start()
    let saves = 0
    ck.onAfter(async (c) => {
      if (c.method === 'modifyAtomic' && ++saves === 1) ck.network = false
    })
    expect((await ha.rt.turnOn()).kind).toBe('uploading')
    await ha.rt.syncNow()
    ck.onAfter(null)
    ck.network = true
    return { a, ha }
  }

  it('Turn off during the upload, then Turn on on the same device: the upload starts over through Replace', async () => {
    const ck = new FakeCloudKit()
    const { a, ha } = await stalledUpload(ck)
    await ha.rt.turnOff()
    expect((await ha.rt.view()).enabled).toBe(false)
    const zone = ownerZone('owner')
    expect(ck.meta(zone)?.ready).toBe(0)
    await a.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Bread' })
    expect(await ha.rt.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
    await ha.rt.syncNow()
    expect(ck.meta(zone)?.ready).toBe(1)
    const items = ck.rowNames(zone).filter((n) => n.startsWith('list_items:'))
    expect(items.sort()).toEqual((await a.all('list_items')).map((r) => `list_items:${r.id}`).sort())
    expect(items).toContain('list_items:li2')
  })

  it('another device on the same Apple ID: "still uploading" while the heartbeat is fresh; Replace once it is stale, and the first device then turns off with a notice', async () => {
    const ck = new FakeCloudKit()
    const { a, ha } = await stalledUpload(ck)
    const b = await owner(ck, 'phone', new Date(a.clock + 60_000).toISOString())
    const hb = harness(ck, b)
    await hb.rt.start()
    expect(await hb.rt.turnOn()).toEqual({ kind: 'busy' })
    expect((await hb.rt.view()).enabled).toBe(false)
    b.tick(STALE_UPLOAD_MS)
    const stalled = await hb.rt.turnOn()
    expect(stalled).toEqual({ kind: 'stalled', zone: ownerZone('owner'), householdId: 'h1', mine: false })
    if (stalled.kind !== 'stalled') return
    expect((await hb.rt.replace(stalled.zone)).kind).toBe('uploading')
    await hb.rt.syncNow()
    expect(ck.meta(ownerZone('owner'))).toMatchObject({ ready: 1, uploader: b.deviceId })
    // The first device's next run finds Meta naming another uploader.
    expect(await ha.rt.syncNow()).toEqual({ kind: 'turned_off', notice: 'upload_taken_over' })
    const v = await ha.rt.view()
    expect(v.enabled).toBe(false)
    expect(v.status.notice).toBe('upload_taken_over')
    expect((await a.all('list_items')).length).toBe(1)
    await ha.rt.dismissNotice()
    expect((await ha.rt.view()).status.notice ?? null).toBeNull()
    expect(await a.kv('sync.status')).toBeNull()
  })

  it('the other upload resumed while the question was open: Delete deletes nothing and Replace claims nothing (#330 N2)', async () => {
    const ck = new FakeCloudKit()
    const { a, ha } = await stalledUpload(ck)
    const b = await owner(ck, 'phone', new Date(a.clock + STALE_UPLOAD_MS + 60_000).toISOString())
    const hb = harness(ck, b)
    await hb.rt.start()
    expect(await hb.rt.turnOn()).toEqual({ kind: 'busy' })
    b.tick(STALE_UPLOAD_MS)
    const stalled = await hb.rt.turnOn()
    if (stalled.kind !== 'stalled') throw new Error(JSON.stringify(stalled))
    // The first device shows a fresh heartbeat again (its upload goes on).
    const zone = ownerZone('owner')
    const meta = ck.meta(zone)!
    ck.put(zone, 'meta', 'Meta', { ...meta, heartbeatAt: b.iso() })
    expect(await hb.rt.deleteFromICloud(stalled.zone)).toBe('changed')
    expect(ck.zone(zone)?.deleted ?? false).toBe(false)
    expect(await hb.rt.replace(stalled.zone)).toEqual({ kind: 'busy' })
    expect(ck.meta(zone)?.uploader).toBe(a.deviceId)
    // It finished meanwhile: Delete still deletes nothing.
    ha.rt.stop()
    a.clock = b.clock
    const ha2 = harness(ck, a, { engine: { batchSize: 1 } })
    await ha2.rt.start()
    await ha2.rt.syncNow()
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(await hb.rt.deleteFromICloud(stalled.zone)).toBe('changed')
    expect(ck.zone(zone)?.deleted ?? false).toBe(false)
  })

  /** The iPad's Replace of a finished household stopped and was turned off; the phone, in the same household, added an item. */
  async function stoppedReplace(ck: FakeCloudKit) {
    const zone = ownerZone('owner')
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a, { engine: { batchSize: 1 } })
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const b = await owner(ck, 'phone')
    expect((await b.engine.join(zone)).kind).toBe('joined')
    await ha.rt.turnOff()
    ck.onBefore((c) => {
      if (c.method === 'modifyAtomic') ck.network = false
    })
    expect((await ha.rt.replace(zone)).kind).toBe('uploading')
    await ha.rt.syncNow()
    ck.onBefore(null)
    ck.network = true
    await ha.rt.turnOff()
    expect(ck.meta(zone)?.ready).toBe(0)
    await b.insert('list_items', { id: 'added', list_id: 'l1', text: 'Added there' })
    expect((await b.sync()).kind).toBe('ok')
    return { a, ha, b, zone }
  }

  it('this device\'s own stopped Replace: Turn on asks, and Merge keeps what the others added (#432)', async () => {
    const ck = new FakeCloudKit()
    const { a, ha, zone } = await stoppedReplace(ck)
    expect(await ha.rt.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: true })
    expect((await ha.rt.view()).enabled).toBe(false)
    expect(await ha.rt.merge(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    await ha.rt.syncNow()
    await ha.rt.syncNow()
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(ck.rowNames(zone)).toContain('list_items:added')
    expect(await a.get('list_items', 'added')).not.toBeNull()
  })

  it('Use the household in iCloud after an upload that stopped: not while that upload goes on again, and then it is joined (#432)', async () => {
    const ck = new FakeCloudKit()
    const { zone } = await stoppedReplace(ck)
    const c = await makeDevice(ck, { name: 'fresh', user: 'owner', scope: 'private' })
    await c.insert('households', { id: 'h9', name: 'New', timezone: 'America/New_York' })
    const hc = harness(ck, c)
    await hc.rt.start()
    expect(await hc.rt.turnOn()).toEqual({ kind: 'busy' })
    c.tick(STALE_UPLOAD_MS)
    expect(await hc.rt.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: false })
    ck.put(zone, 'meta', 'Meta', { ...ck.meta(zone)!, heartbeatAt: c.iso() })
    expect(await hc.rt.useHouseholdInICloud(zone, 'h1', { stopped: true })).toEqual({ kind: 'not_ready' })
    expect(await c.get('households', 'h9')).not.toBeNull()
    c.tick(STALE_UPLOAD_MS)
    expect((await hc.rt.useHouseholdInICloud(zone, 'h1', { stopped: true })).kind).toBe('joined')
    await hc.rt.syncNow()
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(await c.get('list_items', 'added')).not.toBeNull()
  })

  it('a backup, restore, erase or photo import holding its lock: Turn on, Replace and Delete start nothing', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    h.flags.blocked = true
    const from = ck.calls.length
    expect(await h.rt.turnOn()).toEqual({ kind: 'app_busy' })
    expect(await h.rt.replace(ownerZone('owner'))).toEqual({ kind: 'app_busy' })
    expect(await h.rt.deleteFromICloud(ownerZone('owner'))).toBe('app_busy')
    // Use the household in iCloud too (#331).
    expect(await h.rt.useHouseholdInICloud(ownerZone('owner'), 'h1')).toEqual({ kind: 'app_busy' })
    expect(ck.calls.length).toBe(from)
  })

  it('Delete when Meta is gone meanwhile (another device deleted the household or is starting over): \'gone\', and nothing is deleted (#331)', async () => {
    const ck = new FakeCloudKit()
    const { a } = await stalledUpload(ck)
    const b = await owner(ck, 'phone', new Date(a.clock + STALE_UPLOAD_MS + 60_000).toISOString())
    const hb = harness(ck, b)
    await hb.rt.start()
    expect(await hb.rt.turnOn()).toEqual({ kind: 'busy' })
    b.tick(STALE_UPLOAD_MS)
    const stalled = await hb.rt.turnOn()
    if (stalled.kind !== 'stalled') throw new Error(JSON.stringify(stalled))
    ck.remove(ownerZone('owner'), 'meta')
    expect(await hb.rt.deleteFromICloud(stalled.zone)).toBe('gone')
    expect(ck.zone(ownerZone('owner'))?.deleted ?? false).toBe(false)
    expect((await hb.rt.view()).enabled).toBe(false)
  })

  it('Delete the household from iCloud: the zone goes, sync stays off, and Turn on starts afresh', async () => {
    const ck = new FakeCloudKit()
    const { a } = await stalledUpload(ck)
    const b = await owner(ck, 'phone', new Date(a.clock + STALE_UPLOAD_MS + 60_000).toISOString())
    const hb = harness(ck, b)
    await hb.rt.start()
    expect(await hb.rt.turnOn()).toEqual({ kind: 'busy' })
    b.tick(STALE_UPLOAD_MS)
    const stalled = await hb.rt.turnOn()
    if (stalled.kind !== 'stalled') throw new Error(JSON.stringify(stalled))
    expect(await hb.rt.deleteFromICloud(stalled.zone)).toBe('deleted')
    expect(ck.zone(ownerZone('owner'))?.deleted ?? true).toBe(true)
    expect((await hb.rt.view()).enabled).toBe(false)
    await turnOnAndUpload(hb)
    expect(ck.meta(ownerZone('owner'))).toMatchObject({ ready: 1, uploader: b.deviceId })
  })
})

describe('turning on again, and a second device on the same Apple ID (11.2, 7.5)', () => {
  it('Use the household in iCloud: the device joins, keeps its PIN-free state and converges; the count of unsent changes is in the view first', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    await ha.rt.turnOff()
    await a.insert('list_items', { id: 'li-off', list_id: 'l1', text: 'Made while off' })
    expect((await ha.rt.view()).pending).toBeGreaterThan(0)
    const choice = await ha.rt.turnOn()
    expect(choice).toEqual({ kind: 'choose', zone: ownerZone('owner'), householdId: 'h1' })
    if (choice.kind !== 'choose') return
    expect((await ha.rt.useHouseholdInICloud(choice.zone)).kind).toBe('joined')
    await ha.rt.syncNow()
    expect((await ha.rt.view()).enabled).toBe(true)
    // The change made while off is replaced by the household in iCloud (11.2 warned about it).
    expect((await a.all('list_items')).map((r) => r.id)).toEqual(['li1'])
  })

  it('Replace iCloud with this device\'s data after turning on again: the cloud equals this device', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    await ha.rt.turnOff()
    await a.insert('list_items', { id: 'li-off', list_id: 'l1', text: 'Made while off' })
    await a.remove('tasks', 't1')
    const choice = await ha.rt.turnOn()
    if (choice.kind !== 'choose') throw new Error(JSON.stringify(choice))
    expect(await ha.rt.replace(choice.zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    await ha.rt.syncNow()
    const names = ck.rowNames(ownerZone('owner'))
    expect(names).toContain('list_items:li-off')
    expect(names).not.toContain('tasks:t1')
    expect(ck.meta(ownerZone('owner'))?.ready).toBe(1)
  })

  it('what joining does here, read now: unsent changes, and whether the household in iCloud is this device\'s own (#330 B3)', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await a.insert('albums', { id: 'al1', household_id: 'h1', title: 'Trip' })
    // The album was never sent (phase 5: the join would remove it, #345 M3).
    expect(await ha.rt.joinPreview('h1')).toEqual({ pending: expect.any(Number), sameHousehold: true, albums: 1, photos: 0, hasHousehold: true, unsentAlbums: 1, unsentPhotos: 0 })
    expect((await ha.rt.joinPreview('h1')).pending).toBeGreaterThan(0)
    expect((await ha.rt.joinPreview('h-other')).sameHousehold).toBe(false)
    // Not known (a household_mismatch pause): always another household.
    expect((await ha.rt.joinPreview(null)).sameHousehold).toBe(false)
  })

  it('the preview names the commands from Siri that wait, and the join deletes those and no later one', async () => {
    const ck = new FakeCloudKit()
    await turnOnAndUpload(harness(ck, await owner(ck, 'ipad')))
    let waiting = ['a', 'b']
    let works = true
    const clear = vi.fn((ids: readonly string[]) => ((waiting = waiting.filter((id) => !ids.includes(id))), works))
    const b = await makeDevice(ck, { name: 'mac', user: 'owner', scope: 'private' })
    await seedHousehold(b, 'h-mac')
    const h = harness(ck, b, { waitingCommands: { ids: () => [...waiting], clear } })
    await h.rt.start()
    const choice = await h.rt.turnOn()
    if (choice.kind !== 'choose') throw new Error(JSON.stringify(choice))
    const asked = (await h.rt.joinPreview(choice.householdId)).waiting
    expect(asked).toEqual(['a', 'b'])
    waiting.push('later')
    // Another household than the one of the question: nothing is replaced, and nothing is deleted.
    expect(await h.rt.useHouseholdInICloud(choice.zone, 'h-other', { waiting: asked })).toEqual({ kind: 'changed' })
    expect(clear).not.toHaveBeenCalled()
    works = false
    expect(await h.rt.useHouseholdInICloud(choice.zone, choice.householdId, { waiting: asked })).toEqual({ kind: 'joined', quarantined: 0, commandsLeft: true })
    expect(waiting).toEqual(['later'])
    works = true
    // A question that mentioned none deletes none.
    expect(await h.rt.useHouseholdInICloud(choice.zone, choice.householdId)).toEqual({ kind: 'joined', quarantined: 0 })
    expect(waiting).toEqual(['later'])
  })

  it('#331 item 3: another device ran Replace with another household while the question and the PIN were up: \'changed\', and this device\'s albums and photos stay', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    await ha.rt.turnOff()
    await a.insert('albums', { id: 'al1', household_id: 'h1', title: 'Trip' })
    const choice = await ha.rt.turnOn()
    if (choice.kind !== 'choose') throw new Error(JSON.stringify(choice))
    // The question is about h1, this device's own household: its albums and photos stay.
    expect((await ha.rt.joinPreview(choice.householdId)).sameHousehold).toBe(true)
    // Meanwhile another device on the same Apple ID replaces iCloud with another household.
    const other = await makeDevice(ck, { name: 'mac', user: 'owner', scope: 'private', start: new Date(a.clock + 2_000).toISOString() })
    await seedHousehold(other, 'h-other')
    const ho = harness(ck, other)
    await ho.rt.start()
    const theirs = await ho.rt.turnOn()
    if (theirs.kind !== 'choose') throw new Error(JSON.stringify(theirs))
    expect(await ho.rt.replace(theirs.zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    for (let i = 0; i < 10 && (await other.kv('sync.upload')); i++) await ho.rt.syncNow()
    expect(ck.meta(ownerZone('owner'))).toMatchObject({ ready: 1, householdId: 'h-other' })
    // The person answers the question (and the PIN) now: nothing is joined, nothing deleted.
    expect(await ha.rt.useHouseholdInICloud(choice.zone, choice.householdId)).toEqual({ kind: 'changed' })
    expect((await a.all('albums')).map((r) => r.id)).toEqual(['al1'])
    expect((await a.all('households')).map((r) => r.id)).toEqual(['h1'])
    expect(await a.kv('sync.enabled')).toBeNull()
    // Asked again about the household now in iCloud, the join goes ahead.
    const again = await ha.rt.turnOn()
    if (again.kind !== 'choose') throw new Error(JSON.stringify(again))
    expect(again.householdId).toBe('h-other')
    expect((await ha.rt.useHouseholdInICloud(again.zone, again.householdId)).kind).toBe('joined')
    expect((await a.all('households')).map((r) => r.id)).toEqual(['h-other'])
  })

  it('while the first upload runs, the view does not count the change log (#330 N9)', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d, { engine: { batchSize: 1 } })
    await h.rt.start()
    ck.onAfter(async (c) => {
      if (c.method === 'modifyAtomic') ck.network = false
    })
    expect((await h.rt.turnOn()).kind).toBe('uploading')
    await h.rt.syncNow()
    ck.onAfter(null)
    ck.network = true
    const during = await h.rt.view()
    expect(during.upload).not.toBeNull()
    expect(during.pending).toBe(0)
    expect((await d.changeLog()).length).toBeGreaterThan(0)
    await h.rt.syncNow()
    await d.insert('list_items', { id: 'li-after', list_id: 'l1', text: 'After' })
    expect(await h.rt.view()).toMatchObject({ upload: null, pending: 1 })
  })

  it('a second device signed in to the owner\'s Apple ID offers to join, joins, and both converge', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    // The owner's phone was set up on its own first (onboarding), with a household of its own.
    const b = await makeDevice(ck, { name: 'phone', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.500Z' })
    await seedHousehold(b, 'h-phone')
    const hb = harness(ck, b)
    await hb.rt.start()
    const choice = await hb.rt.turnOn()
    expect(choice.kind).toBe('choose')
    if (choice.kind !== 'choose') return
    expect((await hb.rt.useHouseholdInICloud(choice.zone)).kind).toBe('joined')
    await b.insert('list_items', { id: 'li-b', list_id: 'l1', text: 'From the phone' })
    await a.update('tasks', 't1', { title: 'Dishes tonight' })
    for (let i = 0; i < 3; i++) {
      await hb.rt.syncNow()
      await ha.rt.syncNow()
    }
    expect(await a.all('list_items')).toEqual(await b.all('list_items'))
    expect((await b.get('tasks', 't1'))?.title).toBe('Dishes tonight')
    expect((await ha.rt.view()).pending).toBe(0)
    expect((await hb.rt.view()).pending).toBe(0)
  })
})

describe('responseLost is retried exactly as networkUnavailable (8.8, 8.9, #279 R2-4)', () => {
  it('the same backoff, no pause and the same words', async () => {
    const delays: Record<string, number[]> = {}
    for (const code of ['networkUnavailable', 'responseLost'] as const) {
      const ck = new FakeCloudKit()
      const d = await owner(ck)
      const h = harness(ck, d)
      await h.rt.start()
      await turnOnAndUpload(h)
      ck.inject({ method: 'fetchDatabaseChanges', code, times: 3 })
      const results = []
      for (let i = 0; i < 3; i++) {
        results.push(await h.rt.syncNow())
        delays[code] = [...(delays[code] ?? []), ...h.timers.pending()]
      }
      expect(results).toEqual([{ kind: 'error', code }, { kind: 'error', code }, { kind: 'error', code }])
      const v = await h.rt.view()
      expect(v.status.paused).toBeNull()
      expect(v.status.lastError).toBe(code)
      expect(v.enabled).toBe(true)
      expect(errorText(code)).toBe(WAITING_FOR_CONNECTION)
      // It recovers on its own at the next run.
      expect((await h.rt.syncNow())?.kind).toBe('ok')
      expect((await h.rt.view()).status.lastError).toBeNull()
    }
    expect(delays.responseLost).toEqual(delays.networkUnavailable)
    expect(delays.responseLost[0]).toBeLessThan(FOREGROUND_INTERVAL_MS)
  })
})

describe('the scheduler binding', () => {
  it('the engine\'s own emits are not taken for local writes, and the timer slows while the screensaver is up', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const b = await makeDevice(ck, { name: 'phone', user: 'owner', scope: 'private' })
    await b.engine.join(ownerZone('owner'))
    await b.insert('list_items', { id: 'li-b', list_id: 'l1', text: 'From the phone' })
    await b.sync()
    // The pull applies a row and emits list_items; that is not a local write to push 3 s later.
    expect((await ha.rt.syncNow())?.kind).toBe('ok')
    await settle()
    expect(await a.get('list_items', 'li-b')).not.toBeNull()
    expect(ha.timers.pending()).toEqual([FOREGROUND_INTERVAL_MS])
    ha.flags.dimmed = true
    await ha.rt.syncNow()
    expect(ha.timers.pending()).toEqual([DIMMED_INTERVAL_MS])
  })

  it('the screensaver going away cuts the 5-minute timer to the foreground interval at once, not after the next run (#330 N3)', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    ha.dim(true)
    await ha.rt.syncNow()
    expect(ha.timers.pending()).toEqual([DIMMED_INTERVAL_MS])
    a.clock += 15_000
    ha.dim(false)
    expect(ha.timers.pending()).toEqual([FOREGROUND_INTERVAL_MS - 15_000])
    // Stopped: no timer, and the screensaver schedules nothing more.
    ha.rt.stop()
    ha.dim(true)
    ha.dim(false)
    expect(ha.timers.pending()).toEqual([])
  })
})

describe('Erase all data while sync is on pushes nothing (12.3)', () => {
  it('no call after the erase, whatever the triggers do', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const h = harness(ck, d)
    await h.rt.start()
    await turnOnAndUpload(h)
    const before = ck.rowNames(ownerZone('owner')).sort()
    const from = ck.calls.length
    await eraseAll(d.db)
    await settle()
    h.app.set(false)
    h.app.set(true)
    for (let i = 0; i < 3; i++) await h.timers.fire()
    expect(await h.rt.syncNow()).toBeNull()
    expect(callsOf(ck, 'owner', from)).toEqual([])
    expect(ck.rowNames(ownerZone('owner')).sort()).toEqual(before)
    expect((await h.rt.view()).enabled).toBe(false)
  })
})

describe('a device restored or migrated from another (#279 F12)', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  /** A copy of a device's database (an iOS restore or migration), on another device with its own Keychain. */
  async function cloneOf(ck: FakeCloudKit, d: SimDevice, name: string): Promise<SimDevice> {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-copy-'))
    dirs.push(dir)
    const file = join(dir, 'openslate.db')
    await d.db.exec(`VACUUM INTO '${file}'`)
    const db = openNodeDriver(file)
    return new SimDevice(ck, db, { name, user: d.user, scope: d.scope, deviceId: d.deviceId, start: d.iso() })
  }

  it('the copy gets a new device_id and has sync off with a notice; the original is unaffected; both converge after the copy joins', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    await a.insert('list_items', { id: 'li-pending', list_id: 'l1', text: 'Not sent yet' })

    const c = await cloneOf(ck, a, 'new-phone')
    expect(await c.kv('device_id')).toBe(a.deviceId)
    expect(await c.kv('sync.enabled')).toBe('1')
    // The new device's Keychain has no marker: "this device only" items do not travel.
    const hc = harness(ck, c, { marker: null })
    await hc.rt.start()
    const newId = await c.kv('device_id')
    expect(newId).not.toBe(a.deviceId)
    expect(hc.marker.value).toBe(newId)
    const vc = await hc.rt.view()
    expect(vc.enabled).toBe(false)
    expect(vc.status.notice).toBe('device_copied')
    expect(await c.db.get<{ n: number }>('SELECT count(*) AS n FROM sync_records')).toEqual({ n: 0 })
    // Local data stays.
    expect(await c.all('list_items')).toEqual(await a.all('list_items'))
    expect(callsOf(ck, 'owner').filter((x) => x.method === 'modifyAtomic').length).toBeGreaterThan(0)

    // The original is unaffected: its marker names its database.
    expect(await checkDeviceCopy(a.db, ha.marker)).toBe('same')
    expect(await a.kv('device_id')).toBe(a.deviceId)
    expect((await ha.rt.view()).enabled).toBe(true)

    // The copy joins the household in iCloud (11.2); every device converges.
    const choice = await hc.rt.turnOn()
    if (choice.kind !== 'choose') throw new Error(JSON.stringify(choice))
    expect((await hc.rt.useHouseholdInICloud(choice.zone)).kind).toBe('joined')
    await c.insert('list_items', { id: 'li-copy', list_id: 'l1', text: 'From the copy' })
    await a.update('list_items', 'li1', { text: 'Oat milk' })
    for (let i = 0; i < 3; i++) {
      await ha.rt.syncNow()
      await hc.rt.syncNow()
    }
    expect(await c.all('list_items')).toEqual(await a.all('list_items'))
    expect((await a.all('list_items')).map((r) => r.id)).toEqual(['li-copy', 'li-pending', 'li1'])
    expect((await a.get('list_items', 'li1'))?.text).toBe('Oat milk')
    // Each device stamps its own saves.
    const stamps = Object.entries(ck.rows(ownerZone('owner')))
    expect(stamps.length).toBeGreaterThan(0)
    const copyStamp = ck.record(ownerZone('owner'), 'list_items:li-copy')?.fields.stamp
    expect(String(copyStamp)).toContain(`|${newId}`)
  })

  it('a Keychain that cannot be read at start: no run calls anything until the check can answer, then the copy turns off', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const c = await cloneOf(ck, a, 'new-phone')
    const hc = harness(ck, c, { marker: null })
    let locked = true
    const read = hc.marker.read
    hc.marker.read = async () => {
      if (locked) throw new Error('the Keychain is locked')
      return read()
    }
    const from = ck.calls.length
    await hc.rt.start()
    expect(await hc.rt.syncNow()).toEqual({ kind: 'error', code: 'keychainUnavailable' })
    expect(ck.calls.length).toBe(from)
    expect(await c.kv('device_id')).toBe(a.deviceId)
    // The screen says why nothing syncs (#330 N7).
    expect((await hc.rt.view()).status.lastError).toBe('keychainUnavailable')
    // An action while the Keychain is still locked stops before anything, and never marks the copy as the original.
    expect(await hc.rt.useHouseholdInICloud(ownerZone('owner'))).toEqual({ kind: 'marker_failed' })
    expect(hc.marker.value).toBeNull()
    locked = false
    expect(await hc.rt.syncNow()).toEqual({ kind: 'turned_off', notice: 'device_copied' })
    expect(ck.calls.length).toBe(from)
    expect(await c.kv('device_id')).not.toBe(a.deviceId)
    expect((await hc.rt.view()).enabled).toBe(false)
  })

  it('a Keychain unreadable at start, then an action: the check answers first, so the copy is turned off before it joins', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const c = await cloneOf(ck, a, 'new-phone')
    const hc = harness(ck, c, { marker: null })
    let locked = true
    const read = hc.marker.read
    hc.marker.read = async () => {
      if (locked) throw new Error('the Keychain is locked')
      return read()
    }
    await hc.rt.start()
    locked = false
    expect((await hc.rt.useHouseholdInICloud(ownerZone('owner'))).kind).toBe('joined')
    const newId = await c.kv('device_id')
    expect(newId).not.toBe(a.deviceId)
    expect(hc.marker.value).toBe(newId)
    await c.insert('list_items', { id: 'li-copy', list_id: 'l1', text: 'From the copy' })
    await hc.rt.syncNow()
    expect(String(ck.record(ownerZone('owner'), 'list_items:li-copy')?.fields.stamp)).toContain(`|${newId}`)
  })

  it('#331 item 4: a scheduled run and "Use the household in iCloud" asking together share one check: device_id moves once, and the join stays on', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const c = await cloneOf(ck, a, 'new-phone')
    const hc = harness(ck, c, { marker: null })
    let locked = true
    // The first read after the unlock is slow (the run's), the others answer at once.
    let slow: (() => void) | null = null
    let slowUsed = false
    const read = hc.marker.read
    hc.marker.read = async () => {
      if (locked) throw new Error('the Keychain is locked')
      if (!slowUsed) {
        slowUsed = true
        await new Promise<void>((r) => (slow = r))
      }
      return read()
    }
    const writes: string[] = []
    const write = hc.marker.write
    hc.marker.write = async (v) => {
      writes.push(v)
      return write(v)
    }
    await hc.rt.start()
    // The start's own run finds the Keychain locked and backs off.
    await settle()
    locked = false
    const run = hc.rt.syncNow()
    await settle()
    expect(slow).not.toBeNull()
    const join = hc.rt.useHouseholdInICloud(ownerZone('owner'), 'h1')
    await settle()
    slow!()
    expect(await run).toEqual({ kind: 'turned_off', notice: 'device_copied' })
    expect((await join).kind).toBe('joined')
    // One check: one new device_id, one marker write for it, and the join that followed is still on.
    expect(writes).toHaveLength(1)
    expect(await c.kv('device_id')).toBe(writes[0])
    expect(hc.marker.value).toBe(writes[0])
    expect(await c.kv('sync.enabled')).toBe('1')
    expect((await hc.rt.view()).status.notice ?? null).toBeNull()
    // The engines were made again for the new device_id: the copy stamps its saves with it.
    await c.insert('list_items', { id: 'li-copy', list_id: 'l1', text: 'From the copy' })
    await hc.rt.syncNow()
    expect(String(ck.record(ownerZone('owner'), 'list_items:li-copy')?.fields.stamp)).toContain(`|${writes[0]}`)
  })

  it('a Keychain still unreadable when a run ends after a turn-off: the turned-off device gets no keychainUnavailable status (#331)', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const ha = harness(ck, a)
    await ha.rt.start()
    await turnOnAndUpload(ha)
    const c = await cloneOf(ck, a, 'new-phone')
    const hc = harness(ck, c, { marker: null })
    let release: (() => void) | null = null
    let hold = false
    hc.marker.read = async () => {
      if (hold) await new Promise<void>((r) => (release = r))
      throw new Error('the Keychain is locked')
    }
    await hc.rt.start()
    await settle()
    expect(JSON.parse((await c.kv('sync.status'))!).lastError).toBe('keychainUnavailable')
    hold = true
    const run = hc.rt.syncNow()
    await settle()
    expect(release).not.toBeNull()
    await hc.rt.turnOff()
    release!()
    expect(await run).toEqual({ kind: 'error', code: 'keychainUnavailable' })
    expect(await c.kv('sync.status')).toBeNull()
    expect(await c.kv('sync.enabled')).toBeNull()
  })

  it('no sync state, the marker missing or another id\'s: a new device_id and a marker for it, nothing else; the next start is "same"', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    for (const start of [null, 'someone-else']) {
      const before = await d.kv('device_id')
      const marker = memoryMarker(start)
      expect(await checkDeviceCopy(d.db, marker)).toBe('fresh')
      const after = await d.kv('device_id')
      expect(after).not.toBe(before)
      expect(marker.value).toBe(after)
      expect(await d.kv('sync.status')).toBeNull()
      expect(await checkDeviceCopy(d.db, marker)).toBe('same')
      expect(await d.kv('device_id')).toBe(after)
    }
    // A marker that cannot be written: the id moves anyway, and the check answers 'unknown' (nothing runs yet).
    const locked = memoryMarker(null)
    locked.failWrites = true
    const before = await d.kv('device_id')
    expect(await checkDeviceCopy(d.db, locked)).toBe('unknown')
    expect(await d.kv('device_id')).not.toBe(before)
  })

  it('a copy made while sync was off (same device_id, no sync state): both devices end up with ids of their own', async () => {
    const ck = new FakeCloudKit()
    const a = await owner(ck, 'ipad')
    const c = await cloneOf(ck, a, 'new-ipad')
    expect(await c.kv('device_id')).toBe(await a.kv('device_id'))
    // Each device's Keychain has no marker yet: the first start with household sync.
    expect(await checkDeviceCopy(a.db, memoryMarker(null))).toBe('fresh')
    expect(await checkDeviceCopy(c.db, memoryMarker(null))).toBe('fresh')
    expect(await c.kv('device_id')).not.toBe(await a.kv('device_id'))
  })

  it('an unreadable Keychain changes nothing', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const broken: DeviceMarker = {
      read: async () => {
        throw new Error('locked')
      },
      write: async () => undefined,
    }
    await d.db.run(`INSERT INTO kv (key, value) VALUES ('sync.enabled', '1')`)
    expect(await checkDeviceCopy(d.db, broken)).toBe('unknown')
    expect(await d.kv('sync.enabled')).toBe('1')
    expect(await d.kv('device_id')).toBe(d.deviceId)
  })

  it('a notice left after a turn-off is not sync state: the next start (a marker write that failed) is "fresh", not a second turn-off', async () => {
    const ck = new FakeCloudKit()
    const d = await owner(ck)
    const notice = '{"notice":"device_copied"}'
    await d.db.run(`INSERT INTO kv (key, value) VALUES ('sync.status', ?)`, [notice])
    const marker = memoryMarker(null)
    expect(await checkDeviceCopy(d.db, marker)).toBe('fresh')
    expect(marker.value).toBe(await d.kv('device_id'))
    // The notice stays for the screen; nothing was turned off again.
    expect(await d.kv('sync.status')).toBe(notice)
  })
})
