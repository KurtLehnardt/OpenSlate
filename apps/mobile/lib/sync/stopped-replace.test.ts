/**
 * Turning sync on again after an upload of this device stopped (docs/specs/household-sync.md 7.2 step 4, 11.1, #432).
 * After a Replace the other devices went on with the household, so a person chooses: merge, or Replace again. A first
 * upload goes on without a question, since nobody else has the household yet.
 */
import { describe, expect, it, vi } from 'vitest'
import { eraseAll, exportJson, importBackup } from '../db/backup'
import { KV_KEYS } from '../db/kv-keys'
import { compactChangeLog } from '../db/migrations'
import { expandEventRows } from '../recurrence'
import { pantryNameKey } from '../pantry-key'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, seedHousehold, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync, waitsForReplace } from './state'
import { SYNC_SHAPE_VERSION } from './codec'
import { STALE_UPLOAD_MS } from './engine'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

const HOUR = 60 * 60_000
const zone = ownerZone('owner')
const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]
const chore = (id: string): Row => ['tasks', { id, household_id: 'h1', title: id }]
const dinner = (id: string, date: string): Row => ['meals', { id, household_id: 'h1', date, meal_type: 'dinner', title: id }]
const pantryItem = (id: string, name: string, quantity: string): Row => ['pantry_items', { id, household_id: 'h1', name, name_key: pantryNameKey(name), quantity, unit: 'cup' }]

interface House {
  ck: FakeCloudKit
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
}

async function house(seed: readonly Row[] = [], ids: { ipad?: string; phone?: string; batch?: number } = {}): Promise<House> {
  const ck = new FakeCloudKit()
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine: { batchSize: ids.batch ?? 2 }, deviceId: ids.ipad },
    phone: { deviceId: ids.phone },
    seed: async (d) => {
      for (const row of seed) await d.insert(...row)
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  return { ck, ipad, phone, tablet }
}

/** The upload loses its connection after `requests` that change the zone. */
async function uploadPart(ck: FakeCloudKit, d: SimDevice, requests: number) {
  let done = 0
  ck.onBefore(async (call) => {
    if (call.method === 'modifyAtomic' && done++ === requests) ck.network = false
  })
  expect((await d.upload()).kind).toBe('error')
  ck.onBefore(null)
  ck.network = true
}

async function hours(h: House, n: number, syncing: readonly SimDevice[]) {
  for (let i = 0; i < n; i++) {
    for (const d of [h.ipad, h.phone, h.tablet]) d.tick(HOUR)
    for (const d of syncing) expect((await d.sync()).kind, d.name).toBe('ok')
  }
}

/** The iPad was off, is replacing the household, and is turned off three requests later. */
async function stoppedReplace(h: House, requests = 3) {
  await turnOffSync(h.ipad.db)
  expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
  await uploadPart(h.ck, h.ipad, requests)
  await turnOffSync(h.ipad.db)
}

/** Every synced row of a device that these tests look at, without the times. */
async function rows(d: SimDevice): Promise<string[]> {
  const out: string[] = []
  for (const t of ['households', 'members', 'tasks', 'lists', 'list_items', 'events', 'meals', 'pantry_items']) {
    for (const r of await d.all(t)) out.push(`${t}:${String(r.id)} ${String(r.title ?? r.name ?? r.text)} ${String(r.quantity ?? '')}`)
  }
  return out.sort()
}

async function expectSame(h: House, names: readonly string[], not: readonly string[] = []) {
  const devices = [h.ipad, h.phone, h.tablet]
  await syncUntilQuiet(devices, 20)
  const first = await rows(h.ipad)
  const ids = first.map((r) => r.split(' ')[0])
  for (const n of names) expect(ids).toContain(n)
  for (const n of not) expect(ids).not.toContain(n)
  for (const d of devices) {
    expect(await rows(d), d.name).toEqual(first)
    expect(await d.changeLog(), d.name).toEqual([])
  }
  const kinds = new Set(['households', 'members', 'tasks', 'lists', 'list_items', 'events', 'meals', 'pantry_items'])
  expect(h.ck.rowNames(zone).filter((n) => kinds.has(n.split(':')[0])).sort()).toEqual([...ids].sort())
  expect(h.ck.meta(zone)?.ready).toBe(1)
}

const mine = { kind: 'stalled', zone, householdId: 'h1', mine: true }

describe('a Replace that was turned off, then Turn on again on the same device (#432)', () => {
  it('asks, and changes nothing until a person chose; what others added stays with Merge', async () => {
    const h = await house([chore('a1'), chore('a2'), chore('a3'), chore('a4')])
    await stoppedReplace(h)
    await h.phone.insert(...event('Dentist'))
    await h.phone.insert(...pantryItem('rice', 'Rice', '1'))
    await hours(h, 72, [h.phone, h.tablet])
    await h.ipad.insert(...event('Recital'))
    const before = h.ck.rowNames(zone)
    const metaBefore = h.ck.meta(zone)
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
    expect(await h.ipad.kv('sync.enabled')).toBeNull()
    expect(h.ck.rowNames(zone)).toEqual(before)
    expect(h.ck.meta(zone)).toEqual(metaBefore)

    expect(await h.ipad.engine.replace(zone, { merge: true })).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['events:Dentist', 'pantry_items:rice', 'events:Recital', 'tasks:a4'])
  })

  it('Replace, chosen again, does what its question says', async () => {
    const h = await house([chore('a1'), chore('a2'), chore('a3')])
    await stoppedReplace(h)
    await h.phone.insert(...event('Dentist'))
    await hours(h, 72, [h.phone, h.tablet])
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:a3'], ['events:Dentist'])
  })

  it('a crash between the claim and the first run of a Replace asks too', async () => {
    const h = await house()
    await turnOffSync(h.ipad.db)
    h.ck.onAfter((c) => {
      if (c.method === 'saveMeta') throw new Error('killed')
    })
    await expect(h.ipad.engine.replace(zone)).rejects.toThrow('killed')
    h.ck.onAfter(null)
    expect(h.ck.meta(zone)?.ready).toBe(0)
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
  })

  it('a merge that is turned off halfway asks again', async () => {
    const h = await house([chore('a1'), chore('a2'), chore('a3'), chore('a4')])
    await stoppedReplace(h)
    for (let i = 0; i < 6; i++) await h.ipad.insert(...chore(`b${i}`))
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    await uploadPart(h.ck, h.ipad, 1)
    await turnOffSync(h.ipad.db)
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
  })
})

