/**
 * An expired change token (docs/specs/household-sync.md 8.4): the engine
 * fetches the whole zone and reconciles. Missing is not deleted, except for a
 * row that was in the cloud (a live sync_records entry).
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, savedNames } from './testing/device'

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
})
