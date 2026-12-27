/**
 * "Use the household in my iCloud" (docs/specs/household-sync.md 7.5; #479) through the real
 * runtime against FakeCloudKit: a second device on the owner's Apple Account, at the welcome
 * screen (no household), finds the household and joins it. The look-up changes nothing, in
 * iCloud and on the device, whatever it finds; no path from there creates, uploads, replaces or
 * deletes anything in iCloud; and a device whose app is killed on the way has no household or
 * the whole one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBus } from '../db/bus'
import { FakeCloudKit, type FakeMethod } from './testing/fake-cloudkit'
import { makeDevice, ownerZone, putRow, seedHousehold, type SimDevice } from './testing/device'
import { NAME_PAGE_SIZE, NAME_WAIT_MS } from './lookup'
import { createSyncRuntime, type ICloudHousehold, type SyncRuntime } from './runtime'
import { SYNC_SHAPE_VERSION } from './codec'
import { STALE_UPLOAD_MS } from './state'
import type { ZoneRef } from './types'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const runtimes: SyncRuntime[] = []
afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.stop()
})

let timerId = 0
/** Each device's Keychain marker: it outlives the app process, as the database does. */
const markers = new WeakMap<SimDevice, { value: string | null }>()

/** Timers set and not cleared, for a test that fires them. */
type Timers = Map<number, { fn: () => void; ms: number }>

/** The app process of a simulated device: the real runtime, started. Timers never fire by themselves. */
async function launch(ck: FakeCloudKit, d: SimDevice, timers?: Timers): Promise<SyncRuntime> {
  const bus = createBus()
  const marker = markers.get(d) ?? { value: null }
  markers.set(d, marker)
  let joining = false
  const rt = createSyncRuntime({
    db: d.db,
    transport: (scope) => ck.transport(d.user, scope),
    sharing: ck.sharing(d.user),
    marker: { read: async () => marker.value, write: async (v) => void (marker.value = v) },
    build: d.build,
    osVersion: d.osVersion,
    appState: { isActive: () => true, subscribe: () => () => undefined },
    bus,
    emit: bus.emit,
    emitAll: bus.emitAll,
    isBlocked: () => joining,
    isDimmed: () => false,
    now: () => new Date(d.clock),
    setTimer: (fn, ms) => {
      const id = ++timerId
      timers?.set(id, { fn, ms })
      return id
    },
    clearTimer: (id) => void timers?.delete(id as number),
    // The join lock is this process's own: it goes with it.
    engine: { joinLock: { tryStart: () => (joining ? false : (joining = true)), end: () => void (joining = false) } },
  })
  runtimes.push(rt)
  await rt.start()
  return rt
}