describe('what a merge keeps (#432)', () => {
  it('the later of two versions, a deletion made here with what goes with it, and one dinner and one pantry item where both sides added one', async () => {
    const h = await house([chore('here'), chore('there'), chore('gone'), dinner('old', '2026-12-05')])
    await stoppedReplace(h, 1)
    // The iPad is off: it edits one chore, deletes another, adds a dinner and rice.
    await h.ipad.remove('tasks', 'gone')
    await h.ipad.update('households', 'h1', { name: 'Renamed' })
    await h.ipad.insert(...dinner('ipadDinner', '2026-12-09'))
    await h.ipad.insert(...pantryItem('riceHere', 'Rice', '2'))
    // The phone goes on: someone on the deleted chore, another chore edited, the same dinner slot and the same item.
    await h.phone.insert('task_members', { id: 'onGone', task_id: 'gone', member_id: 'm2' })
    await h.phone.update('tasks', 'there', { title: 'edited there' })
    await h.phone.insert(...dinner('phoneDinner', '2026-12-09'))
    await h.phone.insert(...pantryItem('riceThere', 'Rice', '3'))
    await hours(h, 48, [h.phone, h.tablet])
    await h.ipad.update('tasks', 'here', { title: 'edited here' })
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(h.ck.rowNames(zone).filter((n) => n.startsWith('task_members:') || n === 'tasks:gone')).toEqual([])
    await expectSame(h, ['tasks:here', 'tasks:there', 'meals:old'], ['tasks:gone'])
    expect((await h.phone.get('tasks', 'here'))?.title).toBe('edited here')
    expect((await h.ipad.get('tasks', 'there'))?.title).toBe('edited there')
    expect((await h.phone.all('meals')).filter((m) => m.date === '2026-12-09')).toHaveLength(1)
    const rice = await h.phone.all('pantry_items')
    expect(rice.map((r) => Number(r.quantity))).toEqual([5])
    expect(await h.phone.all('task_members')).toEqual([])
  })

  it('after an older backup was restored here: what the backup does not have was not deleted by a person, and stays', async () => {
    const h = await house([chore('old')])
    const backup = await exportJson(h.ipad.db)
    await h.phone.insert(...event('Dentist'))
    await h.phone.insert(...chore('byPhone'))
    await syncUntilQuiet([h.phone, h.ipad, h.tablet])
    expect(await h.ipad.get('events', 'Dentist')).not.toBeNull()
    await stoppedReplace(h, 1)
    await h.ipad.remove('tasks', 'byPhone')
    await importBackup(h.ipad.db, backup)
    // Deleted after the restore: that was a person.
    await h.ipad.remove('tasks', 'old')
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['events:Dentist', 'tasks:byPhone', 'tasks:t1'], ['tasks:old'])
  })

  it('a record this device cannot read stays in iCloud', async () => {
    const h = await house()
    await stoppedReplace(h, 1)
    h.ck.put(zone, 'tasks:odd', 'Row', { t: 'tasks', rid: 'odd', shape: 1, stamp: '2026-12-01T12:00:00.000Z|other', data: 'not json' })
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await h.ipad.sync()
    expect(h.ck.rowNames(zone)).toContain('tasks:odd')
  })

  it('is refused when iCloud has another household, and changes nothing', async () => {
    const h = await house()
    const other = await makeDevice(h.ck, { name: 'other', user: 'owner', scope: 'private', engine: { batchSize: 2 } })
    await seedHousehold(other, 'h2').catch(() => undefined)
    expect((await other.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(h.ck, other, 1)
    await turnOffSync(other.db)
    const meta = h.ck.meta(zone)
    const names = h.ck.rowNames(zone)
    expect(names).toContain('households:h1')
    expect(await other.engine.turnOn()).toEqual({ kind: 'stalled', zone, householdId: 'h2', mine: true })
    expect(await other.engine.replace(zone, { merge: true })).toEqual({ kind: 'other_household' })
    expect(h.ck.meta(zone)).toEqual(meta)
    expect(h.ck.rowNames(zone)).toEqual(names)
    expect(await other.kv('sync.enabled')).toBeNull()
  })
})

/** Every device's clock goes on by `ms` from the latest of them. */
const together = (h: House, ms: number) => {
  const at = Math.max(h.ipad.clock, h.phone.clock, h.tablet.clock) + ms
  for (const d of [h.ipad, h.phone, h.tablet]) d.clock = at
}
const merge = async (h: House) => {
  expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
}
const cups = async (d: SimDevice, name: string) => (await d.all('pantry_items')).filter((p) => p.name === name).reduce((sum, p) => sum + Number(p.quantity), 0)
/** Runs `then` once, before the iPad's request number `n` that changes rows (0: the first). */
const beforeRequest = (h: House, n: number, then: () => Promise<unknown>) => {
  let i = 0
  h.ck.onBefore(async (c) => {
    if (c.method === 'modifyAtomic' && c.user === h.ipad.user && i++ === n) await then()
  })
}

describe('a merge leaves the later edit of another device (#432)', () => {
  it.each([
    ['larger', 'zz-ipad', 'aa-phone'],
    ['smaller', 'aa-ipad', 'zz-phone'],
  ])('rows that are the same in iCloud are not sent, also when the device id here is the %s one: an edit the phone could not send yet stays', async (_what, ipad, phone) => {
    const h = await house([chore('a1'), chore('a2')], { ipad, phone })
    together(h, HOUR)
    await h.phone.update('tasks', 'a1', { title: 'by phone' })
    await syncUntilQuiet([h.phone, h.ipad, h.tablet])
    await stoppedReplace(h, 0)
    together(h, 48 * HOUR)
    await h.phone.update('tasks', 'a1', { title: 'edited offline' })
    together(h, HOUR)
    await merge(h)
    const from = h.ck.calls.length
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(sentNames(h.ck, h.ipad.user, from)).toEqual([])
    await expectSame(h, ['tasks:a1'])
    expect((await h.ipad.get('tasks', 'a1'))?.title).toBe('edited offline')
  })

  it('a chore edited here on Monday, on the phone without a connection on Wednesday, and merged on Thursday', async () => {
    const h = await house([chore('a1')])
    await stoppedReplace(h, 0)
    together(h, HOUR)
    await h.ipad.update('tasks', 'a1', { title: 'monday' })
    together(h, 48 * HOUR)
    await h.phone.update('tasks', 'a1', { title: 'wednesday' })
    together(h, 24 * HOUR)
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:a1'])
    expect((await h.ipad.get('tasks', 'a1'))?.title).toBe('wednesday')
  })

  it.each([
    ['later than', 'phone', 0],
    ['earlier than', 'ipad', 0],
    ['earlier than', 'tablet', 1],
  ])('the phone sends, while the merge runs, an edit made %s the one here: the latest of all stays, that of the %s', async (order, winner, offline) => {
    const h = await house([chore('a1')])
    await stoppedReplace(h, 0)
    together(h, HOUR)
    if (order === 'earlier than') await h.phone.update('tasks', 'a1', { title: 'phone' })
    together(h, HOUR)
    await h.ipad.update('tasks', 'a1', { title: 'ipad' })
    together(h, HOUR)
    if (offline) await h.tablet.update('tasks', 'a1', { title: 'tablet' })
    together(h, HOUR)
    await merge(h)
    beforeRequest(h, 0, async () => {
      if (order === 'later than') await h.phone.update('tasks', 'a1', { title: 'phone' })
      expect((await h.phone.sync()).kind).toBe('ok')
      expect((h.ck.rows(zone)['tasks:a1'] as { title: string }).title).toBe('phone')
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onBefore(null)
    await expectSame(h, ['tasks:a1'])
    expect((await h.ipad.get('tasks', 'a1'))?.title).toBe(winner)
  })

  it.each([
    ['merge', 'phone'],
    ['Replace', 'ipad'],
  ])('edited here while the %s was interrupted, and later on the phone, before it goes on: that of the %s stays', async (how, winner) => {
    const h = await house([chore('a1'), chore('a2')])
    await stoppedReplace(h, 0)
    await h.ipad.insert(...chore('b1'))
    await h.ipad.insert(...chore('b2'))
    if (how === 'merge') await merge(h)
    else expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(h.ck, h.ipad, 0)
    together(h, HOUR)
    for (const id of ['a1', 'a2']) await h.ipad.update('tasks', id, { title: 'ipad' })
    together(h, HOUR)
    await h.phone.update('tasks', 'a1', { title: 'phone' })
    expect((await h.phone.sync()).kind).toBe('ok')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:b2'])
    expect([(await h.phone.get('tasks', 'a1'))?.title, (await h.phone.get('tasks', 'a2'))?.title]).toEqual([winner, 'ipad'])
  })

  it('a new chore was saved but the answer was lost, and the phone edited it before the merge goes on', async () => {
    const h = await house()
    await stoppedReplace(h, 0)
    await h.ipad.insert(...chore('b1'))
    await merge(h)
    h.ck.onAfter((c) => {
      if (c.method === 'modifyAtomic' && c.user === h.ipad.user) throw new Error('killed')
    })
    await expect(h.ipad.upload()).rejects.toThrow('killed')
    h.ck.onAfter(null)
    expect(h.ck.rowNames(zone)).toContain('tasks:b1')
    together(h, HOUR)
    expect((await h.phone.sync()).kind).toBe('ok')
    await h.phone.update('tasks', 'b1', { title: 'phone' })
    expect((await h.phone.sync()).kind).toBe('ok')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:b1'])
    expect((await h.ipad.get('tasks', 'b1'))?.title).toBe('phone')
  })

  it.each([
    ['merge', 'phone'],
    ['Replace', 'd1'],
  ])('a dinner edited on the phone, whose recipe was deleted here before a %s: the title is "%s"', async (how, title) => {
    const h = await house([['recipes', { id: 'R', household_id: 'h1', title: 'Soup' }], dinner('d1', '2026-12-05')])
    await h.ipad.update('meals', 'd1', { recipe_id: 'R' })
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    if (how === 'merge') await stoppedReplace(h, 0)
    else await turnOffSync(h.ipad.db)
    await h.ipad.remove('recipes', 'R')
    // Deleting the recipe cleared the reference, at the time of this device's clock.
    await h.ipad.update('meals', 'd1', {})
    if (how === 'Replace') {
      expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
      await uploadPart(h.ck, h.ipad, 0)
    }
    together(h, HOUR)
    await h.phone.update('meals', 'd1', { title: 'phone' })
    expect((await h.phone.sync()).kind).toBe('ok')
    together(h, HOUR)
    if (how === 'merge') await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['meals:d1'])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect(await d.get('meals', 'd1')).toMatchObject({ title, recipe_id: null })
      expect(await d.all('recipes')).toEqual([])
    }
  })

  it.each([false, true])('a person removed on the phone, and renamed here later, stays removed (sent while the merge runs: %s)', async (during) => {
    const h = await house()
    await stoppedReplace(h, 0)
    together(h, HOUR)
    await h.phone.update('members', 'm2', { deleted_at: h.phone.iso() })
    if (!during) expect((await h.phone.sync()).kind).toBe('ok')
    together(h, HOUR)
    await h.ipad.update('members', 'm2', { name: 'Bobby' })
    await merge(h)
    if (during) beforeRequest(h, 0, async () => expect((await h.phone.sync()).kind).toBe('ok'))
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onBefore(null)
    await expectSame(h, ['members:m2'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('members', 'm2'))?.deleted_at).not.toBeNull()
  })

  it('a person removed here, and renamed on the phone later, stays removed: what is sent is newer than the version in iCloud', async () => {
    const h = await house()
    await stoppedReplace(h, 0)
    together(h, HOUR)
    await h.ipad.update('members', 'm2', { deleted_at: h.ipad.iso() })
    together(h, HOUR)
    await h.phone.update('members', 'm2', { name: 'Bobby' })
    expect((await h.phone.sync()).kind).toBe('ok')
    const stamp = () => String(h.ck.record(zone, 'members:m2')?.fields.stamp)
    const before = stamp()
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(stamp() > before).toBe(true)
    await expectSame(h, ['members:m2'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('members', 'm2'))?.deleted_at).not.toBeNull()
  })

  it('a Replace still does what its question says: an edit the phone could not send, and an older removal sent since, do not stay', async () => {
    const h = await house([chore('a1')])
    await turnOffSync(h.ipad.db)
    together(h, HOUR)
    await h.phone.update('tasks', 'a1', { title: 'edited offline' })
    const removed = { ...(await h.phone.get('members', 'm2'))!, deleted_at: h.phone.iso(), updated_at: h.phone.iso() }
    together(h, HOUR)
    await h.ipad.update('members', 'm2', { name: 'Bobby' })
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(h.ck, h.ipad, 0)
    h.ck.put(zone, 'members:m2', 'Row', { ...h.ck.record(zone, 'members:m2')!.fields, stamp: `${removed.updated_at}|other`, data: JSON.stringify(removed) })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:a1'])
    expect((await h.phone.get('tasks', 'a1'))?.title).toBe('a1')
    expect(await h.phone.get('members', 'm2')).toMatchObject({ name: 'Bobby', deleted_at: null })
  })

  it.each([
    ['iPad', 'phone'],
    ['phone', 'iPad'],
  ])('an edited occurrence that a split on the %s moved to a new series, and that is edited on the %s later: its day is there once', async (splits) => {
    /** Whether the upload needs more requests than that; it loses its connection there. */
    const stops = async (h: House, requests: number) => {
      let done = 0
      h.ck.onBefore(async (call) => {
        if (call.method === 'modifyAtomic' && done++ === requests) h.ck.network = false
      })
      const { kind } = await h.ipad.upload()
      h.ck.onBefore(null)
      h.ck.network = true
      return kind === 'error'
    }
    let stopped = 0
    for (let requests = 0; requests < 40; requests++) {
      const h = await house([event('S', { recurrence_rule: 'FREQ=WEEKLY' }), event('O', { start_time: '2026-12-16T17:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })], { batch: 1 })
      const [splitting, other] = splits === 'iPad' ? [h.ipad, h.phone] : [h.phone, h.ipad]
      await turnOffSync(h.ipad.db)
      expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
      if (splits === 'phone') await uploadPart(h.ck, h.ipad, 1)
      // This and following, from the edited occurrence on.
      together(h, HOUR)
      await splitting.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY' }))
      await splitting.update('events', 'O', { recurrence_parent_id: 'S2' })
      await splitting.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
      if (splits === 'iPad' && !(await stops(h, requests))) break
      await turnOffSync(h.ipad.db)
      together(h, HOUR)
      await other.update('events', 'O', { title: 'later' })
      for (let i = 0; i < 7; i++) await h.ipad.insert(...chore(`c${i}`))
      await hours(h, 26, [h.phone, h.tablet])
      await merge(h)
      if (splits === 'iPad' || (await stops(h, requests))) {
        stopped++
        expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      } else requests = 40
      await expectSame(h, ['events:S', 'events:S2', 'events:O'])
      for (const d of [h.ipad, h.phone, h.tablet]) {
        const shown = expandEventRows((await d.all('events')).map((e) => ({ ...e, exdates: [] })) as never, '2026-12-01T00:00:00', '2026-12-31T00:00:00').map((o) => `${o.start_time.slice(8, 10)} ${o.title === 'later' ? 'O' : o.title}`)
        expect(shown, `${d.name}, stopped after ${requests}`).toEqual(['02 S', '09 S', '16 O', '23 S2', '30 S2'])
      }
    }
    expect(stopped).toBeGreaterThan(5)
  })

  it.each([
    ['renamed here', false],
    ['restored here from a backup', false],
    ['restored here from a backup, and the log compacted', false],
    ['split here', true],
  ])('a series %s, which the phone makes longer later: its end here stays only after a split (%s)', async (what, ours) => {
    const until = (day: string) => `FREQ=WEEKLY;UNTIL=${day}T235959Z`
    const h = await house([event('S', { recurrence_rule: until('20261231') }), event('Z', { recurrence_rule: 'FREQ=WEEKLY', start_time: '2027-02-02T17:00:00' })])
    const backup = await exportJson(h.ipad.db)
    await stoppedReplace(h, 0)
    together(h, HOUR)
    if (what.startsWith('restored')) await importBackup(h.ipad.db, backup)
    else if (ours) {
      await h.ipad.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: until('20261231') }))
      await h.ipad.update('events', 'S', { recurrence_rule: until('20261215') })
    } else await h.ipad.update('events', 'S', { title: 'Football' })
    if (what.endsWith('compacted')) await compactChangeLog(h.ipad.db, { threshold: 0 })
    together(h, 48 * HOUR)
    await h.phone.update('events', 'S', { recurrence_rule: until('20270630') })
    expect((await h.phone.sync()).kind).toBe('ok')
    together(h, HOUR)
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['events:S'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe(until(ours ? '20261215' : '20270630'))
  })

  it('a series split here, the upload stopped at any request, and the old series edited on the phone later: no day is there twice', async () => {
    let stopped = 0
    for (let requests = 0; requests < 40; requests++) {
      const h = await house([event('S', { recurrence_rule: 'FREQ=WEEKLY' })], { batch: 1 })
      await turnOffSync(h.ipad.db)
      together(h, HOUR)
      await h.ipad.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY' }))
      await h.ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
      expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
      let done = 0
      h.ck.onBefore(async (call) => {
        if (call.method === 'modifyAtomic' && done++ === requests) h.ck.network = false
      })
      const { kind } = await h.ipad.upload()
      h.ck.onBefore(null)
      h.ck.network = true
      if (kind !== 'error') break
      stopped++
      await turnOffSync(h.ipad.db)
      together(h, HOUR)
      // The phone has not seen the split yet.
      await h.phone.update('events', 'S', { title: 'later' })
      await hours(h, 26, [h.phone, h.tablet])
      await merge(h)
      expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      await expectSame(h, ['events:S', 'events:S2'])
      const days = expandEventRows((await h.phone.all('events')).map((e) => ({ ...e, exdates: [] })) as never, '2026-12-01T00:00:00', '2026-12-31T00:00:00').map((o) => o.start_time.slice(8, 10))
      expect(days, `stopped after ${requests}`).toEqual(['02', '09', '16', '23', '30'])
    }
    expect(stopped).toBeGreaterThan(3)
  })

  it('which series an edited occurrence is under in iCloud (sync.overrideMasters, #405) is forgotten at turn-off, and read from the whole zone by a merge', async () => {
    const at = { start_time: '2026-12-16T17:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' }
    const h = await house([event('S', { recurrence_rule: 'FREQ=WEEKLY' }), event('O', at)])
    await stoppedReplace(h, 0)
    expect(await h.ipad.kv(KV_KEYS.syncOverrideMasters)).toBeNull()
    together(h, HOUR)
    await h.phone.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY' }))
    await h.phone.update('events', 'O', { recurrence_parent_id: 'S2' })
    await h.phone.insert(...event('O2', { ...at, start_time: '2026-12-09T17:00:00', original_start: '2026-12-09T17:00:00' }))
    expect((await h.phone.sync()).kind).toBe('ok')
    await merge(h)
    await h.ipad.db.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [KV_KEYS.syncOverrideMasters, JSON.stringify({ 'events:gone': 'events:S' })])
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.syncOverrideMasters))!)).toEqual({ 'events:O': 'events:S2', 'events:O2': 'events:S' })
  })

  it('a version with no valid stamp does not count, also when it is the same as here: every device can read the row afterwards', async () => {
    const h = await house([chore('a1'), chore('a2')])
    await stoppedReplace(h, 0)
    for (const id of ['a1', 'a2']) {
      const rec = h.ck.record(zone, `tasks:${id}`)!
      h.ck.put(zone, `tasks:${id}`, 'Row', { ...rec.fields, stamp: 'yesterday', ...(id === 'a2' ? { data: JSON.stringify({ ...JSON.parse(String(rec.fields.data)), title: 'odd' }) } : {}) })
    }
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:a1', 'tasks:a2'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('tasks', 'a2'))?.title, d.name).toBe('a2')
    for (const id of ['a1', 'a2']) expect(h.ck.record(zone, `tasks:${id}`)?.fields.stamp, id).not.toBe('yesterday')
  })

  it('another device that changes the same chore before every request does not keep one run busy for ever', async () => {
    const h = await house([chore('a1')])
    await stoppedReplace(h, 0)
    together(h, HOUR)
    // The clock of the phone is behind: the edit here is always the later one.
    h.phone.clock -= 24 * HOUR
    await h.ipad.update('tasks', 'a1', { title: 'ipad' })
    await merge(h)
    let writes = 0
    h.ck.onBefore((c) => {
      if (c.method !== 'modifyAtomic' || c.user !== h.ipad.user) return
      writes++
      const row = { ...(h.ck.rows(zone)['tasks:a1'] as Record<string, unknown>), title: `phone ${writes}` }
      h.ck.put(zone, 'tasks:a1', 'Row', { t: 'tasks', rid: 'a1', shape: SYNC_SHAPE_VERSION, stamp: `2026-12-01T10:30:00.${String(writes).padStart(3, '0')}Z|other`, data: JSON.stringify(row) })
    })
    expect(await h.ipad.engine.run()).toMatchObject({ kind: 'error', code: 'batchFailed' })
    expect(writes).toBeLessThanOrEqual(5)
    h.ck.onBefore(null)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:a1'])
    expect((await h.phone.get('tasks', 'a1'))?.title).toBe('ipad')
  })
})

