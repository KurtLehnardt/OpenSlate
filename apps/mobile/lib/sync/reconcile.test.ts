/**
 * An expired change token (docs/specs/household-sync.md 8.4): the engine
 * fetches the whole zone and reconciles. Missing is not deleted, except for a
 * row that was in the cloud (a live sync_records entry).
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, savedNames, syncUntilQuiet } from './testing/device'

describe('change token expired', () => {
  it('a full reconcile: remote changes and deletions are applied', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.remove('list_items', 'li1')
    await ipad.update('lists', 'l1', { name: 'Food' })
    await ipad.sync()
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('list_items', 'li1')).toBeNull()
    expect((await phone.get('lists', 'l1'))?.name).toBe('Food')
    expect(await phone.changeLog()).toEqual([])
    // The new token works for the next pull.
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.sync()
    await phone.sync()
    expect(await phone.get('list_items', 'li3')).not.toBeNull()
  })

  it('a pending local edit on a row deleted elsewhere: deleted locally, the edit dropped, nothing pushed back', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.update('list_items', 'li1', { text: 'Oat milk' })
    await ipad.remove('list_items', 'li1')
    await ipad.sync()
    ck.expireTokens(zone)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('list_items', 'li1')).toBeNull()
    expect(savedNames(ck, 'parent2', from)).toEqual([])
    expect(ck.rowNames(zone)).not.toContain('list_items:li1')
    expect(await phone.changeLog()).toEqual([])
  })

  it('a local row that never reached the cloud is kept and pushed', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('list_items', { id: 'li5', list_id: 'l1', text: 'Bread' })
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('list_items', 'li5')).not.toBeNull()
    expect(ck.rowNames(zone)).toContain('list_items:li5')
    await ipad.sync()
    expect(await ipad.get('list_items', 'li5')).not.toBeNull()
  })

  it('quarantine entries for records no longer in the zone are dropped', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { extraValidate: (t, row) => (t === 'lists' && row.name === 'Party' ? 'refused' : null) } },
    })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party' })
    await ipad.sync()
    await phone.sync()
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['lists:l2'])
    await ipad.remove('lists', 'l2')
    await ipad.sync()
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.quarantine()).toEqual([])
  })

  it('a record re-created after this device deleted it (a tombstone, no pending delete) is applied', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.remove('list_items', 'li1')
    await phone.sync()
    await ipad.sync()
    expect(await phone.db.get(`SELECT deleted FROM sync_records WHERE row_id = 'li1'`)).toEqual({ deleted: 1 })
    // Another device saves it again (a restored backup there, say).
    ck.put(zone, 'list_items:li1', 'Row', {
      t: 'list_items',
      rid: 'li1',
      shape: 1,
      stamp: '2026-12-05T00:00:00.000Z|other',
      data: JSON.stringify(await ipad.fullRow('list_items', { id: 'li1', list_id: 'l1', text: 'Milk again' })),
    })
    ck.expireTokens(zone)
    await phone.sync()
    expect((await phone.get('list_items', 'li1'))?.text).toBe('Milk again')
  })

  it('a child in the zone whose parent is not: its parent was deleted (the push never sends a child before its parent), so the orphan rule deletes it and pushes its deletion (#291)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    // Left behind by a device that turned off before pushing the child's deletion.
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l404', text: 'Orphan' }), '2026-12-01T11:00:00.000Z|other')
    putRow(ck, zone, 'lists', await ipad.fullRow('lists', { id: 'l9', household_id: 'h1', name: 'Hardware' }), '2026-12-01T11:00:00.000Z|other')
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.quarantine()).toEqual([])
    expect(await phone.get('list_items', 'li9')).toBeNull()
    expect(await phone.get('lists', 'l9')).not.toBeNull()
    expect(ck.rowNames(zone)).not.toContain('list_items:li9')
  })

  it('a dinner saved without its acknowledgement, deleted elsewhere and its day given to a new dinner, then a full fetch: the new dinner keeps the day', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('meals', { id: 'mX', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Phone' })
    // Saved in the cloud, and the phone stops before it records the acknowledgement.
    ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onAfter(null)
      throw new Error('simulated crash before the acknowledgement')
    })
    await expect(phone.sync()).rejects.toThrow(/simulated crash/)
    expect(ck.rowNames(zone)).toContain('meals:mX')
    // The iPad (its clock behind) deletes that dinner and plans another on its day.
    expect((await ipad.sync()).kind).toBe('ok')
    ipad.clock -= 30 * 60_000
    await ipad.remove('meals', 'mX')
    await ipad.insert('meals', { id: 'mY', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'iPad' })
    expect((await ipad.sync()).kind).toBe('ok')
    // The phone's token has expired: the whole zone, without the deletion.
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['mY'])
    expect(ck.rowNames(zone).filter((n) => n.startsWith('meals:'))).toEqual(['meals:mY'])
  })

  it('a save that never left the device (no network) and a full fetch: the row is not taken for one deleted elsewhere; a dinner created later keeps its day, a pantry item still folds with its fields (F4)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    phone.tick(60_000)
    await phone.insert('meals', { id: 'mP', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Phone dinner' })
    await phone.insert('pantry_items', { id: 'pP', household_id: 'h1', name: 'Milk', quantity: '2', unit: 'gal', expires_on: '2026-12-20', name_key: 'milk' })
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'networkUnavailable' })
    expect(await phone.kv('sync.inflight')).toBeNull()
    // Meanwhile the iPad plans a dinner on that day (its clock behind: created before the phone's) and adds milk.
    ipad.clock -= 60 * 60_000
    await ipad.insert('meals', { id: 'mJ', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'iPad dinner' })
    await ipad.insert('pantry_items', { id: 'pI', household_id: 'h1', name: 'Milk', quantity: '1', name_key: 'milk' })
    expect((await ipad.sync()).kind).toBe('ok')
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      // The dinner created last wins the day (8.5), as it would without the full fetch.
      expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['mP'])
      // One milk, folded with what the phone's held (its expiry), not dropped.
      const milk = await d.all('pantry_items')
      expect(milk.length, d.name).toBe(1)
      expect(milk[0].expires_on, d.name).toBe('2026-12-20')
    }
  })
})