/** The owner's first device, with its household in iCloud. */
async function ownerDevice(ck: FakeCloudKit, seed?: (d: SimDevice) => Promise<void>) {
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
  await seedHousehold(ipad)
  if (seed) await seed(ipad)
  const rt = await launch(ck, ipad)
  expect(await rt.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
  for (let i = 0; i < 10 && (await ipad.kv('sync.upload')); i++) await rt.syncNow()
  expect(ck.meta(ownerZone('owner'))?.ready).toBe(1)
  return { ipad, rt }
}

/** A new device at the welcome screen: no household. */
async function newDevice(ck: FakeCloudKit, user = 'owner') {
  const phone = await makeDevice(ck, { name: `new-${user}`, user, scope: 'private', start: '2026-12-01T12:00:00.000Z' })
  return { phone, rt: await launch(ck, phone) }
}

/** Everything in iCloud, byte for byte: every zone with its records, change tags, assets, change feed, share and people. */
const cloudBytes = (ck: FakeCloudKit): string =>
  JSON.stringify([...(ck as unknown as { zones: Map<string, unknown> }).zones], (_k, v: unknown) =>
    v instanceof Map ? { map: [...v] } : v instanceof Set ? { set: [...v] } : v
  )

/** Every row of every table on a device. */
async function deviceBytes(d: SimDevice): Promise<string> {
  const tables = await d.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
  const out: Record<string, unknown> = {}
  for (const { name } of tables) out[name] = await d.db.all(`SELECT * FROM "${name}"`)
  return JSON.stringify(out)
}

const WRITES: ReadonlySet<FakeMethod> = new Set<FakeMethod>(['createZone', 'deleteZone', 'createMeta', 'saveMeta', 'modifyAtomic', 'saveFile'])
const methods = (ck: FakeCloudKit, from: number): FakeMethod[] => ck.calls.slice(from).map((c) => c.method)

/** Look, and prove that it changed nothing: not a byte in iCloud, not a row here, and no call that could. */
async function lookOnly(ck: FakeCloudKit, d: SimDevice, rt: SyncRuntime): Promise<ICloudHousehold> {
  const before = { cloud: cloudBytes(ck), device: await deviceBytes(d), calls: ck.calls.length, sharing: ck.sharingCalls.length }
  try {
    return await rt.lookInICloud()
  } finally {
    expect(cloudBytes(ck)).toBe(before.cloud)
    expect(await deviceBytes(d)).toBe(before.device)
    expect(methods(ck, before.calls).filter((m) => WRITES.has(m))).toEqual([])
    expect(ck.sharingCalls.length).toBe(before.sharing)
  }
}

const found = (r: ICloudHousehold) => {
  if (r.kind !== 'found') throw new Error(`not found: ${JSON.stringify(r)}`)
  return r
}

/** No household, sync off: the welcome screen. */
async function expectWelcome(d: SimDevice) {
  expect(await d.all('households')).toEqual([])
  expect(await d.all('members')).toEqual([])
  expect(await d.kv('onboarding_complete')).toBeNull()
  expect(await d.kv('sync.enabled')).toBeNull()
  expect(await d.kv('sync.zone')).toBeNull()
}

describe('a new device on the owner\'s Apple Account (7.5, #479)', () => {
  it('finds the household by its name and changes nothing; after the yes it joins without an invitation, writes nothing to iCloud, and both devices converge', async () => {
    const ck = new FakeCloudKit()
    const { ipad, rt: owner } = await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)

    const r = found(await lookOnly(ck, phone, rt))
    expect(r).toMatchObject({ zone: ownerZone('owner'), householdId: 'h1', name: 'Home' })
    expect(r.impact).toMatchObject({ hasHousehold: false, pending: 0, albums: 0, photos: 0 })
    await expectWelcome(phone)

    const cloud = cloudBytes(ck)
    const from = ck.calls.length
    expect(await rt.useHouseholdInICloud(r.zone, r.householdId)).toEqual({ kind: 'joined', quarantined: 0 })
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect(cloudBytes(ck)).toBe(cloud)
    expect(methods(ck, from).filter((m) => WRITES.has(m))).toEqual([])
    expect(ck.sharingCalls.some((c) => c.method === 'acceptInvitation')).toBe(false)
    expect(JSON.parse((await phone.kv('sync.zone'))!)).toEqual({ scope: 'private', ...ownerZone('owner') })
    expect(await phone.kv('onboarding_complete')).toBe('1')
    expect(await phone.kv('current_member_id')).toBeNull()
    expect(await phone.all('members')).toEqual(await ipad.all('members'))

    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect((await owner.syncNow())?.kind).toBe('ok')
    expect(await ipad.get('list_items', 'li2')).toEqual(await phone.get('list_items', 'li2'))
  })

  it('a name that is not in the first page, or cannot be read, does not stop the question', async () => {
    const ck = new FakeCloudKit()
    const { rt: owner, ipad } = await ownerDevice(ck, async (d) => {
      for (let i = 0; i < NAME_PAGE_SIZE + 5; i++) await d.insert('list_items', { id: `x${i}`, list_id: 'l1', text: `Item ${i}` })
    })
    const { phone, rt } = await newDevice(ck)
    ck.inject({ method: 'fetchChanges', code: 'serviceUnavailable', user: 'owner' })
    expect(found(await lookOnly(ck, phone, rt)).name).toBeNull()

    // Renamed: its record is now the last one of the feed. One page is read, not the zone.
    await ipad.update('households', 'h1', { name: 'New name' })
    await owner.syncNow()
    const from = ck.calls.length
    expect(found(await lookOnly(ck, phone, rt))).toMatchObject({ householdId: 'h1', name: null })
    expect(methods(ck, from)).toEqual(['accountStatus', 'findZones', 'fetchMeta', 'fetchChanges'])
  })
})