describe('a pantry amount counts once after a stopped upload and a merge (#432)', () => {
  /** The upload loses its connection at the Meta save that would finish it. */
  const uploadAllButTheEnd = async (h: House) => {
    h.ck.onBefore((c) => {
      if (c.method === 'saveMeta' && h.ck.rowNames(zone).includes('pantry_items:riceM')) h.ck.network = false
    })
    expect((await h.ipad.upload()).kind).toBe('error')
    h.ck.onBefore(null)
    h.ck.network = true
    expect(h.ck.meta(zone)?.ready).toBe(0)
    expect(h.ck.rowNames(zone)).toContain('pantry_items:riceM')
    await turnOffSync(h.ipad.db)
  }

  for (const how of ['Replace', 'merge']) {
    it.each(['riceA', 'riceZ'])(`a stopped ${how} had saved the item, and it was merged into %s, or that one into it, on another device`, async (id) => {
      const h = await house()
      await turnOffSync(h.ipad.db)
      if (how === 'merge') await stoppedReplace(h, 0)
      await h.ipad.insert(...pantryItem('riceM', 'Rice', '2'))
      if (how === 'merge') await merge(h)
      else expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
      h.ipad.tick(2 * 60_000)
      await uploadAllButTheEnd(h)
      await h.phone.insert(...pantryItem(id, 'Rice', '3'))
      await hours(h, 30, [h.phone, h.tablet])
      expect(await cups(h.phone, 'Rice')).toBe(5)
      await merge(h)
      expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      await expectSame(h, [])
      for (const d of [h.ipad, h.phone, h.tablet]) expect(await cups(d, 'Rice')).toBe(5)
      expect(await h.ipad.kv(KV_KEYS.uploadedPantry)).toBeNull()
    })
  }

  it.each(['merge', 'Replace'])('an item merged elsewhere into another one that is here too, under its old name, before a %s goes on', async (how) => {
    const h = await house([pantryItem('b', 'Milk', '4'), pantryItem('c', 'Rice', '2')])
    // The phone renames one item to the name that the other was given meanwhile.
    await h.tablet.update('pantry_items', 'c', { name: 'Oats', name_key: pantryNameKey('Oats') })
    await syncUntilQuiet([h.tablet, h.ipad])
    if (how === 'merge') await stoppedReplace(h, 0)
    else {
      await turnOffSync(h.ipad.db)
      expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
      await uploadPart(h.ck, h.ipad, 0)
    }
    together(h, HOUR)
    await h.phone.update('pantry_items', 'b', { name: 'Oats', name_key: pantryNameKey('Oats') })
    await hours(h, 30, [h.phone, h.tablet])
    expect(await h.phone.all('pantry_items')).toMatchObject([{ id: 'b', name: 'Oats', quantity: '6' }])
    if (how === 'merge') await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['pantry_items:b'], ['pantry_items:c'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect(await cups(d, 'Oats'), d.name).toBe(6)
  })

  it('an item that was never in iCloud is not taken for one that was: both amounts count', async () => {
    const h = await house()
    await stoppedReplace(h, 0)
    await h.ipad.insert(...pantryItem('riceM', 'Rice', '2'))
    await h.phone.insert(...pantryItem('riceP', 'Rice', '3'))
    await hours(h, 30, [h.phone, h.tablet])
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, [])
    expect(await cups(h.phone, 'Rice')).toBe(5)
  })

  it('every item saved is noted, in whichever request; joining a household forgets them', async () => {
    const h = await house()
    await turnOffSync(h.ipad.db)
    for (const [id, name] of [['eggsM', 'Eggs'], ['flourM', 'Flour'], ['oatsM', 'Oats'], ['riceM', 'Rice']]) await h.ipad.insert(...pantryItem(id, name, '2'))
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    h.ipad.tick(2 * 60_000)
    await uploadAllButTheEnd(h)
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.uploadedPantry))!)).toEqual(['eggsM', 'flourM', 'oatsM', 'riceM'])
    expect((await h.ipad.engine.join(zone, { stopped: true })).kind).toBe('joined')
    expect(await h.ipad.kv(KV_KEYS.uploadedPantry)).toBeNull()
  })

  it('a first upload, after the household was deleted from iCloud, forgets what was saved there', async () => {
    const h = await house()
    await turnOffSync(h.ipad.db)
    await h.ipad.insert(...pantryItem('riceM', 'Rice', '2'))
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    h.ipad.tick(2 * 60_000)
    await uploadAllButTheEnd(h)
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.uploadedPantry))!)).toEqual(['riceM'])
    await h.ipad.engine.deleteHouseholdFromCloud(zone)
    expect(await h.ipad.engine.turnOn()).toMatchObject({ kind: 'uploading', mode: 'first' })
    expect(await h.ipad.kv(KV_KEYS.uploadedPantry)).toBeNull()
  })
})

