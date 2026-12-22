/**
 * Turning sync on, the resumable first upload and Replace
 * (docs/specs/household-sync.md 7.2, 8.1 step 6, 11.2), on devices that share
 * the owner's Apple ID and against FakeCloudKit.
 */
import { describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, seedHousehold, syncUntilQuiet, type SimDevice } from './testing/device'
import { createSyncScheduler } from './scheduler'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { eraseAll, exportJson, importBackup } = await import('../db/backup')

const zone = ownerZone('owner')

/** The rows of the synced tables a device has, as record names. */
async function localNames(d: SimDevice): Promise<string[]> {
  const out: string[] = []
  for (const t of ['households', 'members', 'tasks', 'lists', 'list_items', 'rewards']) {
    for (const r of await d.all(t)) out.push(`${t}:${r.id}`)
  }
  return out.sort()
}

async function ownerWithRows(ck: FakeCloudKit, name: string, rows = 10, opts: Partial<Parameters<typeof makeDevice>[1]> = {}) {
  const d = await makeDevice(ck, { name, user: 'owner', scope: 'private', engine: { batchSize: 3 }, ...opts })
  await seedHousehold(d)
  for (let i = 0; i < rows; i++) await d.insert('rewards', { id: `rw-${name}-${i}`, household_id: 'h1', title: `R${i}`, star_cost: 1 })
  return d
}

describe('turning sync on', () => {
  it('two devices on the same Apple ID at once: one Meta, one household; the second is told another device is uploading, then asked which copy to keep', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a')
    const b = await ownerWithRows(ck, 'b')
    const [ra, rb] = await Promise.all([a.engine.turnOn(), b.engine.turnOn()])
    expect([ra.kind, rb.kind].sort()).toEqual(['busy', 'uploading'])
    const [winner, loser] = ra.kind === 'uploading' ? [a, b] : [b, a]
    expect(await loser.kv('sync.enabled')).toBeNull()
    expect(ck.meta(zone)?.uploader).toBe(winner.deviceId)
    expect(await winner.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(await loser.engine.turnOn()).toEqual({ kind: 'choose', zone, householdId: 'h1' })
    expect(ck.rowNames(zone)).toEqual(await localNames(winner))
  })

  it('without an iCloud account the device is told so and nothing changes', async () => {
    const ck = new FakeCloudKit()
    ck.accountStatuses.set('owner', 'noAccount')
    const a = await ownerWithRows(ck, 'a', 1)
    expect(await a.engine.turnOn()).toEqual({ kind: 'no_account', status: 'noAccount' })
    expect(await a.kv('sync.enabled')).toBeNull()
    expect(ck.calls.map((c) => c.method)).toEqual(['accountStatus'])
  })

  it('a first upload killed part way resumes from the marker through the scheduler, with no duplicate saves; Meta.ready is set only at the end', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 10)
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
    let saves = 0
    ck.onAfter((c) => {
      if (c.method === 'modifyAtomic' && ++saves === 2) throw new Error('killed')
    })
    await expect(a.engine.run()).rejects.toThrow('killed')
    ck.onAfter(null)
    expect(ck.meta(zone)?.ready).toBe(0)
    expect(await a.kv('sync.upload')).not.toBeNull()
    const savedSoFar = ck.rowNames(zone)
    expect(savedSoFar.length).toBe(6) // two batches of 3 reached iCloud; the second was never acknowledged
    const tags = Object.fromEntries(savedSoFar.map((n) => [n, ck.record(zone, n)!.changeTag]))

    // The app is opened again: the scheduler resumes the upload without a tap.
    const scheduler = createSyncScheduler({ db: a.db, run: () => a.engine.run(), isBlocked: () => false, setTimer: () => null, clearTimer: () => undefined })
    expect(await scheduler.runNow()).toEqual({ kind: 'uploaded' })
    scheduler.stop()
    expect(await a.kv('sync.upload')).toBeNull()
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(ck.rowNames(zone)).toEqual(await localNames(a))
    // The batch saved before the crash was recognised as this device's own, not saved again.
    for (const [n, tag] of Object.entries(tags)) expect(ck.record(zone, n)!.changeTag, n).toBe(tag)
    expect(await a.changeLog()).toEqual([])
    // The first cycle afterwards changes nothing.
    expect(await a.sync()).toMatchObject({ kind: 'ok', applied: 0, pushed: 0 })
  })

  it('edits made during the upload are pushed next', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 6)
    await a.engine.turnOn()
    let n = 0
    ck.onBefore(async (c) => {
      if (c.method === 'modifyAtomic' && ++n === 2) {
        await a.update('lists', 'l1', { name: 'Edited during upload' })
        await a.insert('list_items', { id: 'li-late', list_id: 'l1', text: 'Late' })
      }
    })
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    ck.onBefore(null)
    expect((await a.changeLog()).map((e) => e.row_id).sort()).toEqual(['l1', 'li-late'])
    await a.sync()
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Edited during upload' })
    expect(ck.rowNames(zone)).toContain('list_items:li-late')
    expect(await a.changeLog()).toEqual([])
  })
})

