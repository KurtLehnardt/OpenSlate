/**
 * Two simulated devices on a FakeCloudKit (docs/specs/household-sync.md 16.2):
 * the everyday push and pull, echo removal, last write wins per row with
 * version stamps, a crash before an acknowledgement, an edit during a push,
 * delete wins, and a cascade racing an insert.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, sentNames, syncUntilQuiet } from './testing/device'

describe('push and pull', () => {
  it('the phone adds a list item: after one cycle on each device the iPad has the same row; change_log is empty on both', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('list_items', 'li2')).toEqual(await phone.get('list_items', 'li2'))
    expect(await ipad.changeLog()).toEqual([])
    expect(await phone.changeLog()).toEqual([])
  })

  it('echo: after applying remote rows a push sends nothing', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    await phone.update('lists', 'l1', { name: 'Food' })
    await phone.remove('tasks', 't1')
    await phone.sync()
    const before = ck.calls.length
    expect(await ipad.sync()).toMatchObject({ kind: 'ok', pushed: 0 })
    expect(sentNames(ck, 'owner', before)).toEqual([])
    expect(await ipad.changeLog()).toEqual([])
    expect(await ipad.get('tasks', 't1')).toBeNull()
  })

  it('echo: a pantry row whose name_key this device computes differently is not pushed back', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    // Another device on another key version: its name_key is not this build's pantryNameKey('Brown Rice').
    await phone.insert('pantry_items', { id: 'p1', household_id: 'h1', name: 'Brown Rice', name_key: 'brown-rice-v0' })
    await phone.sync()
    const before = ck.calls.length
    expect(await ipad.sync()).toMatchObject({ kind: 'ok', pushed: 0 })
    expect(sentNames(ck, 'owner', before)).toEqual([])
    const row = await ipad.get('pantry_items', 'p1')
    expect(row?.name_key).toBe('brown rice')
    expect(await ipad.changeLog()).toEqual([])
  })
})

describe('last write wins per row', () => {
  it('concurrent edits to the same row: both devices end with the version with the higher stamp', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('lists', 'l1', { name: 'iPad name' })
    phone.clock = ipad.clock + 5_000
    await phone.update('lists', 'l1', { name: 'Phone name' })
    await ipad.sync()
    await phone.sync() // pulls the iPad's version, keeps its own newer edit and pushes it
    await ipad.sync()
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Phone name')
    expect((await phone.get('lists', 'l1'))?.name).toBe('Phone name')
    expect(ck.rows({ zoneName: 'household', ownerName: 'owner' })['lists:l1']).toMatchObject({ name: 'Phone name' })
  })

  it('the same, with the older edit pushed last: the newer stamp still wins', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    phone.clock = ipad.clock + 5_000
    await phone.update('lists', 'l1', { name: 'Phone name' })
    ipad.clock = phone.clock + 5_000
    await ipad.update('lists', 'l1', { name: 'iPad name' })
    await phone.sync()
    await ipad.sync() // conflict: its pending edit is newer
    await phone.sync()
    for (const d of [ipad, phone]) expect((await d.get('lists', 'l1'))?.name).toBe('iPad name')
  })

  it('equal times break on device_id', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { ipad: { deviceId: 'aaa-ipad' }, phone: { deviceId: 'zzz-phone' } })
    const at = '2026-12-01T12:00:00.000Z'
    await ipad.db.run(`UPDATE lists SET name = 'iPad', updated_at = ? WHERE id = 'l1'`, [at])
    await phone.db.run(`UPDATE lists SET name = 'Phone', updated_at = ? WHERE id = 'l1'`, [at])
    await phone.sync()
    await ipad.sync()
    await phone.sync()
    // 'zzz-phone' > 'aaa-ipad'.
    for (const d of [ipad, phone]) expect((await d.get('lists', 'l1'))?.name).toBe('Phone')
  })

  it('concurrent edits to different rows: both kept', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('lists', 'l1', { name: 'Food' })
    await phone.update('tasks', 't1', { title: 'Wash up' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.get('lists', 'l1'))?.name).toBe('Food')
      expect((await d.get('tasks', 't1'))?.title).toBe('Wash up')
    }
  })

  it('sequential edits with the second device clock 10 minutes behind: the later edit wins everywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    phone.clock = ipad.clock - 10 * 60_000
    await ipad.update('lists', 'l1', { name: 'First' })
    await ipad.sync()
    await phone.sync()
    // The phone's clock says this edit is ten minutes older than the iPad's; it is still the later edit.
    await phone.update('lists', 'l1', { name: 'Second' })
    await phone.sync()
    await ipad.sync()
    for (const d of [ipad, phone]) expect((await d.get('lists', 'l1'))?.name).toBe('Second')
  })
})

describe('crashes and edits during a push', () => {
  it('a crash between a save and its acknowledgement: the next cycle recognises its own versions', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.update('lists', 'l1', { name: 'Food' })
    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    ck.onAfter((call) => {
      if (call.method === 'modifyAtomic') throw new Error('crash')
    })
    await expect(phone.sync()).rejects.toThrow('crash')
    ck.onAfter(null)
    const rowsBefore = { lists: await phone.all('lists'), items: await phone.all('list_items') }
    expect((await phone.changeLog()).length).toBeGreaterThan(0)
    const from = ck.calls.length
    expect(await phone.sync()).toMatchObject({ kind: 'ok', pushed: 0 })
    // No data change, no extra save (no conflict), change_log empty.
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect({ lists: await phone.all('lists'), items: await phone.all('list_items') }).toEqual(rowsBefore)
    expect(await phone.changeLog()).toEqual([])
    await ipad.sync()
    expect((await ipad.get('list_items', 'li2'))?.text).toBe('Eggs')
  })

  it('an edit made while a push is in flight, and the push conflicts: the edit survives and is pushed next', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.update('lists', 'l1', { name: 'Phone 1' })
    let done = false
    ck.onBefore(async (call) => {
      if (done || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      done = true
      // Meanwhile the iPad saves the same row, and the person edits it again on the phone.
      await ipad.update('lists', 'l1', { name: 'iPad' })
      await ipad.sync()
      phone.clock = ipad.clock + 1_000
      await phone.update('lists', 'l1', { name: 'Phone 2' })
    })
    await phone.sync()
    ck.onBefore(null)
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect((await d.get('lists', 'l1'))?.name).toBe('Phone 2')
    expect(await phone.changeLog()).toEqual([])
  })
})

describe('delete wins', () => {
  it('delete on one device, edit on the other, the delete synced first: gone on both', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.remove('list_items', 'li1')
    await phone.update('list_items', 'li1', { text: 'Oat milk' })
    await ipad.sync()
    await phone.sync()
    await ipad.sync()
    for (const d of [ipad, phone]) expect(await d.get('list_items', 'li1')).toBeNull()
    expect(ck.rowNames({ zoneName: 'household', ownerName: 'owner' })).not.toContain('list_items:li1')
    expect(await phone.changeLog()).toEqual([])
  })

  it('the same with the edit synced first: gone on both', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.remove('list_items', 'li1')
    await phone.update('list_items', 'li1', { text: 'Oat milk' })
    await phone.sync()
    await ipad.sync()
    await phone.sync()
    for (const d of [ipad, phone]) expect(await d.get('list_items', 'li1')).toBeNull()
    expect(ck.rowNames({ zoneName: 'household', ownerName: 'owner' })).not.toContain('list_items:li1')
  })

  it('an edit whose save is answered unknownItem (deleted meanwhile) is dropped: gone on both', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.update('list_items', 'li1', { text: 'Oat milk' })
    let done = false
    ck.onBefore(async (call) => {
      if (done || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      done = true
      await ipad.remove('list_items', 'li1')
      await ipad.sync()
    })
    await phone.sync()
    ck.onBefore(null)
    for (const d of [ipad, phone]) expect(await d.get('list_items', 'li1')).toBeNull()
    expect(ck.rowNames({ zoneName: 'household', ownerName: 'owner' })).not.toContain('list_items:li1')
  })

  it('a list deleted with its items while an item is added to it: all gone on both, no foreign key failure, no echo', async () => {
    for (const order of ['phone first', 'ipad first'] as const) {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck)
      await ipad.remove('lists', 'l1')
      await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
      const seq = order === 'phone first' ? [phone, ipad, phone, ipad] : [ipad, phone, ipad, phone]
      for (const d of seq) expect((await d.sync()).kind, `${order}: ${d.name}`).toBe('ok')
      for (const d of [ipad, phone]) {
        expect(await d.all('lists'), order).toEqual([])
        expect(await d.all('list_items'), order).toEqual([])
        expect(await d.quarantine(), order).toEqual([])
        expect(await d.changeLog(), order).toEqual([])
        expect(await d.db.all('PRAGMA foreign_key_check'), order).toEqual([])
      }
      // The added item's record is deleted in the cloud too.
      expect(ck.rowNames({ zoneName: 'household', ownerName: 'owner' }).filter((n) => n.startsWith('list')), order).toEqual([])
    }
  })
})