describe('which deletions a merge takes for a person\'s (#432)', () => {
  it.each([false, true])('not those of a restore, also when the log was compacted since (the household edited after the restore: %s)', async (edited) => {
    const h = await house([chore('old')])
    const backup = await exportJson(h.ipad.db)
    await h.phone.insert(...event('Dentist'))
    await syncUntilQuiet([h.phone, h.ipad, h.tablet])
    await turnOffSync(h.ipad.db)
    await importBackup(h.ipad.db, backup)
    await h.ipad.remove('tasks', 'old')
    if (edited) await h.ipad.update('households', 'h1', { name: 'Renamed' })
    await compactChangeLog(h.ipad.db, { threshold: 0 })
    await stoppedReplace(h, 0)
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['events:Dentist'], ['tasks:old'])
  })

  it('not those that a Replace left to be sent later; a person\'s own stay', async () => {
    const h = await house([chore('gone'), dinner('d1', '2026-12-05'), ['recipes', { id: 'mine', household_id: 'h1', title: 'mine' }]])
    await turnOffSync(h.ipad.db)
    await h.ipad.remove('recipes', 'mine')
    await h.phone.insert('recipes', { id: 'theirs', household_id: 'h1', title: 'theirs' })
    expect((await h.phone.sync()).kind).toBe('ok')
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    // A dinner edited after the Replace saved it may reference a recipe in iCloud, so the recipes' deletions wait (11.2 step 4).
    let edited = false
    h.ck.onAfter(async (c) => {
      if (edited || c.method !== 'modifyAtomic' || !c.names?.includes('meals:d1')) return
      edited = true
      await h.ipad.update('meals', 'd1', { title: 'Pizza' })
      // A person deletes this one while the Replace runs.
      await h.ipad.remove('tasks', 'gone')
    })
    const logged = async () => (await h.ipad.changeLog()).filter((e) => e.op === 'D').map((e) => e.row_id)
    h.ck.onBefore(async (c) => {
      if (c.method === 'saveMeta' && (await logged()).includes('theirs')) h.ck.network = false
    })
    h.ipad.tick(2 * 60_000)
    expect((await h.ipad.upload()).kind).toBe('error')
    h.ck.onAfter(null)
    h.ck.onBefore(null)
    h.ck.network = true
    expect(await logged()).toContain('theirs')
    await turnOffSync(h.ipad.db)
    expect(await logged()).toEqual(['mine', 'gone'])
    await merge(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['meals:d1'], ['tasks:gone'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.all('recipes')).map((r) => r.id)).toEqual(['theirs'])
  })
})