describe('an upload that stopped', () => {
  it('Turn off during the first upload, then Turn on again: it starts over through Replace; the zone ends with exactly this device\'s rows', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 10)
    await a.engine.turnOn()
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: /rw-a-5/ })
    expect(await a.engine.run()).toMatchObject({ kind: 'error' })
    expect(ck.meta(zone)?.ready).toBe(0)
    await turnOffSync(a.db)
    // Changes while off: a reward deleted (its record is already in iCloud), a list added.
    await a.remove('rewards', 'rw-a-0')
    await a.insert('lists', { id: 'l2', household_id: 'h1', name: 'New' })
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.meta(zone)).toMatchObject({ ready: 1, uploader: a.deviceId })
    expect(ck.rowNames(zone)).toEqual(await localNames(a))
    expect(ck.rowNames(zone)).not.toContain('rewards:rw-a-0')
  })

  it('Erase all data during the first upload, then Turn on: Replace leaves the new household only', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 10)
    await a.engine.turnOn()
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: /rw-a-5/ })
    await a.engine.run()
    expect(ck.rowNames(zone).length).toBeGreaterThan(3)
    await eraseAll(a.db)
    expect(await a.kv('sync.enabled')).toBeNull()
    await a.insert('households', { id: 'h2', name: 'Fresh start', timezone: 'Europe/Paris' })
    await a.insert('members', { id: 'n1', household_id: 'h2', name: 'New', color: '#123456' })
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.rowNames(zone)).toEqual(['households:h2', 'members:n1'])
    expect(ck.meta(zone)).toMatchObject({ ready: 1, householdId: 'h2' })
  })

  it('a stalled upload (old heartbeat): another device on the Apple ID is offered Replace; afterwards the first device stops and turns sync off with a notice', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 10)
    const b = await ownerWithRows(ck, 'b', 2)
    await a.engine.turnOn()
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: /rw-a-5/ })
    await a.engine.run()
    // With a fresh heartbeat: still uploading, and nothing changes.
    b.clock = a.clock + 60_000
    expect(await b.engine.turnOn()).toEqual({ kind: 'busy' })
    expect(await b.kv('sync.enabled')).toBeNull()
    // Eleven minutes later the heartbeat is stale.
    b.clock = a.clock + 11 * 60_000
    expect(await b.engine.turnOn()).toEqual({ kind: 'stalled', zone })
    expect(await b.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await b.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.meta(zone)).toMatchObject({ ready: 1, uploader: b.deviceId })
    expect(ck.rowNames(zone)).toEqual(await localNames(b))
    // The first device runs again: it stops uploading, turns sync off with a notice, keeps its data.
    const before = await localNames(a)
    expect(await a.engine.run()).toEqual({ kind: 'turned_off', notice: 'upload_taken_over' })
    expect(await a.kv('sync.enabled')).toBeNull()
    expect(JSON.parse((await a.kv('sync.status'))!)).toMatchObject({ notice: 'upload_taken_over' })
    expect(await localNames(a)).toEqual(before)
  })

  it('Delete the household from iCloud: the zone goes, local data stays, sync is off', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 2)
    const b = await ownerWithRows(ck, 'b', 2)
    await a.engine.turnOn()
    b.clock = a.clock + 11 * 60_000
    expect(await b.engine.turnOn()).toEqual({ kind: 'stalled', zone })
    await b.engine.deleteHouseholdFromCloud(zone)
    expect(ck.zone(zone)).toBeUndefined()
    expect(await b.kv('sync.enabled')).toBeNull()
    expect((await b.all('rewards')).length).toBe(2)
    expect(await b.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
  })

  it('two devices choose Replace at once: one claims Meta, the other gets the conflict and is asked again', async () => {
    const ck = new FakeCloudKit()
    const a = await ownerWithRows(ck, 'a', 2)
    await a.engine.turnOn()
    await a.upload()
    const b = await ownerWithRows(ck, 'b', 2)
    const c = await ownerWithRows(ck, 'c', 2)
    const [rb, rc] = await Promise.all([b.engine.replace(zone), c.engine.replace(zone)])
    expect([rb.kind, rc.kind].sort()).toEqual(['conflict', 'uploading'])
    const [winner, loser] = rb.kind === 'uploading' ? [b, c] : [c, b]
    expect(await loser.kv('sync.enabled')).toBeNull()
    expect(await winner.upload()).toEqual({ kind: 'uploaded' })
    expect(await loser.engine.turnOn()).toEqual({ kind: 'choose', zone, householdId: 'h1' })
  })
})

