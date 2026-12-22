/**
 * The push (docs/specs/household-sync.md 8.1): atomic batches in foreign-key
 * order, stop at the first failed batch, per-batch acknowledgement, halving
 * after limitExceeded, unknownItem, held-back records, and natural keys that
 * change hands on one device.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openNodeDriver } from '../db/testing/node-driver'
import { REFUSED_DELETION_CYCLES } from './engine'
import { turnOffSync } from './state'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, savedNames, seedHousehold, sentNames, setupHousehold, SimDevice, syncUntilQuiet } from './testing/device'

const heldBack = async (d: { kv(k: string): Promise<string | null> }) => JSON.parse((await d.kv('sync.heldBack')) ?? '{}')

describe('failed batches', () => {
  it("a parent's batch fails while its child's batch would succeed: the push stops there; the next cycle sends both", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l2', text: 'Nails' })
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: 'lists:l2', retryAfterSeconds: 30 })
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'serviceUnavailable', retryAfterSeconds: 30 })
    expect(sentNames(ck, 'parent2', from)).toEqual([['lists:l2']])
    expect(ck.rowNames(zone)).not.toContain('list_items:li3')
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ lastError: 'serviceUnavailable' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l2', 'list_items:li3']))
    await ipad.sync()
    expect(await ipad.get('list_items', 'li3')).not.toBeNull()
  })

  it('an atomic batch with one conflicting record: the conflict is resolved and the batch sent again; nothing is acknowledged before it is saved', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.update('lists', 'l1', { name: 'Phone' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    let call = 0
    let seenBetween: unknown = null
    ck.onBefore(async (c) => {
      if (c.user !== 'parent2' || c.method !== 'modifyAtomic') return
      call++
      if (call === 1) {
        ipad.clock = phone.clock - 30_000
        await ipad.update('lists', 'l1', { name: 'iPad' })
        await ipad.sync()
      } else if (call === 2) {
        // Between the failed batch and its resend: li3 is still pending and unacknowledged.
        seenBetween = {
          log: (await phone.changeLog()).map((e) => e.row_id),
          known: await phone.db.get(`SELECT 1 AS x FROM sync_records WHERE row_id = 'li3'`),
        }
      }
    })
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    expect(call).toBe(2)
    expect(seenBetween).toEqual({ log: ['l1', 'li3'], known: null })
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Phone' })
    expect(ck.rowNames(zone)).toContain('list_items:li3')
    expect(await phone.changeLog()).toEqual([])
  })

  it('a batch halved after limitExceeded whose second half fails: the first half is acknowledged from the failure result, only the second half is sent again', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    ck.itemLimit = 2
    for (const id of ['li3', 'li4', 'li5', 'li6']) await phone.insert('list_items', { id, list_id: 'l1', text: id })
    ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', record: 'list_items:li5', retryAfterSeconds: 5 })
    const from = ck.calls.length
    expect(await phone.sync()).toMatchObject({ kind: 'error', code: 'zoneBusy' })
    expect(sentNames(ck, 'parent2', from)).toEqual([['list_items:li3', 'list_items:li4', 'list_items:li5', 'list_items:li6']])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['list_items:li3', 'list_items:li4']))
    expect(ck.rowNames(zone)).not.toContain('list_items:li5')
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['li5', 'li6'])
    const again = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', again)).toEqual([['list_items:li5', 'list_items:li6']])
    expect(await phone.changeLog()).toEqual([])
  })

  for (const code of ['zoneBusy', 'responseLost'] as const) {
    it(`a batch halved after limitExceeded whose second half fails as a whole (${code}): the first half is acknowledged from the error; the second half's stamps ${code === 'zoneBusy' ? 'leave sync.inflight' : 'stay, it may have been applied'} (R2-3)`, async () => {
      const ck = new FakeCloudKit()
      const { phone, zone } = await makePair(ck)
      ck.itemLimit = 2
      ck.separateHalves = true
      for (const id of ['li3', 'li4', 'li5', 'li6']) await phone.insert('list_items', { id, list_id: 'l1', text: id })
      // The first half is saved; then the second half's request fails as a whole.
      let halves = 0
      ck.onAfter(async (c) => {
        if (c.user === 'parent2' && c.method === 'modifyAtomic' && ++halves === 1) ck.inject({ method: 'modifyAtomic', code, user: 'parent2', retryAfterSeconds: 5 })
      })
      const from = ck.calls.length
      expect(await phone.sync()).toEqual({ kind: 'error', code, retryAfterSeconds: 5 })
      ck.onAfter(null)
      expect(sentNames(ck, 'parent2', from)).toEqual([
        ['list_items:li3', 'list_items:li4', 'list_items:li5', 'list_items:li6'],
        ['list_items:li3', 'list_items:li4'],
        ['list_items:li5', 'list_items:li6'],
      ])
      expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['list_items:li3', 'list_items:li4']))
      expect(ck.rowNames(zone)).not.toContain('list_items:li5')
      expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['li5', 'li6'])
      const inflight = JSON.parse((await phone.kv('sync.inflight')) ?? '{}') as Record<string, string[]>
      expect(Object.keys(inflight)).toEqual(code === 'zoneBusy' ? [] : ['list_items:li5', 'list_items:li6'])
      // The first half is known to be in the cloud: the next push sends only the rest, with no conflict.
      const again = ck.calls.length
      expect((await phone.sync()).kind).toBe('ok')
      expect(sentNames(ck, 'parent2', again)).toEqual([['list_items:li5', 'list_items:li6']])
      expect(ck.stats.serverRecordChanged).toBe(0)
      expect(await phone.changeLog()).toEqual([])
      expect(await phone.kv('sync.inflight')).toBeNull()
    })
  }

  it('a request that certainly saved nothing forgets only the stamps it carried: an earlier send of the record whose answer never came keeps its stamp (R2-3)', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    ck.inject({ method: 'modifyAtomic', code: 'responseLost', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'responseLost' })
    const lost = (JSON.parse((await phone.kv('sync.inflight'))!) as Record<string, string[]>)['list_items:li3']
    expect(lost).toHaveLength(1)
    phone.tick(60_000)
    await phone.update('list_items', 'li3', { text: 'Eggs x12' })
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'networkUnavailable' })
    expect(JSON.parse((await phone.kv('sync.inflight'))!)).toEqual({ 'list_items:li3': lost })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.kv('sync.inflight')).toBeNull()
  })

  it('a save answered unknownItem whose local cascade removes rows queued for later batches: the later batches are rebuilt and never save them', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.update('lists', 'l1', { name: 'Food' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    let done = false
    ck.onBefore(async (c) => {
      if (done || c.user !== 'parent2' || c.method !== 'modifyAtomic') return
      done = true
      await ipad.remove('lists', 'l1')
      await ipad.sync()
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    // The cascade's own deletions (newer log entries) go out with the next cycle.
    expect((await phone.sync()).kind).toBe('ok')
    expect(savedNames(ck, 'parent2', from)).toEqual(['lists:l1'])
    for (const d of [ipad, phone]) {
      expect(await d.all('lists')).toEqual([])
      expect(await d.all('list_items')).toEqual([])
    }
    expect(ck.rowNames(zone).filter((n) => n.startsWith('list'))).toEqual([])
    expect(await phone.changeLog()).toEqual([])
  })
})

describe('a save whose acknowledgement was lost (8.3 rule 2)', () => {
  it('an edit made after it on a device whose clock is behind gets the same stamp: it is pushed, not taken as already saved', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    phone.clock -= 10 * 60_000
    await ipad.update('lists', 'l1', { name: 'A' })
    await ipad.sync()
    await phone.sync()
    // The phone's edits are older than the iPad's version by its clock: each is stamped the iPad's time + 1 ms.
    await phone.update('lists', 'l1', { name: 'B' })
    ck.onAfter((call) => {
      if (call.user === 'parent2' && call.method === 'modifyAtomic') throw new Error('simulated crash before the acknowledgement')
    })
    await expect(phone.sync()).rejects.toThrow('simulated crash')
    ck.onAfter(null)
    await phone.update('lists', 'l1', { name: 'C' })
    await syncUntilQuiet([phone, ipad])
    expect((await phone.get('lists', 'l1'))?.name).toBe('C')
    expect((await ipad.get('lists', 'l1'))?.name).toBe('C')
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'C' })
  })

  it("an edit made after it once the clock stepped back has an older stamp than the save: the edit still wins (8.3 rule 4)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.update('lists', 'l1', { name: 'One' })
    ck.onAfter((call) => {
      if (call.user === 'owner' && call.method === 'modifyAtomic') throw new Error('simulated crash before the acknowledgement')
    })
    await expect(ipad.sync()).rejects.toThrow('simulated crash')
    ck.onAfter(null)
    ipad.clock -= 60_000
    await ipad.update('lists', 'l1', { name: 'Two' })
    await syncUntilQuiet([ipad, phone])
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Two')
    expect((await phone.get('lists', 'l1'))?.name).toBe('Two')
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Two' })
  })

  it("a device restored from a backup of another (same device id) with an older edit pending does not roll back that device's later edits (P4)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.update('lists', 'l1', { name: 'v1' })
    // An iOS device backup with the v1 edit still pending, restored later onto a new phone.
    const dir = mkdtempSync(join(tmpdir(), 'sync-clone-'))
    const file = join(dir, 'clone.db')
    await phone.db.exec(`VACUUM INTO '${file}'`)
    await phone.sync()
    phone.tick(60_000)
    await phone.update('lists', 'l1', { name: 'v2' })
    await phone.sync()
    const clone = new SimDevice(ck, openNodeDriver(file), {
      name: 'clone',
      user: 'parent2',
      scope: 'shared',
      deviceId: phone.deviceId,
      start: new Date(phone.clock + 120_000).toISOString(),
    })
    expect(await clone.kv('device_id')).toBe(phone.deviceId)
    try {
      await syncUntilQuiet([clone, phone, ipad])
      for (const d of [clone, phone, ipad]) expect((await d.get('lists', 'l1'))?.name, d.name).toBe('v2')
      expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'v2' })
    } finally {
      clone.db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a conflict on a row deleted here after the push collected it (F6)', () => {
  it('delete wins: the row is not written back, the deletion is pushed, and it is gone on both devices and in the cloud', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.update('list_items', 'li1', { text: 'Milk (2%)' })
    let armed = true
    ck.onBefore(async (call) => {
      if (!armed || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      armed = false
      // While the phone's save is in flight: the iPad edits the item and syncs; the person on the phone deletes it.
      await ipad.update('list_items', 'li1', { text: 'Oat milk' })
      await ipad.sync()
      await phone.remove('list_items', 'li1')
    })
    await phone.sync()
    ck.onBefore(null)
    // Not written back while its deletion waits to be pushed.
    expect(await phone.get('list_items', 'li1')).toBeNull()
    await syncUntilQuiet([phone, ipad])
    expect(await phone.get('list_items', 'li1')).toBeNull()
    expect(await ipad.get('list_items', 'li1')).toBeNull()
    expect(ck.rowNames(zone)).not.toContain('list_items:li1')
  })
})

describe('held-back records', () => {
  it('a row CloudKit refuses for good is held back and listed; later batches still push; it is tried again after its next edit', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Big', star_cost: 5 })
    await phone.insert('pantry_items', { id: 'p1', household_id: 'h1', name: 'Rice', name_key: 'rice' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'rewards:rw1' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).toContain('pantry_items:p1')
    expect(ck.rowNames(zone)).not.toContain('rewards:rw1')
    expect(await heldBack(phone)).toEqual({ 'rewards:rw1': { seq: expect.any(Number), code: 'invalidArguments', build: '1' } })
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 1 })
    // Skipped while nothing changes: no further attempt.
    const from = ck.calls.length
    await phone.sync()
    expect(savedNames(ck, 'parent2', from)).toEqual([])
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['rw1'])
    // The next edit tries again.
    await phone.update('rewards', 'rw1', { title: 'Smaller' })
    await phone.sync()
    expect(ck.rows(zone)['rewards:rw1']).toMatchObject({ title: 'Smaller' })
    expect(await heldBack(phone)).toEqual({})
    await ipad.sync()
    expect(await ipad.get('rewards', 'rw1')).not.toBeNull()
  })

  it('a restored row whose id is not a valid record name is held back before any save, and tried again after an app update', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    const longId = 'x'.repeat(300)
    await phone.insert('lists', { id: 'liste-é', household_id: 'h1', name: 'Non-ASCII id' })
    await phone.insert('lists', { id: longId, household_id: 'h1', name: 'Too long' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from).flat()).toEqual(['list_items:li3'])
    expect(Object.entries(await heldBack(phone)).map(([n, e]) => [n.slice(0, 12), (e as { code: string }).code]).sort()).toEqual([
      ['lists:liste-', 'badName'],
      ['lists:xxxxxx', 'badName'],
    ])
    expect(ck.rowNames(zone)).toContain('list_items:li3')
    // An app update tries again (and holds them back again: the ids are still not valid names).
    phone.remake({ build: '2' })
    await phone.sync()
    expect(Object.values(await heldBack(phone)).map((e) => (e as { build: string }).build)).toEqual(['2', '2'])
  })

  it("a held-back save's children wait with it, and theirs; they go once it does; nothing dangles meanwhile", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l2', text: 'Nails' })
    await phone.insert('events', { id: 'e2', household_id: 'h1', title: 'Swim', start_time: '2026-12-02T09:00:00' })
    await phone.insert('events', { id: 'e2x', household_id: 'h1', title: 'Swim', start_time: '2026-12-09T09:00:00', recurrence_parent_id: 'e2' })
    await phone.insert('event_members', { id: 'em2', event_id: 'e2x', member_id: 'm1' })
    // A row in the cloud that references a held-back row is not in its way: its own children still go.
    await phone.insert('members', { id: 'm3', household_id: 'h1', name: 'Gran', role: 'admin', color: '#123456' })
    await phone.update('tasks', 't1', { assigned_member_id: 'm3' })
    await phone.insert('task_members', { id: 'tm1', task_id: 't1', member_id: 'm1' })
    await phone.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Big', star_cost: 5 })
    for (const name of ['lists:l2', 'events:e2', 'members:m3']) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: name, op: 'save' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(Object.keys(await heldBack(phone)).sort()).toEqual(['events:e2', 'lists:l2', 'members:m3'])
    const cloud = ck.rowNames(zone)
    for (const n of ['lists:l2', 'list_items:li3', 'events:e2', 'events:e2x', 'event_members:em2', 'members:m3']) expect(cloud).not.toContain(n)
    expect(cloud).toEqual(expect.arrayContaining(['rewards:rw1', 'task_members:tm1']))
    expect(ck.rows(zone)['tasks:t1']).toMatchObject({ assigned_member_id: null })
    expect((await phone.changeLog()).map((e) => e.row_id).sort()).toEqual(['e2', 'e2x', 'em2', 'l2', 'li3', 'm3', 't1'])
    await ipad.sync()
    expect(await ipad.quarantine()).toEqual([])
    // Nothing is tried again while nothing changes.
    const from = ck.calls.length
    await phone.sync()
    expect(savedNames(ck, 'parent2', from)).toEqual([])
    // Edited (or after an app update), each held-back row goes with the rows that waited for it.
    await phone.update('lists', 'l2', { name: 'Tools' })
    await phone.update('members', 'm3', { name: 'Granny' })
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    expect(await heldBack(phone)).toEqual({})
    expect(await phone.changeLog()).toEqual([])
    for (const t of ['lists', 'list_items', 'events', 'event_members', 'members', 'tasks', 'task_members']) expect(await ipad.all(t)).toEqual(await phone.all(t))
    expect(await ipad.quarantine()).toEqual([])
  })

  it('turned off and joined again with rows held back: what never reached iCloud goes, and no child waits anywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await phone.insert('list_items', { id: 'li3', list_id: 'l2', text: 'Nails' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'lists:l2', op: 'save' })
    expect((await phone.sync()).kind).toBe('ok')
    await turnOffSync(phone.db)
    expect((await phone.engine.join(zone)).kind).toBe('joined')
    expect(await phone.get('lists', 'l2')).toBeNull()
    expect(await phone.get('list_items', 'li3')).toBeNull()
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await d.quarantine()).toEqual([])
      expect(await d.db.all('PRAGMA foreign_key_check')).toEqual([])
    }
    expect(ck.rowNames(zone).filter((n) => n.startsWith('list'))).toEqual(['list_items:li1', 'lists:l1'])
  })

  it("a held-back update that clears a reference (ON DELETE SET NULL) keeps the referenced row's deletion back with it", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Big', star_cost: 5 })
        await d.insert('reward_redemptions', { id: 'rd1', reward_id: 'rw1', member_id: 'm2', stars_spent: 5 })
      },
    })
    await phone.remove('rewards', 'rw1')
    expect((await phone.get('reward_redemptions', 'rd1'))?.reward_id).toBeNull()
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'reward_redemptions:rd1', op: 'save' })
    expect((await phone.sync()).kind).toBe('ok')
    // The cloud's rd1 still references rw1, so rw1 stays there too, and the status says a deletion waits.
    expect(ck.rows(zone)['reward_redemptions:rd1']).toMatchObject({ reward_id: 'rw1' })
    expect(ck.rowNames(zone)).toContain('rewards:rw1')
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 1, deletionsWaiting: 1 })
    // Turned off and joined again: the deletion is undone with the update; nothing waits on any device.
    await turnOffSync(phone.db)
    expect((await phone.engine.join(zone)).kind).toBe('joined')
    await phone.remove('rewards', 'rw1')
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'reward_redemptions:rd1', op: 'save' })
    await syncUntilQuiet([phone, ipad])
    expect(ck.rowNames(zone)).toContain('rewards:rw1')
    // After an app update both go.
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    expect(ck.rowNames(zone)).not.toContain('rewards:rw1')
    expect(ck.rows(zone)['reward_redemptions:rd1']).toMatchObject({ reward_id: null })
    for (const d of [ipad, phone]) {
      expect(await d.all('rewards')).toEqual([])
      expect(await d.quarantine()).toEqual([])
    }
  })

  it('a held-back event does not stop a dinner being deleted and planned again in its slot: the deletion still goes first (P1)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        // mA was made on a device whose clock was ahead: it was created "last".
        await d.insert('meals', { id: 'mA', household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Tacos', created_at: '2026-12-01T12:00:00.000Z' })
        await d.insert('events', { id: 'e1', household_id: 'h1', title: 'Swim', start_time: '2026-12-02T09:00:00' })
      },
    })
    await phone.update('events', 'e1', { title: 'Swim 2' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:e1', op: 'save' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(Object.keys(await heldBack(phone))).toEqual(['events:e1'])
    await phone.remove('meals', 'mA')
    await phone.insert('meals', { id: 'mB', household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Pizza' })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from).flat()).toEqual(['meals:mA', 'meals:mB'])
    await syncUntilQuiet([ipad, phone])
    await phone.update('events', 'e1', { title: 'Swim 3' })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect((await d.all('meals')).map((m) => m.id)).toEqual(['mB'])
    expect(ck.rowNames(zone).filter((n) => n.startsWith('meals'))).toEqual(['meals:mB'])
  })

  it("a series split whose new master is held back keeps the old master's deletion back: the moved override is not lost (P6)", async () => {
    for (const big of [true, false]) {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
          await d.insert('events', {
            id: 'O',
            household_id: 'h1',
            title: 'Soccer at the far field',
            start_time: '2026-12-09T18:00:00',
            end_time: '2026-12-09T19:00:00',
            recurrence_parent_id: 'S',
            original_start: '2026-12-09T17:00:00',
          })
        },
      })
      // What "this and following" does with nothing of the series before the cut (lib/event-series.ts):
      // a new master N, the override moved to it, the old master deleted.
      const description = big ? 'x'.repeat(1_100_000) : 'Tuesdays now'
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', description, start_time: '2026-12-01T17:00:00', end_time: '2026-12-01T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      if (!big) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:N', op: 'save' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
      await phone.remove('events', 'S')
      expect((await phone.sync()).kind).toBe('ok')
      expect(ck.rowNames(zone).filter((n) => n.startsWith('events'))).toEqual(['events:O', 'events:S'])
      expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 1, savesWaiting: 1, deletionsWaiting: 1 })
      await syncUntilQuiet([ipad, phone])
      expect(await phone.get('events', 'O')).toMatchObject({ recurrence_parent_id: 'N' })
      // Once N goes, so do the move and the deletion.
      await phone.update('events', 'N', { description: 'Tuesdays now, at 5' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.all('events')).map((e) => [e.id, e.recurrence_parent_id]), d.name).toEqual([
          ['N', null],
          ['O', 'N'],
        ])
        expect(await d.quarantine()).toEqual([])
      }
      expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 0, savesWaiting: 0, deletionsWaiting: 0 })
    }
  })

  it('a dinner in the cloud that waits for a held-back recipe keeps its old day: a new dinner on that day waits too (P5)', async () => {
    for (const big of [true, false]) {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('meals', { id: 'm1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
        },
      })
      await phone.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Big', description: big ? 'x'.repeat(1_100_000) : 'small' })
      if (!big) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'recipes:r1', op: 'save' })
      await phone.update('meals', 'm1', { date: '2026-12-08', recipe_id: 'r1' })
      phone.tick(3_600_000)
      await phone.insert('meals', { id: 'm2', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
      expect((await phone.sync()).kind).toBe('ok')
      expect(ck.rowNames(zone).filter((n) => n.startsWith('meals'))).toEqual(['meals:m1'])
      await syncUntilQuiet([ipad, phone])
      expect((await phone.all('meals')).map((m) => [m.id, m.date])).toEqual([
        ['m1', '2026-12-08'],
        ['m2', '2026-12-07'],
      ])
      // Once the recipe goes, so do both dinners, together.
      await phone.update('recipes', 'r1', { description: 'small again' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.all('meals')).map((m) => [m.id, m.date, m.recipe_id])).toEqual([
          ['m1', '2026-12-08', 'r1'],
          ['m2', '2026-12-07', null],
        ])
        expect(await d.quarantine()).toEqual([])
      }
    }
  })

  it("the first upload holds back a row's children with it, and theirs; a joining device quarantines nothing", async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', engine: { batchSize: 3 } })
    const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared' })
    await seedHousehold(ipad)
    // Refused for good by CloudKit, and an id that is not a valid record name (held before any save).
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await ipad.insert('list_items', { id: 'li3', list_id: 'l2', text: 'Nails' })
    await ipad.insert('events', { id: 'ev-é', household_id: 'h1', title: 'Swim', start_time: '2026-12-02T09:00:00' })
    await ipad.insert('events', { id: 'ev-x', household_id: 'h1', title: 'Swim', start_time: '2026-12-09T09:00:00', recurrence_parent_id: 'ev-é' })
    await ipad.insert('event_members', { id: 'em-x', event_id: 'ev-x', member_id: 'm1' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'lists:l2', op: 'save' })
    const zone = await setupHousehold(ck, ipad, [phone])
    const cloud = ck.rowNames(zone)
    for (const n of ['lists:l2', 'list_items:li3', 'events:ev-x', 'event_members:em-x']) expect(cloud).not.toContain(n)
    expect(cloud).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1', 'tasks:t1']))
    expect(Object.keys(await heldBack(ipad)).map((n) => n.slice(0, 8)).sort()).toEqual(['events:e', 'lists:l2'])
    expect(await phone.quarantine()).toEqual([])
    // The ordinary push keeps them waiting, and sends l2 and li3 once l2 is edited.
    await syncUntilQuiet([ipad, phone])
    expect(ck.rowNames(zone)).not.toContain('list_items:li3')
    await ipad.update('lists', 'l2', { name: 'Tools' })
    await syncUntilQuiet([ipad, phone])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l2', 'list_items:li3']))
    expect(ck.rowNames(zone)).not.toContain('events:ev-x')
    expect(await phone.get('list_items', 'li3')).not.toBeNull()
    expect(await phone.quarantine()).toEqual([])
  })

  it('a deletion CloudKit refuses for good is not held back: the push stops before its parent is deleted, and both go next time', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.remove('lists', 'l1')
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'list_items:li1', op: 'delete' })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'invalidArguments' })
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    expect(await heldBack(phone)).toEqual({})
    await syncUntilQuiet([phone, ipad])
    expect(ck.rowNames(zone).filter((n) => n.startsWith('list'))).toEqual([])
    expect(await ipad.all('lists')).toEqual([])
    expect(await ipad.quarantine()).toEqual([])
  })

  it('a deletion CloudKit keeps refusing pauses the device with a reason that names it; it clears once the deletion goes (P3)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { batchSize: 1 } },
      seed: async (d) => {
        await d.insert('meals', { id: 'mA', household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    await phone.remove('meals', 'mA')
    await phone.insert('meals', { id: 'mC', household_id: 'h1', date: '2026-12-11', meal_type: 'dinner', title: 'Soup' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:mA', op: 'delete', times: 1000 })
    const results: unknown[] = []
    for (let i = 0; i < REFUSED_DELETION_CYCLES; i++) {
      phone.tick(60_000)
      results.push(await phone.sync())
    }
    expect(results.slice(0, -1)).toEqual(Array(REFUSED_DELETION_CYCLES - 1).fill({ kind: 'error', code: 'invalidArguments' }))
    expect(results.at(-1)).toEqual({ kind: 'paused', reason: 'deletion_refused' })
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'deletion_refused', pausedRecord: 'meals:mA', lastError: 'invalidArguments' })
    // The meals saves behind the deletion (sent ahead of them, 8.1 step 2) were not sent.
    expect(ck.rowNames(zone)).toContain('meals:mA')
    expect(ck.rowNames(zone)).not.toContain('meals:mC')
    // Refused once after an app update: paused at once.
    ck.clearInjections()
    await phone.kv('sync.refusedDeletion').then((v) => expect(JSON.parse(v!)).toMatchObject({ name: 'meals:mA', cycles: REFUSED_DELETION_CYCLES, build: '1' }))
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:mA', op: 'delete' })
    phone.remake({ build: '2' })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'deletion_refused' })
    // Once CloudKit takes it, everything goes and the pause clears.
    await syncUntilQuiet([phone, ipad])
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: null, pausedRecord: null, lastError: null })
    expect(await phone.kv('sync.refusedDeletion')).toBeNull()
    expect(ck.rowNames(zone)).toContain('meals:mC')
    expect(ck.rowNames(zone)).not.toContain('meals:mA')
    expect(await ipad.get('meals', 'mA')).toBeNull()
  })

  it('a row whose record would be too large is held back', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    await phone.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Huge', description: 'x'.repeat(1_100_000) })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await heldBack(phone)).toEqual({ 'recipes:r1': expect.objectContaining({ code: 'tooLarge' }) })
    expect(ck.rowNames(zone)).not.toContain('recipes:r1')
  })
})

describe('a natural key that moves across a batch boundary', () => {
  it('a dinner moved to Tuesday and a new one on Monday (sorted first), one record per batch, the iPad syncing in between: both stay', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      phone: { engine: { batchSize: 1 } },
      seed: async (d) => {
        await d.insert('meals', { id: 'z1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    await phone.update('meals', 'z1', { date: '2026-12-08' })
    await phone.insert('meals', { id: 'a1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
    let n = 0
    ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2' && ++n === 1) {
        ck.onAfter(null)
        expect((await ipad.sync()).kind).toBe('ok')
      }
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    // The record already in the cloud (the move) goes ahead of the new row taking its old day.
    expect(sentNames(ck, 'parent2', from)).toEqual([['meals:z1'], ['meals:a1']])
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.all('meals')).map((m) => [m.id, m.date]), d.name).toEqual([
        ['a1', '2026-12-07'],
        ['z1', '2026-12-08'],
      ])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })
})

describe('swaps and chains of natural keys among rows already in the cloud (#292)', () => {
  const dinners = (ids: readonly string[], days: readonly string[]) => async (d: SimDevice) => {
    for (const [i, id] of ids.entries()) await d.insert('meals', { id, household_id: 'h1', date: days[i], meal_type: 'dinner', title: `Dinner ${id}` })
  }
  const meals = async (d: SimDevice) => (await d.all('meals')).map((m) => [m.id, m.date])

  /** The phone pushes one record per batch (a group aside); the iPad syncs after each of its batches. */
  async function pushWithIpadBetween(ck: FakeCloudKit, ipad: SimDevice, phone: SimDevice) {
    ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2') expect((await ipad.sync()).kind).toBe('ok')
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    ck.onAfter(null)
    return sentNames(ck, 'parent2', from)
  }

  it('two dinners swap days (through a free day), one record per batch, the iPad syncing in between: they go as one group, nothing is folded', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { engine: { batchSize: 1 } }, seed: dinners(['m1', 'm2'], ['2026-12-07', '2026-12-08']) })
    await phone.update('meals', 'm1', { date: '2026-12-09' })
    await phone.update('meals', 'm2', { date: '2026-12-07' })
    await phone.update('meals', 'm1', { date: '2026-12-08' })
    expect(await pushWithIpadBetween(ck, ipad, phone)).toEqual([['meals:m1', 'meals:m2']])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await meals(d), d.name).toEqual([
        ['m1', '2026-12-08'],
        ['m2', '2026-12-07'],
      ])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('a chain (every dinner one day later), with a new dinner on the first day: the moves go as one group ahead of the new row', async () => {
    const ck = new FakeCloudKit()
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const { ipad, phone } = await makePair(ck, { phone: { engine: { batchSize: 1 } }, seed: dinners(['m1', 'm2', 'm3'], days) })
    await phone.update('meals', 'm3', { date: days[3] })
    await phone.update('meals', 'm2', { date: days[2] })
    await phone.update('meals', 'm1', { date: days[1] })
    await phone.insert('meals', { id: 'a0', household_id: 'h1', date: days[0], meal_type: 'dinner', title: 'New' })
    expect(await pushWithIpadBetween(ck, ipad, phone)).toEqual([['meals:m1', 'meals:m2', 'meals:m3'], ['meals:a0']])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await meals(d), d.name).toEqual([
        ['a0', days[0]],
        ['m1', days[1]],
        ['m2', days[2]],
        ['m3', days[3]],
      ])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('a group CloudKit cannot take in one request is sent again without the group, not held back', async () => {
    const ck = new FakeCloudKit()
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const { ipad, phone } = await makePair(ck, { seed: dinners(['m1', 'm2', 'm3'], days) })
    await phone.update('meals', 'm3', { date: days[3] })
    await phone.update('meals', 'm2', { date: days[2] })
    await phone.update('meals', 'm1', { date: days[1] })
    ck.itemLimit = 2
    expect((await phone.sync()).kind).toBe('ok')
    expect(await heldBack(phone)).toEqual({})
    expect(await phone.changeLog()).toEqual([])
    ck.itemLimit = 400
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) expect(await meals(d), d.name).toEqual([['m1', days[1]], ['m2', days[2]], ['m3', days[3]]])
  })

  it('a swap a Replace left to the push (one side held back, the other waiting) goes as one group once the hold clears', async () => {
    const ck = new FakeCloudKit()
    const days = ['2026-12-07', '2026-12-08']
    const { ipad, phone, zone } = await makePair(ck, { ipad: { engine: { batchSize: 1 } }, seed: dinners(['m1', 'm2'], days) })
    await turnOffSync(ipad.db)
    // While off, the two dinners swap days (through a free day).
    await ipad.update('meals', 'm1', { date: '2026-12-09' })
    await ipad.update('meals', 'm2', { date: days[0] })
    await ipad.update('meals', 'm1', { date: days[1] })
    // CloudKit refuses m1 on this build: the Replace holds it back, and m2, which takes m1's day, waits with it.
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:m1', op: 'save', times: 1_000_000 })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(Object.keys(await heldBack(ipad))).toEqual(['meals:m1'])
    expect((ck.rows(zone)['meals:m2'] as { date: string }).date).toBe(days[1])
    ck.clearInjections()
    ipad.remake({ build: '2' })
    ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'owner') expect((await phone.sync()).kind).toBe('ok')
    })
    const from = ck.calls.length
    expect((await ipad.sync()).kind).toBe('ok')
    ck.onAfter(null)
    expect(sentNames(ck, 'owner', from)).toEqual([['meals:m1', 'meals:m2']])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await meals(d), d.name).toEqual([
        ['m1', days[1]],
        ['m2', days[0]],
      ])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })
})