describe('the name is not worth waiting for', () => {
  it('no answer within a few seconds: found without the name, and the late answer changes nothing', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const phone = await makeDevice(ck, { name: 'new', user: 'owner', scope: 'private', start: '2026-12-01T12:00:00.000Z' })
    const timers: Timers = new Map()
    const rt = await launch(ck, phone, timers)
    const waiting = () => [...timers.values()].filter((t) => t.ms === NAME_WAIT_MS)
    let answer: () => void = () => undefined
    const reading = new Promise<void>((asked) =>
      ck.onBefore((c) => {
        if (c.method !== 'fetchChanges') return undefined
        asked()
        return new Promise<void>((r) => (answer = r))
      })
    )
    const look = lookOnly(ck, phone, rt)
    await reading
    expect(waiting()).toHaveLength(1)
    expect(NAME_WAIT_MS).toBeLessThanOrEqual(5_000)
    waiting()[0].fn()
    const r = found(await look)
    expect(r).toMatchObject({ householdId: 'h1', name: null })
    const before = await deviceBytes(phone)
    answer()
    await new Promise((res) => setTimeout(res, 0))
    expect(r.name).toBeNull()
    expect(await deviceBytes(phone)).toBe(before)

    // An answer in time leaves no timer behind.
    ck.onBefore(null)
    expect(found(await lookOnly(ck, phone, rt)).name).toBe('Home')
    expect(waiting()).toEqual([])
  })
})

describe('the shared database', () => {
  it('its failure alone does not fail the look-up: the private zones are read on their own', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    ck.inject({ method: 'findZones', code: 'serviceUnavailable', user: 'owner' })
    expect(found(await lookOnly(ck, phone, rt))).toMatchObject({ householdId: 'h1', zone: ownerZone('owner') })

    const other = await newDevice(ck, 'nobody')
    ck.inject({ method: 'findZones', code: 'internalError', user: 'nobody' })
    expect(await lookOnly(ck, other.phone, other.rt)).toEqual({ kind: 'not_found' })
  })

  it('no connection, a signed-out account or a wait that iCloud asked for: that is the answer, and nothing else is asked', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    for (const code of ['networkUnavailable', 'responseLost', 'notAuthenticated', 'accountChanged', 'requestRateLimited'] as const) {
      ck.inject({ method: 'findZones', code, user: 'owner' })
      const from = ck.calls.length
      await expect(lookOnly(ck, phone, rt)).rejects.toMatchObject({ code })
      expect(methods(ck, from)).toEqual(['accountStatus', 'findZones'])
    }
  })
})

