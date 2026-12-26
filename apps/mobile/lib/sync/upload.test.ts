/**
 * Turning sync on, the resumable first upload and Replace
 * (docs/specs/household-sync.md 7.2, 8.1 step 6, 11.2), on devices that share
 * the owner's Apple ID and against FakeCloudKit.
 */
import { describe, expect, it, vi } from 'vitest'
import { SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, seedHousehold, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { createSyncScheduler } from './scheduler'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { eraseAll, exportJson, importBackup } = await import('../db/backup')

/** The sync shape of a build newer than this one. */
const NEWER_SHAPE = SYNC_SHAPE_VERSION + 1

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
    // Which upload stopped is not known after an erase, so a person is asked (#432).
    expect(await a.engine.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: true })
    expect(await a.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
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
    // Eleven minutes later there was no other heartbeat.
    b.clock = a.clock + 11 * 60_000
    expect(await b.engine.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: false })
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
    expect(await b.engine.turnOn()).toEqual({ kind: 'busy' })
    b.clock = a.clock + 11 * 60_000
    expect(await b.engine.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: false })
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
    // A newer build (the next sync shape) edited the list.
    const newer = { ...(await phone.get('lists', 'l1'))!, name: 'From a newer build', icon: 'cart' }
    putRow(ck, zone, 'lists', newer, `2026-12-01T12:00:00.000Z|dev-new`, NEWER_SHAPE)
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
    putRow(ck, zone, 'lists', newer, `2026-12-01T12:00:00.000Z|dev-new`, NEWER_SHAPE)
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(ck.rows(zone)['lists:l1']).toEqual(newer)
    expect(ck.record(zone, 'lists:l1')?.fields.shape).toBe(NEWER_SHAPE)
  })

  it('paused for a newer shape, later runs on the same build call nothing (no zone fetch, no heartbeat); another build tries again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const other = await makeDevice(ck, { name: 'other', user: 'owner', scope: 'private' })
    await seedHousehold(other)
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    putRow(ck, zone, 'lists', { ...(await phone.get('lists', 'l1'))!, icon: 'cart' }, `2026-12-01T12:00:00.000Z|dev-new`, NEWER_SHAPE)
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(await other.engine.turnOn()).toEqual({ kind: 'busy' })
    // The scheduler keeps running it every minute: nothing is fetched or saved.
    const from = ck.calls.length
    for (let i = 0; i < 11; i++) {
      ipad.tick(60_000)
      expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    }
    expect(ck.calls.length).toBe(from)
    // Without a heartbeat, another of the owner's devices sees the upload as stopped and can replace it (7.2 step 4).
    other.clock = ipad.clock
    expect(await other.engine.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h1', mine: false })
    // An app update tries again: still paused on a build that does not know the shape, resumed on one that does.
    ipad.remake({ build: '2' })
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(ck.calls.length).toBeGreaterThan(from)
    ipad.remake({ build: '3', codec: { shape: NEWER_SHAPE, upgrades: { ...SYNC_ROW_UPGRADES, [NEWER_SHAPE]: (_t, row) => row } } })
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

  it("a dinner here on a day whose dinner in the zone this device does not have: the zone's dinner is deleted before the new one is saved, so a device syncing in between folds nothing away (#285)", async () => {
    for (const batchSize of [200, 1]) {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, { ipad: { engine: { batchSize } } })
      await turnOffSync(ipad.db)
      // While the iPad is off: it plans Monday's dinner Y; the phone plans Monday's dinner P later, with its event.
      await ipad.insert('meals', { id: 'Y', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
      phone.clock += 60_000
      await phone.insert('meals', { id: 'P', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
      await phone.insert('events', { id: 'EP', household_id: 'h1', title: 'Pizza', start_time: '2026-12-07T18:00:00', meal_id: 'P' })
      await phone.insert('event_members', { id: 'emP', event_id: 'EP', member_id: 'm1' })
      await syncUntilQuiet([phone])
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      // The phone syncs before every batch the iPad sends.
      ck.onBefore(async (call) => {
        if (call.method === 'modifyAtomic' && call.user === 'owner') await phone.sync()
      })
      const from = ck.calls.length
      expect(await ipad.upload(), `batch ${batchSize}`).toEqual({ kind: 'uploaded' })
      ck.onBefore(null)
      const flat = sentNames(ck, 'owner', from).flat()
      // The family of the lacked dinner goes children first, ahead of the dinner taking its day.
      expect(flat.indexOf('event_members:emP')).toBeLessThan(flat.indexOf('events:EP'))
      expect(flat.indexOf('events:EP')).toBeLessThan(flat.indexOf('meals:P'))
      expect(flat.indexOf('meals:P')).toBeLessThan(flat.indexOf('meals:Y'))
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.all('meals')).map((m) => m.id), `${d.name} batch ${batchSize}`).toEqual(['Y'])
        expect(await d.all('events'), d.name).toEqual([])
        expect(await d.quarantine(), d.name).toEqual([])
      }
      expect(ck.rowNames(zone).filter((n) => /^(meals|events|event_members):/.test(n))).toEqual(['meals:Y'])
    }
  })

  it('moved dinners: a chain of moves, a swap and a dinner moved with a new one on its old day, sent in small batches while another device syncs in between: nothing is folded away (#285)', async () => {
    // A record per batch; and batches of 4 halved into requests of 2, which never split the swap.
    for (const [batchSize, itemLimit] of [
      [1, 400],
      [4, 2],
    ]) {
      const ck = new FakeCloudKit()
      ck.itemLimit = itemLimit
      const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
      const { ipad, phone } = await makePair(ck, {
        ipad: { engine: { batchSize } },
        seed: async (d) => {
          for (const [i, id] of ['m1', 'm3', 'm4', 'm5', 'm6'].entries()) {
            await d.insert('meals', { id, household_id: 'h1', date: days[i], meal_type: 'dinner', title: `Dinner ${id}` })
          }
        },
      })
      await turnOffSync(ipad.db)
      // m1 moves to Sunday and a new dinner (sorted first) takes Monday.
      await ipad.update('meals', 'm1', { date: days[6] })
      await ipad.insert('meals', { id: 'a0', household_id: 'h1', date: days[0], meal_type: 'dinner', title: 'New' })
      // m3 and m4 swap Tuesday and Wednesday (through Saturday, as the app has to).
      await ipad.update('meals', 'm3', { date: days[5] })
      await ipad.update('meals', 'm4', { date: days[1] })
      await ipad.update('meals', 'm3', { date: days[2] })
      // A chain: m5 moves from Thursday to Saturday, and m6 from Friday to Thursday.
      await ipad.update('meals', 'm5', { date: days[5] })
      await ipad.update('meals', 'm6', { date: days[3] })
      const want = (await ipad.all('meals')).map((m) => [m.id, m.date])
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      ck.onBefore(async (call) => {
        if (call.method === 'modifyAtomic' && call.user === 'owner') await phone.sync()
      })
      const from = ck.calls.length
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onBefore(null)
      const batches = sentNames(ck, 'owner', from)
      const batchOf = (n: string) => batches.findIndex((b) => b.includes(n))
      // The swap goes in one atomic batch; a moved dinner no later than the one taking its day; nothing is held back.
      expect(batchOf('meals:m3')).toBe(batchOf('meals:m4'))
      expect(batchOf('meals:m1')).toBeLessThanOrEqual(batchOf('meals:a0'))
      expect(batchOf('meals:m5')).toBeLessThanOrEqual(batchOf('meals:m6'))
      if (batchSize === 1) expect(batchOf('meals:m1')).toBeLessThan(batchOf('meals:a0'))
      expect(await ipad.kv('sync.heldBack')).toBeNull()
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.all('meals')).map((m) => [m.id, m.date]), `${d.name} batch ${batchSize}`).toEqual(want)
        expect(await d.quarantine()).toEqual([])
      }
    }
  })

  it('a rotation of dinners larger than one request cannot go as one group: it waits, nothing is folded, and the push sends it after the Replace', async () => {
    const ck = new FakeCloudKit()
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const { ipad, phone } = await makePair(ck, {
      ipad: { engine: { batchSize: 1, maxGroup: 2 } },
      seed: async (d) => {
        for (const [i, id] of ['m1', 'm2', 'm3'].entries()) await d.insert('meals', { id, household_id: 'h1', date: days[i], meal_type: 'dinner', title: `Dinner ${id}` })
      },
    })
    await turnOffSync(ipad.db)
    // Each dinner moves one day on, the last to the first day (through a free day, as the app has to).
    await ipad.update('meals', 'm3', { date: days[3] })
    await ipad.update('meals', 'm2', { date: days[2] })
    await ipad.update('meals', 'm1', { date: days[1] })
    await ipad.update('meals', 'm3', { date: days[0] })
    const want = (await ipad.all('meals')).map((m) => [m.id, m.date])
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'owner') await phone.sync()
    })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    ck.onBefore(null)
    // The zone still has the old days; the rotation waits in the log, not held back.
    expect(Object.entries(ck.rows(zone)).filter(([n]) => n.startsWith('meals:')).map(([n, r]) => [n, (r as { date: string }).date])).toEqual([
      ['meals:m1', days[0]],
      ['meals:m2', days[1]],
      ['meals:m3', days[2]],
    ])
    expect(await ipad.kv('sync.heldBack')).toBeNull()
    ipad.remake({ batchSize: 200 })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.all('meals')).map((m) => [m.id, m.date]), d.name).toEqual(want)
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('a moved dinner whose save CloudKit refuses, and a new dinner on its old day sorted before it: the new dinner is not sent before the hold is known; it waits with the held one (#285)', async () => {
    for (const [batchSize, itemLimit] of [
      [1, 400],
      [4, 2],
    ]) {
      const ck = new FakeCloudKit()
      ck.itemLimit = itemLimit
      const { ipad, phone } = await makePair(ck, {
        ipad: { engine: { batchSize } },
        seed: async (d) => {
          await d.insert('meals', { id: 'm1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
        },
      })
      await turnOffSync(ipad.db)
      await ipad.update('meals', 'm1', { date: '2026-12-08' })
      await ipad.insert('meals', { id: 'a0', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:m1', op: 'save', times: 1_000_000 })
      ck.onBefore(async (call) => {
        if (call.method === 'modifyAtomic' && call.user === 'owner') await phone.sync()
      })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onBefore(null)
      ck.clearInjections()
      expect(ck.rows(zone)['meals:m1']).toMatchObject({ date: '2026-12-07' })
      expect(ck.rowNames(zone)).not.toContain('meals:a0')
      await syncUntilQuiet([phone, ipad])
      expect((await phone.all('meals')).map((m) => [m.id, m.date])).toEqual([['m1', '2026-12-07']])
      // Edited, m1 goes, and a0 with it.
      await ipad.update('meals', 'm1', { title: 'Tacos again' })
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect((await d.all('meals')).map((m) => [m.id, m.date]), `${d.name} batch ${batchSize}`).toEqual([
          ['a0', '2026-12-07'],
          ['m1', '2026-12-08'],
        ])
        expect(await d.quarantine()).toEqual([])
      }
    }
  })

  it("a held-back redemption whose record in the zone still names a reward this device deleted: the reward's deletion waits in the log instead of leaving a dangling reference (#285)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Ice cream', star_cost: 3 })
        await d.insert('reward_redemptions', { id: 'rd1', reward_id: 'rw1', member_id: 'm2', stars_spent: 3 })
      },
    })
    await turnOffSync(ipad.db)
    // Off: the reward is deleted here (the redemption's reward_id is cleared, ON DELETE SET NULL).
    await ipad.remove('rewards', 'rw1')
    expect(await ipad.get('reward_redemptions', 'rd1')).toMatchObject({ reward_id: null })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'reward_redemptions:rd1', op: 'save', times: 1_000_000 })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    // The zone keeps the reward the held-back redemption's record still names.
    expect(ck.rows(zone)['reward_redemptions:rd1']).toMatchObject({ reward_id: 'rw1' })
    expect(ck.rowNames(zone)).toContain('rewards:rw1')
    expect(await ipad.changeLog()).toEqual(expect.arrayContaining([{ table_name: 'rewards', row_id: 'rw1', op: 'D' }]))
    expect((await ipad.sync()).kind).toBe('ok')
    expect(JSON.parse((await ipad.kv('sync.status'))!)).toMatchObject({ heldBack: 1, deletionsWaiting: 1 })
    expect(ck.rowNames(zone)).toContain('rewards:rw1')
    // A device that joins now quarantines nothing.
    const c = await makeDevice(ck, { name: 'c', user: 'owner', scope: 'private' })
    expect((await c.engine.join(zone)).kind).toBe('joined')
    expect(await c.quarantine()).toEqual([])
    await syncUntilQuiet([phone, c])
    expect(await phone.quarantine()).toEqual([])
    // Once the redemption goes (edited, CloudKit takes it), the reward's deletion follows.
    ck.clearInjections()
    await ipad.update('reward_redemptions', 'rd1', { status: 'approved' })
    await syncUntilQuiet([ipad, phone, c])
    expect(ck.rowNames(zone)).not.toContain('rewards:rw1')
    for (const d of [ipad, phone, c]) {
      expect(await d.get('rewards', 'rw1'), d.name).toBeNull()
      expect(await d.get('reward_redemptions', 'rd1'), d.name).toMatchObject({ reward_id: null, status: 'approved' })
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('turned off before that deletion is sent: the reward stays in the household and comes back here on joining; nothing dangles (#285)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Ice cream', star_cost: 3 })
        await d.insert('reward_redemptions', { id: 'rd1', reward_id: 'rw1', member_id: 'm2', stars_spent: 3 })
      },
    })
    await turnOffSync(ipad.db)
    await ipad.remove('rewards', 'rw1')
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'reward_redemptions:rd1', op: 'save', times: 1_000_000 })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await turnOffSync(ipad.db)
    expect((await ipad.engine.join(zone)).kind).toBe('joined')
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await d.get('rewards', 'rw1'), d.name).not.toBeNull()
      expect(await d.get('reward_redemptions', 'rd1'), d.name).toMatchObject({ reward_id: 'rw1' })
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it("a held-back override whose record in the zone still names the old master of a series split made while off: the master's deletion waits, so no device's cascade removes the override (#285, #286)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone: z } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Far field', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
        await d.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
      },
    })
    await turnOffSync(ipad.db)
    await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    await ipad.remove('events', 'S')
    expect(await ipad.engine.replace(z)).toEqual({ kind: 'uploading', mode: 'replace' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:O', op: 'save', times: 1_000_000 })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.rows(z)['events:O']).toMatchObject({ recurrence_parent_id: 'S' })
    expect(ck.rowNames(z)).toContain('events:S')
    await syncUntilQuiet([phone, ipad])
    expect(await phone.get('events', 'O')).toMatchObject({ recurrence_parent_id: 'S' })
    expect(await phone.get('event_members', 'emO')).not.toBeNull()
    const c = await makeDevice(ck, { name: 'c', user: 'owner', scope: 'private' })
    expect((await c.engine.join(z)).kind).toBe('joined')
    expect(await c.quarantine()).toEqual([])
    ck.clearInjections()
    await ipad.update('events', 'O', { title: 'Far field, again' })
    await syncUntilQuiet([ipad, phone, c])
    for (const d of [ipad, phone, c]) {
      expect((await d.all('events')).map((e) => `${e.id}<${e.recurrence_parent_id ?? '-'}`), d.name).toEqual(['N<-', 'O<N'])
      expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emO'])
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(ck.rowNames(z)).not.toContain('events:S')
  })

  // The other direction of the narrowing (#342): only an override keeps the events deletions back. A held-back
  // series master's record in the zone names no master, so the Replace still deletes the old master of a split
  // made while off (deleted in step 4, after the moved override is saved: its zone version names that master).
  it("a held-back series master whose record stays in the zone does not keep back the events deletions: the old master of a split made while off is deleted by the Replace (#342)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone: z } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Far field', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
        await d.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
        await d.insert('events', { id: 'T', household_id: 'h1', title: 'Swim', start_time: '2026-12-03T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      },
    })
    await turnOffSync(ipad.db)
    // While off: a split that deletes S and moves O to N, and an edit of another series T.
    await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    await ipad.remove('events', 'S')
    await ipad.update('events', 'T', { title: 'Swim (pool B)' })
    expect(await ipad.engine.replace(z)).toEqual({ kind: 'uploading', mode: 'replace' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:T', op: 'save', times: 1_000_000 })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(Object.keys(JSON.parse((await ipad.kv('sync.heldBack')) ?? '{}'))).toEqual(['events:T'])
    expect(ck.rows(z)['events:T']).toMatchObject({ title: 'Swim' })
    expect(ck.rows(z)['events:O']).toMatchObject({ recurrence_parent_id: 'N' })
    // S's deletion went in the Replace itself, not left in the log for the push.
    expect(ck.rowNames(z)).not.toContain('events:S')
    expect((await ipad.changeLog()).filter((e) => e.table_name === 'events' && e.row_id === 'S')).toEqual([])
    await syncUntilQuiet([phone, ipad])
    expect((await phone.all('events')).map((e) => `${e.id}<${e.recurrence_parent_id ?? '-'}`)).toEqual(['N<-', 'O<N', 'T<-'])
    expect(await phone.get('event_members', 'emO')).not.toBeNull()
    // Once T goes (after the update), every device has the iPad's data.
    ck.clearInjections()
    ipad.remake({ build: '2' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.all('events')).map((e) => `${e.id}<${e.recurrence_parent_id ?? '-'}:${e.title}`), d.name).toEqual(['N<-:Soccer', 'O<N:Far field', 'T<-:Swim (pool B)'])
      expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emO'])
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(await ipad.changeLog()).toEqual([])
  })

  it('a Replace that stops and runs again: what another device changed between the runs in rows already saved still reaches this device (the first run\'s token stays)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { ipad: { engine: { batchSize: 1 } } })
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    // The first run stops after the list item is saved (the rewards after it fail).
    await ipad.insert('rewards', { id: 'rw9', household_id: 'h1', title: 'Late', star_cost: 1 })
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: 'rewards:rw9', retryAfterSeconds: 1 })
    expect(await ipad.engine.run()).toMatchObject({ kind: 'error', code: 'serviceUnavailable' })
    expect(ck.rowNames(zone)).toContain('list_items:li1')
    // Meanwhile the phone, having pulled them, deletes the item and renames the list, both saved by that first run.
    expect((await phone.sync()).kind).toBe('ok')
    await phone.remove('list_items', 'li1')
    await phone.update('lists', 'l1', { name: 'Shops' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await d.get('list_items', 'li1'), d.name).toBeNull()
      expect((await d.get('lists', 'l1'))?.name, d.name).toBe('Shops')
      expect(await d.get('rewards', 'rw9'), d.name).not.toBeNull()
    }
  })

  it('a Replace brings back a list the phone deleted, under a name its stricter build refuses: the item waits for the list instead of being deleted as an orphan', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'lists' && String(row.name).includes('X') ? 'stricter' : null)
    const { ipad, phone } = await makePair(ck, { phone: { engine: { extraValidate: strict } } })
    await turnOffSync(ipad.db)
    // While the iPad is off the phone deletes the list (and its item); the iPad renames it.
    await phone.remove('lists', 'l1')
    await syncUntilQuiet([phone])
    await ipad.update('lists', 'l1', { name: 'Groceries X' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet([phone, ipad])
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['list_items:li1', 'parent_unknown'],
      ['lists:l1', 'invalid'],
    ])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.get('lists', 'l1'))?.name, d.name).toBe('Groceries X')
      expect(await d.get('list_items', 'li1'), d.name).not.toBeNull()
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  // Convergence seed 130224 (#312): a member given to a chore (an event) that another device deleted, then a Replace that has it.
  it.each([
    { parent: 'tasks', id: 't9', row: { title: 'Laundry' }, link: 'task_members', key: 'task_id' },
    { parent: 'events', id: 'e9', row: { title: 'Soccer', start_time: '2026-12-02T17:00:00' }, link: 'event_members', key: 'event_id' },
  ])('$link: a Replace brings back what the phone deleted, as the iPad has it; a member the tablet added meanwhile goes with the deletion if the tablet pulled it, and stays if it did not (#312)', async ({ parent, id, row, link, key }) => {
    // Why the tablet's sync pulls a second time: a save that conflicts with the Replace's, or one of a record the
    // Replace deleted (unknownItem, as in the seed). null: the Replace is done before the tablet pulls at all.
    for (const again of ['conflict', 'unknownItem', null] as const) {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert(parent, { id, household_id: 'h1', ...row })
          await d.insert(link, { id: 'kept', [key]: id, member_id: 'm1' })
        },
      })
      const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
      expect((await tablet.engine.join(zone)).kind).toBe('joined')
      await turnOffSync(ipad.db)
      // An item the iPad never gets, so its Replace deletes it.
      await phone.insert('list_items', { id: 'li9', list_id: 'l1', text: 'Eggs' })
      await syncUntilQuiet([phone, tablet])
      await phone.remove(parent, id)
      expect((await phone.sync()).kind).toBe('ok')
      // The tablet has not heard of the deletion.
      await tablet.insert(link, { id: 'late', [key]: id, member_id: 'm2' })
      if (again === 'unknownItem') await tablet.update('list_items', 'li9', { text: 'Brown eggs' })
      else await tablet.update('lists', 'l1', { name: 'Shops' })
      const replace = async () => {
        expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
        expect((await ipad.upload()).kind).toBe('uploaded')
      }
      if (again) {
        const answer = again === 'conflict' ? 'serverRecordChanged' : 'unknownItem'
        let answersBefore = 0
        let armed = true
        ck.onBefore(async (call) => {
          if (!armed || call.method !== 'modifyAtomic') return
          armed = false
          // Delete wins (8.4): the parent went, and with it both member rows, the one never sent included.
          expect(await tablet.get(parent, id)).toBeNull()
          expect(await tablet.all(link)).toEqual([])
          await replace()
          answersBefore = ck.stats[answer]
        })
        expect((await tablet.sync()).kind).toBe('ok')
        ck.onBefore(null)
        expect(armed).toBe(false)
        expect(ck.stats[answer], again).toBeGreaterThan(answersBefore)
        expect(await tablet.get(parent, id)).not.toBeNull()
      } else await replace()
      await syncUntilQuiet([tablet, ipad, phone])
      const members = again ? ['kept'] : ['kept', 'late']
      for (const d of [ipad, phone, tablet]) {
        const where = `${d.name}, ${again ? `deletion pulled, then ${again}` : 'deletion not pulled'}`
        expect(await d.get(parent, id), where).not.toBeNull()
        expect((await d.all(link)).map((x) => x.id), where).toEqual(members)
        expect(await d.changeLog(), where).toEqual([])
        expect(await d.quarantine(), where).toEqual([])
      }
      expect(ck.rowNames(zone).filter((n) => n.startsWith(`${link}:`))).toEqual(members.map((m) => `${link}:${m}`))
    }
  })

  it('a deletion CloudKit refuses for good does not wedge the Replace: the push gets it and pauses on it, and a dinner here on its day waits for it (#290)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await turnOffSync(ipad.db)
    // While the iPad is off the phone plans a dinner; the iPad plans its own dinner on that day, another, and a pantry item.
    await phone.insert('meals', { id: 'mL', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Phone' })
    expect((await phone.sync()).kind).toBe('ok')
    await ipad.insert('meals', { id: 'mK', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Same day' })
    await ipad.insert('meals', { id: 'mI', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'iPad' })
    await ipad.insert('pantry_items', { id: 'pI', household_id: 'h1', name: 'Rice', name_key: 'rice' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:mL', op: 'delete', times: 1_000_000 })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(await ipad.kv('sync.upload')).toBeNull()
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['pantry_items:pI', 'meals:mL']))
    // mL's record still holds its day, and the push sends that deletion ahead of the table's saves: the
    // dinners wait for it in the log, with it, as they would for a held-back dinner (8.1 step 3).
    expect(ck.rowNames(zone)).not.toContain('meals:mK')
    expect(ck.rowNames(zone)).not.toContain('meals:mI')
    expect((await ipad.changeLog()).filter((e) => e.table_name === 'meals')).toEqual(
      expect.arrayContaining([
        { table_name: 'meals', row_id: 'mL', op: 'D' },
        { table_name: 'meals', row_id: 'mK', op: 'U' },
        { table_name: 'meals', row_id: 'mI', op: 'U' },
      ])
    )
    // The push sends the deletion first; it is refused, and the device pauses on it on the third cycle.
    const kinds: string[] = []
    for (let i = 0; i < 3; i++) {
      ipad.tick(120_000)
      kinds.push((await ipad.sync()).kind)
    }
    expect(kinds).toEqual(['error', 'error', 'paused'])
    expect(JSON.parse((await ipad.kv('sync.status'))!)).toMatchObject({ paused: 'deletion_refused', pausedRecord: 'meals:mL' })
    expect(ck.rowNames(zone)).not.toContain('meals:mK')
    // CloudKit takes it: the deletion goes, then the dinner on that day, and nothing is folded.
    ck.clearInjections()
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.all('meals')).map((m) => [m.id, m.date]), d.name).toEqual([
        ['mI', '2026-12-08'],
        ['mK', '2026-12-07'],
      ])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('records of tables outside the synced set (a later build\'s table) are never deleted by Replace (F4)', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await makePair(ck)
    putRow(ck, zone, 'gadgets', { id: 'g1', household_id: 'h1', name: 'Trip' }, `2026-12-01T12:00:00.000Z|dev-new`)
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.rowNames(zone)).toContain('gadgets:g1')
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