describe('natural keys that change hands on one device', () => {
  async function offlineChanges(batchSize: number, fillers: number) {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { batchSize } },
      seed: async (d) => {
        await d.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00' })
        await d.insert('event_members', { id: 'em1', event_id: 'e1', member_id: 'm2' })
        await d.insert('pantry_items', { id: 'p1', household_id: 'h1', name: 'Rice', name_key: 'rice' })
      },
    })
    // Offline on the phone: a member removed from the event and added again; a pantry item deleted and added again.
    await phone.remove('event_members', 'em1')
    await phone.insert('event_members', { id: 'em0', event_id: 'e1', member_id: 'm2' })
    await phone.remove('pantry_items', 'p1')
    await phone.insert('pantry_items', { id: 'p0', household_id: 'h1', name: 'Rice', name_key: 'rice' })
    for (let i = 0; i < fillers; i++) await phone.insert('rewards', { id: `rw${String(i).padStart(3, '0')}`, household_id: 'h1', title: `R${i}`, star_cost: 1 })
    // The iPad pulls between every batch the phone sends.
    ck.onBefore(async (c) => {
      if (c.user === 'parent2' && c.method === 'modifyAtomic') await ipad.sync()
    })
    const from = ck.calls.length
    await phone.sync()
    ck.onBefore(null)
    await syncUntilQuiet([ipad, phone])
    return { ck, ipad, phone, zone, batches: sentNames(ck, 'parent2', from) }
  }

  for (const [label, batchSize, fillers] of [
    ['everything in one batch', 200, 0],
    ['more than 200 records, deletions and saves in different batches', 200, 199],
    ['one record per batch', 1, 0],
  ] as const) {
    it(`the member stays on the event and the item in the pantry on every device (${label})`, async () => {
      const { ck, ipad, phone, zone, batches } = await offlineChanges(batchSize, fillers)
      const flat = batches.flat()
      // The old holder's deletion goes ahead of the new holder.
      expect(flat.indexOf('pantry_items:p1')).toBeLessThan(flat.indexOf('pantry_items:p0'))
      expect(flat.indexOf('event_members:em1')).toBeLessThan(flat.indexOf('event_members:em0'))
      if (fillers > 0) {
        const batchOf = (n: string) => batches.findIndex((b) => b.includes(n))
        expect(batchOf('pantry_items:p1')).toBeLessThan(batchOf('pantry_items:p0'))
      }
      for (const d of [ipad, phone]) {
        expect((await d.all('event_members')).map((r) => [r.id, r.member_id])).toEqual([['em0', 'm2']])
        expect((await d.all('pantry_items')).map((r) => [r.id, r.name])).toEqual([['p0', 'Rice']])
        expect(await d.quarantine()).toEqual([])
      }
      expect(ck.rowNames(zone).filter((n) => /^(pantry_items|event_members):/.test(n))).toEqual(['event_members:em0', 'pantry_items:p0'])
    })
  }
})