describe('a household appears on the device after the question said there is none (a restore finished, the wizard was completed)', () => {
  it('the own iCloud: nothing changes and iCloud is not asked; without the expectation, after the full question, it joins', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    const r = found(await lookOnly(ck, phone, rt))
    expect(r.impact.hasHousehold).toBe(false)
    await seedHousehold(phone, 'h-local')
    const before = { cloud: cloudBytes(ck), device: await deviceBytes(phone), calls: ck.calls.length }
    expect(await rt.useHouseholdInICloud(r.zone, r.householdId, { expectNoHousehold: true })).toEqual({ kind: 'household_here' })
    expect(await deviceBytes(phone)).toBe(before.device)
    expect(cloudBytes(ck)).toBe(before.cloud)
    expect(ck.calls.length).toBe(before.calls)

    expect(found(await lookOnly(ck, phone, rt)).impact).toMatchObject({ hasHousehold: true, sameHousehold: false })
    expect((await rt.useHouseholdInICloud(r.zone, r.householdId)).kind).toBe('joined')
  })

  it('also when it appears while the join downloads: the transaction checks again', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    const r = found(await lookOnly(ck, phone, rt))
    let made = ''
    ck.onBefore(async (c) => {
      if (c.method !== 'fetchChanges' || made) return
      made = 'yes'
      await seedHousehold(phone, 'h-local')
      made = JSON.stringify([await phone.all('households'), await phone.all('members'), await phone.all('lists')])
    })
    expect(await rt.useHouseholdInICloud(r.zone, r.householdId, { expectNoHousehold: true })).toEqual({ kind: 'household_here' })
    ck.onBefore(null)
    expect(JSON.stringify([await phone.all('households'), await phone.all('members'), await phone.all('lists')])).toBe(made)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(await phone.kv('sync.join')).toBeNull()
  })

  it('another parent\'s invitation: it is not even accepted, and nothing changes', async () => {
    const ck = new FakeCloudKit()
    const { rt: owner } = await ownerDevice(ck)
    ck.onShareSheet = (ref) => ck.invite(ref, 'parent2')
    await owner.invite(null)
    const { phone, rt } = await newDevice(ck, 'parent2')
    ck.tapLink('parent2', ck.shareOf(ownerZone('owner'))!.url)
    const inv = (await rt.checkInvitations())!
    expect(await rt.previewInvitation(inv)).toMatchObject({ kind: 'ask', impact: { hasHousehold: false } })
    await seedHousehold(phone, 'h-local')
    const before = await deviceBytes(phone)
    expect(await rt.joinInvitation(inv, { expectNoHousehold: true })).toEqual({ kind: 'household_here' })
    expect(await deviceBytes(phone)).toBe(before)
    expect(ck.sharingCalls.some((c) => c.method === 'acceptInvitation')).toBe(false)
    expect(await rt.previewInvitation(inv)).toMatchObject({ kind: 'ask', impact: { hasHousehold: true } })
    expect((await rt.joinInvitation(inv)).kind).toBe('joined')
  })

  it('another parent\'s invitation, while the join downloads: the household stays', async () => {
    const ck = new FakeCloudKit()
    const { rt: owner } = await ownerDevice(ck)
    ck.onShareSheet = (ref) => ck.invite(ref, 'parent2')
    await owner.invite(null)
    const { phone, rt } = await newDevice(ck, 'parent2')
    ck.tapLink('parent2', ck.shareOf(ownerZone('owner'))!.url)
    const inv = (await rt.checkInvitations())!
    let made = false
    ck.onBefore(async (c) => {
      if (c.method !== 'fetchChanges' || made) return
      made = true
      await seedHousehold(phone, 'h-local')
    })
    expect(await rt.joinInvitation(inv, { expectNoHousehold: true })).toEqual({ kind: 'household_here' })
    ck.onBefore(null)
    expect((await phone.all('households')).map((h) => h.id)).toEqual(['h-local'])
  })
})