/** A device that starts the first upload and stops after two requests. */
async function firstUpload(ck: FakeCloudKit): Promise<SimDevice> {
  const a = await makeDevice(ck, { name: 'a', user: 'owner', scope: 'private', engine: { batchSize: 2 } })
  await seedHousehold(a)
  for (let i = 0; i < 6; i++) await a.insert(...chore(`c${i}`))
  expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
  await uploadPart(ck, a, 2)
  return a
}

describe('a first upload that was turned off (#432)', () => {
  it('goes on without a question, however often it stops, also when the answer to a heartbeat was lost', async () => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    for (let i = 0; i < 3; i++) {
      await turnOffSync(a.db)
      a.tick(HOUR)
      expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
      expect(JSON.parse((await a.kv('sync.upload'))!).how).toBe('first')
      a.tick(5 * 60_000)
      if (i === 1) {
        ck.onAfter((c) => {
          if (c.method === 'saveMeta') throw new Error('killed')
        })
        await expect(a.engine.run()).rejects.toThrow('killed')
        ck.onAfter(null)
      } else await uploadPart(ck, a, 1)
    }
    await turnOffSync(a.db)
    a.tick(HOUR)
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.meta(zone)?.ready).toBe(1)
    expect(await a.kv(KV_KEYS.firstUpload)).toBeNull()
  })

  it('a heartbeat that never reached iCloud: goes on', async () => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    a.tick(HOUR)
    ck.inject({ method: 'saveMeta', code: 'networkUnavailable' })
    expect((await a.engine.run()).kind).toBe('error')
    await turnOffSync(a.db)
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
  })

  it('finished, but turned off before this device noted it: a Replace that stops later is not taken for it', async () => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    ck.onAfter((c) => {
      if (c.method === 'saveMeta' && ck.meta(zone)?.ready === 1) throw new Error('killed')
    })
    a.tick(HOUR)
    await expect(a.upload()).rejects.toThrow('killed')
    ck.onAfter(null)
    await turnOffSync(a.db)
    a.tick(HOUR)
    expect(await a.engine.turnOn()).toMatchObject({ kind: 'choose' })
    expect((await a.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(ck, a, 1)
    await turnOffSync(a.db)
    expect(await a.engine.turnOn()).toMatchObject({ kind: 'stalled', mine: true })
  })

  it('stopped before its first run: goes on', async () => {
    const ck = new FakeCloudKit()
    const a = await makeDevice(ck, { name: 'a', user: 'owner', scope: 'private' })
    await seedHousehold(a)
    ck.onAfter((c) => {
      if (c.method === 'createMeta') throw new Error('killed')
    })
    await expect(a.engine.turnOn()).rejects.toThrow('killed')
    ck.onAfter(null)
    a.tick(HOUR)
    expect(await a.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
  })

  it.each(['a build before the note', 'the app was erased'])('%s: it cannot be known which upload it was, so it asks', async (why) => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    await turnOffSync(a.db)
    if (why === 'the app was erased') {
      await eraseAll(a.db)
      await a.insert('households', { id: 'h9', name: 'New', timezone: 'America/New_York' })
    } else await a.db.run('DELETE FROM kv WHERE key = ?', [KV_KEYS.firstUpload])
    expect(await a.engine.turnOn()).toEqual(mine)
    expect(await a.kv('sync.enabled')).toBeNull()
  })

  it('a note of an old first upload does not count for a Replace that stopped later', async () => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    const old = (await a.kv(KV_KEYS.firstUpload))!
    a.tick(HOUR)
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    await turnOffSync(a.db)
    // The iPad's database comes back from an old iOS backup.
    await a.db.run('INSERT INTO kv (key, value) VALUES (?, ?)', [KV_KEYS.firstUpload, old])
    a.tick(HOUR)
    expect((await a.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(ck, a, 1)
    await turnOffSync(a.db)
    expect(await a.engine.turnOn()).toMatchObject({ kind: 'stalled', mine: true })
  })

  it('merged after a build that kept no note: the upload is finished, and nothing is missing', async () => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    await turnOffSync(a.db)
    await a.db.run('DELETE FROM kv WHERE key = ?', [KV_KEYS.firstUpload])
    expect((await a.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    expect(await a.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet([a])
    const b = await makeDevice(ck, { name: 'b', user: 'owner', scope: 'private' })
    expect((await b.engine.join(zone)).kind).toBe('joined')
    expect(await rows(b)).toEqual(await rows(a))
    expect(await b.all('tasks')).toHaveLength(7)
  })
})

describe('other devices and a stopped upload (#432)', () => {
  /** A device that sees the upload of another one as stopped, at the second look. */
  const seesStopped = async (d: SimDevice) => {
    expect(await d.engine.turnOn()).toEqual({ kind: 'busy' })
    d.tick(STALE_UPLOAD_MS)
    const r = await d.engine.turnOn()
    if (r.kind !== 'stalled') throw new Error(JSON.stringify(r))
    return r
  }

  it('another device of the household takes over by merging: nothing is lost, and the first device turns off', async () => {
    const h = await house([chore('a1'), chore('a2')])
    await turnOffSync(h.ipad.db)
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    await uploadPart(h.ck, h.ipad, 1)
    await h.phone.insert(...event('Dentist'))
    await turnOffSync(h.tablet.db)
    await h.tablet.insert(...event('Swimming'))
    await hours(h, 48, [h.phone])
    expect(await seesStopped(h.tablet)).toEqual({ ...mine, mine: false })
    expect((await h.tablet.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    expect(await h.tablet.upload()).toEqual({ kind: 'uploaded' })
    expect(await h.ipad.sync()).toEqual({ kind: 'turned_off', notice: 'upload_taken_over' })
    expect(await h.ipad.engine.turnOn()).toMatchObject({ kind: 'choose', householdId: 'h1' })
    expect((await h.ipad.engine.join(zone)).kind).toBe('joined')
    await expectSame(h, ['events:Dentist', 'events:Swimming', 'tasks:a2'])
  })

  it('the app was reinstalled in the middle of a Replace: the household in iCloud can be used, and is finished without deleting anything', async () => {
    const h = await house([chore('a1'), chore('a2')])
    await stoppedReplace(h)
    await h.phone.insert(...event('Dentist'))
    await hours(h, 48, [h.phone, h.tablet])
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private' })
    await fresh.insert('households', { id: 'h9', name: 'New', timezone: 'America/New_York' })
    expect(await seesStopped(fresh)).toEqual({ ...mine, mine: false })
    // Without the person's answer about the stopped upload it is refused, as before.
    expect(await fresh.engine.join(zone, { householdId: 'h1' })).toEqual({ kind: 'not_ready' })
    const names = h.ck.rowNames(zone)
    expect(await fresh.engine.join(zone, { householdId: 'h1', stopped: true })).toEqual({ kind: 'joined', quarantined: 0 })
    let sent = 0
    h.ck.onBefore((c) => {
      if (c.method === 'modifyAtomic') sent++
    })
    expect(await fresh.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onBefore(null)
    expect(sent).toBe(0)
    expect(h.ck.rowNames(zone)).toEqual(names)
    expect(await fresh.kv('sync.replacing')).toBeNull()
    await expectSame({ ...h, ipad: fresh }, ['events:Dentist', 'tasks:a2'])
  })

  it('using such a household deletes nothing from iCloud, also not what this device cannot read', async () => {
    const h = await house([chore('a1')])
    await stoppedReplace(h, 1)
    h.ck.put(zone, 'tasks:odd', 'Row', { t: 'tasks', rid: 'odd', shape: 1, stamp: '2026-12-01T12:00:00.000Z|other', data: 'not json' })
    const names = h.ck.rowNames(zone)
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private' })
    await fresh.insert('households', { id: 'h9', name: 'New', timezone: 'America/New_York' })
    expect((await fresh.engine.join(zone, { stopped: true })).kind).toBe('joined')
    expect(await fresh.upload()).toEqual({ kind: 'uploaded' })
    expect(h.ck.rowNames(zone)).toEqual(names)
  })

  it('the other device went on with its upload just before: nothing is joined and nothing here changes', async () => {
    const h = await house()
    await stoppedReplace(h, 1)
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private' })
    await fresh.insert('households', { id: 'h9', name: 'New', timezone: 'America/New_York' })
    let once = false
    h.ck.onBefore(async (c) => {
      if (c.method === 'saveMeta' && !once) {
        once = true
        h.ck.put(zone, 'meta', 'Meta', { ...h.ck.meta(zone)!, heartbeatAt: '2026-12-01T13:00:00.000Z' })
      }
    })
    expect(await fresh.engine.join(zone, { stopped: true })).toEqual({ kind: 'changed' })
    h.ck.onBefore(null)
    expect((await fresh.all('households')).map((r) => r.id)).toEqual(['h9'])
    expect(await fresh.kv('sync.enabled')).toBeNull()
    expect(h.ck.meta(zone)?.uploader).toBe(h.ipad.deviceId)
  })

  it('another iCloud account in between: its own first upload does not make a stopped Replace in the first account go on', async () => {
    const h = await house([chore('a1'), chore('a2')])
    await stoppedReplace(h)
    const account = (user: string) => {
      ;(h.ipad as { user: string }).user = user
      h.ipad.remake()
      h.ipad.tick(HOUR)
    }
    account('second')
    expect(await h.ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
    await uploadPart(h.ck, h.ipad, 1)
    await turnOffSync(h.ipad.db)
    account('owner')
    expect(await h.ipad.engine.turnOn()).toEqual(mine)
  })
})

describe('whether another device\'s upload stopped (#434)', () => {
  const start = async (ahead: number) => {
    const ck = new FakeCloudKit()
    const a = await firstUpload(ck)
    const b = await makeDevice(ck, { name: 'b', user: 'owner', scope: 'private', start: new Date(a.clock + ahead).toISOString() })
    await seedHousehold(b)
    return { ck, a, b }
  }
  const look = async (d: SimDevice) => (await d.engine.turnOn()).kind

  it.each([['an hour ahead of', HOUR], ['equal to', 0], ['an hour behind', -HOUR]])('this device\'s clock is %s the other one\'s: a running upload is not taken for stopped, and a stopped one is after ten minutes', async (_what, ahead) => {
    const { ck, a, b } = await start(ahead)
    // It runs: a heartbeat every five minutes.
    for (let i = 0; i < 6; i++) {
      expect(await look(b)).toBe('busy')
      a.tick(5 * 60_000)
      b.tick(5 * 60_000)
      await uploadPart(ck, a, 0)
    }
    expect(await look(b)).toBe('busy')
    b.tick(STALE_UPLOAD_MS - 1)
    expect(await look(b)).toBe('busy')
    b.tick(1)
    expect(await look(b)).toBe('stalled')
  })

  it('a clock that went back starts again', async () => {
    const { b } = await start(0)
    expect(await look(b)).toBe('busy')
    b.tick(-HOUR)
    expect(await look(b)).toBe('busy')
    b.tick(STALE_UPLOAD_MS)
    expect(await look(b)).toBe('stalled')
  })
})

describe('a Replace that fails in every run (#433)', () => {
  /** The iPad replaces the household and fails each hour, after its sign of life; the phone has a deletion that waits for it. */
  const failing = async () => {
    const h = await house([chore('P'), ['task_members', { id: 'xP', task_id: 'P', member_id: 'm2' }]])
    await turnOffSync(h.ipad.db)
    await h.phone.remove('tasks', 'P')
    // The phone's deletion of the chore reaches iCloud, the one that follows does not.
    h.ck.remove(zone, 'tasks:P')
    h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: h.phone.user })
    let r = await h.phone.sync()
    if (r.kind === 'ok') r = await h.phone.sync()
    expect(r.kind).toBe('error')
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    expect((await h.phone.sync()).kind).toBe('ok')
    return h
  }
  const waits = async (d: SimDevice) => (await d.changeLog()).length > 0
  const hour = async (h: House, runs: boolean) => {
    h.ipad.tick(HOUR)
    h.phone.tick(HOUR)
    h.tablet.tick(HOUR)
    if (runs) {
      h.ck.inject({ method: 'modifyAtomic', code: 'quotaExceeded', user: 'owner' })
      expect((await h.ipad.sync()).kind).toBe('paused')
      h.ck.clearInjections()
    }
    expect((await h.phone.sync()).kind).toBe('ok')
  }

  it('is waited for 7 days, not for ever; when it finishes after all, every device ends the same', async () => {
    const h = await failing()
    let n = 0
    while ((await waits(h.phone)) && n < 24 * 10) {
      await hour(h, true)
      n++
    }
    expect(n).toBeGreaterThanOrEqual(24 * 7 - 1)
    expect(n).toBeLessThanOrEqual(24 * 7 + 1)
    // Later signs of life do not start the wait again.
    await h.phone.insert(...chore('Later'))
    for (let i = 0; i < 30; i++) await hour(h, true)
    expect(await waits(h.phone)).toBe(false)
    expect(h.ck.rowNames(zone)).toContain('tasks:Later')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await expectSame(h, ['tasks:Later'])
    expect(await h.phone.kv(KV_KEYS.syncReplacing)).toBeNull()
  })

  it('a wait that a build before this limit began ends too', async () => {
    const h = await failing()
    const { total: _total, ...old } = JSON.parse((await h.phone.kv(KV_KEYS.syncReplacing))!) as Record<string, unknown>
    await h.phone.db.run('UPDATE kv SET value = ? WHERE key = ?', [JSON.stringify(old), KV_KEYS.syncReplacing])
    for (let i = 0; i < 24 * 8; i++) await hour(h, true)
    expect(await waits(h.phone)).toBe(false)
  })

  it('one that goes on after a day of silence is waited for again', async () => {
    const h = await failing()
    for (let i = 0; i < 24 * 8; i++) await hour(h, true)
    const over = async () => (await waitsForReplace(h.phone.db)) === false
    expect(await over()).toBe(true)
    for (let i = 0; i < 23; i++) await hour(h, false)
    await hour(h, true)
    expect(await over()).toBe(true)
    for (let i = 0; i < 25; i++) await hour(h, false)
    await hour(h, true)
    expect(await over()).toBe(false)
    for (let i = 0; i < 24 * 6; i++) await hour(h, true)
    expect(await over()).toBe(false)
    for (let i = 0; i < 25; i++) await hour(h, true)
    expect(await over()).toBe(true)
  })
})

/** A small repeatable random generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Another range: SYNC_MERGE_SEEDS=432001-432300. */
const [FROM, TO] = (process.env.SYNC_MERGE_SEEDS || '432001-432030').split('-').map(Number)

describe('random edits around a stopped Replace that ends in a merge (#432)', () => {
  it.each(Array.from({ length: TO - FROM + 1 }, (_, i) => FROM + i))('seed %d: nothing added since is lost, the latest title of each row stays, every pantry amount counts once, and every device ends the same', async (seed) => {
    const next = random(seed)
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    const h = await house([chore('s1'), chore('s2'), event('s3'), dinner('s4', '2026-12-05'), pantryItem('s5', 'Rice', '1')])
    const all = [h.ipad, h.phone, h.tablet]
    let n = 0
    /** Chores and events a person added once the Replace was chosen, and those deleted since, by the device that did it. */
    const added = new Set<string>()
    const deleted = new Set<string>()
    /** The latest title a person gave a chore or an event, and the cups of each pantry item they added, both since then. */
    const titles = new Map<string, string>()
    const amounts = new Map<string, number>()
    let chosen = false
    const edit = async (d: SimDevice) => {
      // One clock for all, so that it is clear which edit is the latest.
      together(h, 1000)
      const id = `${d.name}${++n}`
      const kind = pick(['tasks', 'events', 'meals', 'pantry_items', 'list_items', 'assign', 'edit', 'edit', 'delete'])
      if (kind === 'tasks') await d.insert(...chore(id))
      else if (kind === 'events') await d.insert(...event(id))
      else if (kind === 'meals') {
        const date = `2026-12-0${1 + Math.floor(next() * 9)}`
        if (!(await d.all('meals')).some((m) => m.date === date)) await d.insert(...dinner(id, date))
      } else if (kind === 'pantry_items') {
        // Other names once the Replace was chosen: what others added before, it may delete.
        const name = pick(chosen ? ['Eggs', 'Oats', 'Salt'] : ['Rice', 'Flour', 'Milk'])
        const amount = 1 + Math.floor(next() * 9)
        if (!(await d.all('pantry_items')).some((p) => p.name === name)) {
          await d.insert(...pantryItem(id, name, String(amount)))
          if (chosen) amounts.set(name, (amounts.get(name) ?? 0) + amount)
        }
      } else if (kind === 'list_items') {
        if (await d.get('lists', 'l1')) await d.insert('list_items', { id, list_id: 'l1', text: id })
      } else if (kind === 'assign') {
        const task = pick(await d.all('tasks'))
        if (task && !(await d.db.get('SELECT 1 FROM task_members WHERE task_id = ? AND member_id = ?', [task.id as string, 'm2']))) {
          await d.insert('task_members', { id, task_id: task.id, member_id: 'm2' })
        }
      } else {
        const table = pick(['tasks', 'events'])
        const row = pick(await d.all(table))
        if (!row) return
        if (kind === 'edit') {
          await d.update(table, String(row.id), { title: `${id} edited` })
          if (chosen) titles.set(`${table}:${String(row.id)}`, `${id} edited`)
        } else {
          await d.remove(table, String(row.id))
          deleted.add(`${table}:${String(row.id)}`)
        }
        return
      }
      if (chosen && (kind === 'tasks' || kind === 'events')) added.add(`${kind}:${id}`)
    }
    const life = async (devices: readonly SimDevice[], steps: number) => {
      for (let i = 0; i < steps; i++) {
        const d = pick(devices)
        if (next() < 0.6) await edit(d)
        else if (await d.kv('sync.enabled')) expect(['ok', 'error', 'uploaded']).toContain((await d.sync()).kind)
      }
    }
    await life(all, 12)
    await turnOffSync(h.ipad.db)
    await life(all, 12)
    expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
    chosen = true
    let done = 0
    const stopAt = Math.floor(next() * 6)
    h.ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === h.ipad.user && done++ === stopAt) h.ck.network = false
    })
    const part = await h.ipad.upload()
    h.ck.onBefore(null)
    h.ck.network = true
    if (part.kind === 'uploaded') return
    await turnOffSync(h.ipad.db)
    // Up to two merges that stop too, turned off or not, and then one that finishes.
    for (let stops = Math.floor(next() * 3); ; stops--) {
      await life(all, 10)
      await hours(h, pick([1, 30]), next() < 0.5 ? [h.phone, h.tablet] : [h.phone])
      await life(all, 10)
      if (!(await h.ipad.kv('sync.upload'))) {
        if (h.ck.meta(zone)?.ready === 1) break
        expect(await h.ipad.engine.turnOn()).toEqual(mine)
        expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
      }
      const cut = stops > 0 ? Math.floor(next() * 8) : -1
      const race = Math.floor(next() * 4)
      let requests = 0
      h.ck.onBefore(async (call) => {
        if (!['modifyAtomic', 'saveMeta'].includes(call.method) || call.user !== h.ipad.user) return
        if (requests === cut) h.ck.network = false
        // Others go on while the merge runs, and send it at once or later.
        else if (requests === race) {
          await edit(h.phone)
          if (next() < 0.5) await h.phone.sync()
        }
        requests++
      })
      const r = await h.ipad.upload()
      h.ck.onBefore(null)
      h.ck.network = true
      if (cut < 0) expect(r).toEqual({ kind: 'uploaded' })
      if (r.kind === 'uploaded') break
      if (next() < 0.7) await turnOffSync(h.ipad.db)
    }
    await expectSame(h, [...added].filter((name) => !deleted.has(name)))
    for (const [name, title] of titles) {
      const [table, id] = name.split(':')
      const row = await h.phone.get(table, id)
      if (row && !deleted.has(name)) expect(row.title, name).toBe(title)
    }
    for (const [name, amount] of amounts) expect(await cups(h.phone, name), name).toBe(amount)
  })
})