describe('Replace iCloud with this device\'s data', () => {
  it('a record of a newer sync shape in the zone: Replace is refused with update_required, and nothing changes (F4)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    // A newer build (shape 2) edited the list.
    const newer = { ...(await phone.get('lists', 'l1'))!, name: 'From a newer build', icon: 'cart' }
    putRow(ck, zone, 'lists', newer, `2026-12-01T12:00:00.000Z|dev-new`, 2)
    await turnOffSync(ipad.db)
    const before = { meta: ck.meta(zone), rows: ck.rows(zone) }
    expect(await ipad.engine.turnOn()).toEqual({ kind: 'choose', zone, householdId: 'h1' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'update_required' })
    expect(ck.meta(zone)).toEqual(before.meta)
    expect(ck.rows(zone)).toEqual(before.rows)
    expect(await ipad.kv('sync.enabled')).toBeNull()
  })

  it('a newer-shape record lands after Replace was chosen: the upload pauses and overwrites nothing (F4)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    const newer = { ...(await phone.get('lists', 'l1'))!, name: 'From a newer build', icon: 'cart' }
    putRow(ck, zone, 'lists', newer, `2026-12-01T12:00:00.000Z|dev-new`, 2)
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(ck.rows(zone)['lists:l1']).toEqual(newer)
    expect(ck.record(zone, 'lists:l1')?.fields.shape).toBe(2)
  })

  it('paused for a newer shape, later runs on the same build call nothing (no zone fetch, no heartbeat); another build tries again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const other = await makeDevice(ck, { name: 'other', user: 'owner', scope: 'private' })
    await seedHousehold(other)
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    putRow(ck, zone, 'lists', { ...(await phone.get('lists', 'l1'))!, icon: 'cart' }, `2026-12-01T12:00:00.000Z|dev-new`, 2)
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    // The scheduler keeps running it every minute: nothing is fetched or saved.
    const from = ck.calls.length
    for (let i = 0; i < 11; i++) {
      ipad.tick(60_000)
      expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    }
    expect(ck.calls.length).toBe(from)
    // Without a heartbeat, another of the owner's devices sees the upload as stopped and can replace it (7.2 step 4).
    other.clock = ipad.clock
    expect(await other.engine.turnOn()).toEqual({ kind: 'stalled', zone })
    // An app update tries again: still paused on a build that does not know the shape, resumed on one that does.
    ipad.remake({ build: '2' })
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(ck.calls.length).toBeGreaterThan(from)
    ipad.remake({ build: '3', codec: { shape: 2, upgrades: { 2: (_t, row) => row } } })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
  })

  it("Replace holds back a moved dinner whose record stays in the zone: the dinner taking its old day waits with it, then both go together", async () => {
    for (const batchSize of [200, 1]) {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, {
        ipad: { engine: { batchSize } },
        seed: async (d) => {
          await d.insert('meals', { id: 'm1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
        },
      })
      await turnOffSync(ipad.db)
      await ipad.update('meals', 'm1', { date: '2026-12-08' })
      await ipad.insert('meals', { id: 'm2', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:m1', op: 'save' })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      // The zone keeps m1 on Monday, so m2 is not sent on that day.
      expect(ck.rows(zone)['meals:m1']).toMatchObject({ date: '2026-12-07' })
      expect(ck.rowNames(zone)).not.toContain('meals:m2')
      await syncUntilQuiet([phone, ipad])
      expect(ck.rowNames(zone)).not.toContain('meals:m2')
      expect(await phone.quarantine()).toEqual([])
      // Edited, m1 goes, and m2 with it, in one batch.
      await ipad.update('meals', 'm1', { title: 'Tacos again' })
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect((await d.all('meals')).map((m) => [m.id, m.date]), `${d.name} batch ${batchSize}`).toEqual([
          ['m1', '2026-12-08'],
          ['m2', '2026-12-07'],
        ])
        expect(await d.quarantine()).toEqual([])
      }
    }
  })

  it('records of tables outside the synced set (a later phase\'s albums) are never deleted by Replace (F4)', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await makePair(ck)
    putRow(ck, zone, 'albums', { id: 'al1', household_id: 'h1', name: 'Trip' }, `2026-12-01T12:00:00.000Z|dev-new`)
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.rowNames(zone)).toContain('albums:al1')
  })

  it('after restoring an older backup while the cloud has newer edits: the cloud equals this device, records it lacks are deleted, others converge', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const old = await exportJson(ipad.db)
    // Newer edits everywhere, including a removed member (no sticky merge must bring it back).
    await phone.update('lists', 'l1', { name: 'Newer name' })
    await phone.insert('list_items', { id: 'li5', list_id: 'l1', text: 'Newer item' })
    await phone.update('members', 'm2', { deleted_at: phone.iso() })
    await syncUntilQuiet([phone, ipad])
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Newer name')

    await turnOffSync(ipad.db)
    await importBackup(ipad.db, old)
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Groceries')
    const on = await ipad.engine.turnOn()
    expect(on).toEqual({ kind: 'choose', zone, householdId: 'h1' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    const cloud = ck.rows(zone)
    expect(Object.keys(cloud).sort()).toEqual(await localNames(ipad))
    for (const [name, row] of Object.entries(cloud)) {
      const [t, id] = name.split(':')
      expect(row, name).toEqual(await ipad.get(t, id))
    }
    expect(cloud['members:m2']).toMatchObject({ deleted_at: null })
    await syncUntilQuiet([phone, ipad])
    expect(await phone.get('list_items', 'li5')).toBeNull()
    expect((await phone.get('lists', 'l1'))?.name).toBe('Groceries')
    expect((await phone.get('members', 'm2'))?.deleted_at).toBeNull()
  })
})