describe('nothing to use: said, and nothing created', () => {
  it('no household in iCloud: not found, no zone is made; and so for a zone that a stopped Turn on left without Meta, and one deleted meanwhile', async () => {
    const ck = new FakeCloudKit()
    const { phone, rt } = await newDevice(ck)
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_found' })
    expect(ck.zone(ownerZone('owner'))).toBeUndefined()

    await ck.transport('owner', 'private').createZone('household')
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_found' })
    expect(ck.meta(ownerZone('owner'))).toBeNull()

    ck.inject({ method: 'fetchMeta', code: 'zoneNotFound' })
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_found' })
  })

  it('the first upload has not finished, still running or stopped long ago: not ready each time, and that upload is left alone', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', times: 50 })
    await (await launch(ck, ipad)).turnOn()
    expect(ck.meta(ownerZone('owner'))?.ready).toBe(0)

    const { phone, rt } = await newDevice(ck)
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_ready' })
    phone.tick(STALE_UPLOAD_MS + 60_000)
    // Settings would offer Merge, Replace and Delete by now; here there is nothing to choose.
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_ready' })

    // Even asked to join it: nothing changes.
    const before = { cloud: cloudBytes(ck), device: await deviceBytes(phone) }
    expect(await rt.useHouseholdInICloud(ownerZone('owner'), 'h1')).toEqual({ kind: 'not_ready' })
    expect(cloudBytes(ck)).toBe(before.cloud)
    expect(await deviceBytes(phone)).toBe(before.device)
  })

  it('no iCloud account: the status, before anything else is asked', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    ck.accountStatuses.set('owner', 'noAccount')
    const from = ck.calls.length
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'no_account', status: 'noAccount' })
    expect(methods(ck, from)).toEqual(['accountStatus'])
  })

  it('no network: the look-up and the join fail with the connection code, the device stays at the welcome screen, and a later try works', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    ck.network = false
    await expect(lookOnly(ck, phone, rt)).rejects.toMatchObject({ code: 'networkUnavailable' })
    ck.network = true
    const r = found(await lookOnly(ck, phone, rt))
    ck.network = false
    const before = await deviceBytes(phone)
    await expect(rt.useHouseholdInICloud(r.zone, r.householdId)).rejects.toMatchObject({ code: 'networkUnavailable' })
    expect(await deviceBytes(phone)).toBe(before)
    ck.network = true
    expect((await rt.useHouseholdInICloud(r.zone, r.householdId)).kind).toBe('joined')
  })

  it('a newer version of the app wrote it: update first, from the look-up (protocol) or the join (a newer row), and nothing changes here', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await ownerDevice(ck)
    const zone = ownerZone('owner')
    const { phone, rt } = await newDevice(ck)
    putRow(ck, zone, 'lists', await ipad.fullRow('lists', { id: 'l9', household_id: 'h1', name: 'New' }), '2026-12-01T11:00:00.000Z|other', SYNC_SHAPE_VERSION + 1)
    const r = found(await lookOnly(ck, phone, rt))
    const before = await deviceBytes(phone)
    expect(await rt.useHouseholdInICloud(r.zone, r.householdId)).toEqual({ kind: 'update_required' })
    expect(await deviceBytes(phone)).toBe(before)

    ck.put(zone, 'meta', 'Meta', { ...ck.meta(zone)!, proto: 2 } as never)
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'update_required' })
  })

  it('another household is there by the time of the yes: "changed", and nothing is joined', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    const r = found(await lookOnly(ck, phone, rt))
    ck.put(r.zone, 'meta', 'Meta', { ...ck.meta(r.zone)!, householdId: 'h-other' } as never)
    expect(await rt.useHouseholdInICloud(r.zone, r.householdId)).toEqual({ kind: 'changed' })
    await expectWelcome(phone)
  })
})

describe('the app is killed on the way: no household, or the whole one', () => {
  /** Run `act` until the device makes its `nth` call of `method`, then the process is gone: that call never answers. */
  async function killAt(ck: FakeCloudKit, method: FakeMethod, nth: number, act: () => Promise<unknown>) {
    let left = nth
    await new Promise<void>((resolve) => {
      ck.onBefore((call) => {
        if (call.method !== method || --left > 0) return undefined
        resolve()
        return new Promise<void>(() => undefined)
      })
      void act()
    })
    ck.onBefore(null)
  }

  it.each([
    ['while it looks', 'fetchMeta', 1],
    ['while it reads the name', 'fetchChanges', 1],
    ['when the join checks the household', 'fetchMeta', 2],
    ['while the join downloads', 'fetchChanges', 2],
  ] as const)('%s: the next start is at the welcome screen, and the same steps then join', async (_when, method, nth) => {
    const ck = new FakeCloudKit()
    const { ipad } = await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    const cloud = cloudBytes(ck)
    await killAt(ck, method, nth, async () => {
      const r = found(await rt.lookInICloud())
      await rt.useHouseholdInICloud(r.zone, r.householdId)
    })
    rt.stop()
    await expectWelcome(phone)

    const again = await launch(ck, phone)
    await expectWelcome(phone)
    const r = found(await lookOnly(ck, phone, again))
    expect((await again.useHouseholdInICloud(r.zone, r.householdId)).kind).toBe('joined')
    expect(await phone.all('list_items')).toEqual(await ipad.all('list_items'))
    expect(cloudBytes(ck)).toBe(cloud)
  })

  it('right after the join: the whole household is there, and the next start goes on syncing', async () => {
    const ck = new FakeCloudKit()
    const { ipad, rt: owner } = await ownerDevice(ck)
    const { phone, rt } = await newDevice(ck)
    const r = found(await rt.lookInICloud())
    // The first cycle after the join never gets an answer.
    await killAt(ck, 'fetchDatabaseChanges', 1, () => rt.useHouseholdInICloud(r.zone, r.householdId))
    rt.stop()
    for (const t of ['households', 'members', 'lists', 'list_items', 'tasks']) expect(await phone.all(t)).toEqual(await ipad.all(t))
    expect(await phone.kv('onboarding_complete')).toBe('1')

    await ipad.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    await owner.syncNow()
    const again = await launch(ck, phone)
    expect((await again.syncNow())?.kind).toBe('ok')
    expect((await phone.get('list_items', 'li2'))?.text).toBe('Eggs')
  })
})

describe('devices that are not at the welcome screen', () => {
  it('a device with a household of its own: what using the one in iCloud removes is in the answer', async () => {
    const ck = new FakeCloudKit()
    await ownerDevice(ck)
    const phone = await makeDevice(ck, { name: 'phone', user: 'owner', scope: 'private' })
    await seedHousehold(phone, 'h-phone')
    await phone.insert('albums', { id: 'a1', household_id: 'h-phone', title: 'Trip' })
    const r = found(await lookOnly(ck, phone, await launch(ck, phone)))
    expect(r.householdId).toBe('h1')
    expect(r.impact).toMatchObject({ hasHousehold: true, sameHousehold: false, albums: 1 })
    expect(r.impact.pending).toBeGreaterThan(0)
  })

  it('a device that syncs already asks iCloud nothing: its own household, or another one', async () => {
    const ck = new FakeCloudKit()
    const { ipad, rt } = await ownerDevice(ck)
    const from = ck.calls.length
    expect(await rt.lookInICloud()).toEqual({ kind: 'already_joined' })
    const status = JSON.parse((await ipad.kv('sync.status'))!) as Record<string, unknown>
    await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.status'`, [JSON.stringify({ ...status, paused: 'household_mismatch' })])
    expect(await rt.lookInICloud()).toEqual({ kind: 'sync_on' })
    await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.status'`, [JSON.stringify(status)])
    await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.zone'`, [JSON.stringify({ scope: 'shared', zoneName: 'household', ownerName: 'someone' } satisfies ZoneRef & { scope: string })])
    expect(await rt.lookInICloud()).toEqual({ kind: 'sync_on' })
    expect(ck.calls.length).toBe(from)
  })

  it('an invited parent\'s device finds nothing in its own iCloud; before and after it accepted, the invitation is what works', async () => {
    const ck = new FakeCloudKit()
    const { rt: owner } = await ownerDevice(ck)
    ck.onShareSheet = (ref) => ck.invite(ref, 'parent2')
    await owner.invite(null)
    const { phone, rt } = await newDevice(ck, 'parent2')
    expect(await lookOnly(ck, phone, rt)).toEqual({ kind: 'not_found' })
    ck.tapLink('parent2', ck.shareOf(ownerZone('owner'))!.url)
    const inv = (await rt.checkInvitations())!
    expect(await rt.previewInvitation(inv)).toMatchObject({ kind: 'ask' })
    expect((await rt.joinInvitation(inv)).kind).toBe('joined')
    expect((await phone.all('households')).map((h) => h.id)).toEqual(['h1'])

    // Another device of that parent: the household is in the shared database, and the answer says so.
    const second = await newDevice(ck, 'parent2')
    expect(await lookOnly(ck, second.phone, second.rt)).toEqual({ kind: 'not_found', shared: true })
  })

  it('an invitation to the own household, on a new device: it is said, and the household is there without it', async () => {
    const ck = new FakeCloudKit()
    const { rt: owner } = await ownerDevice(ck)
    ck.onShareSheet = (ref) => ck.invite(ref, 'parent2')
    await owner.invite(null)
    // The link is tapped on the new device; the fake's slot is one per account.
    owner.stop()
    const { phone, rt } = await newDevice(ck)
    ck.tapLink('owner', ck.shareOf(ownerZone('owner'))!.url)
    expect(await rt.previewInvitation((await rt.checkInvitations())!)).toEqual({ kind: 'own_household' })
    expect(found(await lookOnly(ck, phone, rt)).householdId).toBe('h1')
  })
})
