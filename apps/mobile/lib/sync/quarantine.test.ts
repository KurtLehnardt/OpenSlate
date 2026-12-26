/**
 * Remote data is validated like a backup, one row at a time, and what cannot
 * be applied yet waits in the quarantine (docs/specs/household-sync.md 8.2,
 * 8.6, and the push-conflict path of 8.3), with two simulated devices.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import type { BackupRow } from '../db/row-validator'
import { turnOffSync } from './state'

const refuses =
  (name: string) =>
  (table: string, row: Readonly<BackupRow>): string | null =>
    table === 'lists' && row.name === name ? 'refused by this build' : null

const status = async (d: SimDevice) => JSON.parse((await d.kv('sync.status')) ?? '{}')

describe('a parent the receiver rejects', () => {
  it('parent and children are quarantined on the receiver, not deleted, nothing is pushed; after an update all apply', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { engine: { extraValidate: refuses('Party') } } })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party' })
    await ipad.insert('list_items', { id: 'li3', list_id: 'l2', text: 'Cake' })
    await ipad.insert('list_items', { id: 'li4', list_id: 'l2', text: 'Candles' })
    await ipad.sync()
    const from = ck.calls.length
    expect(await phone.sync()).toMatchObject({ kind: 'ok', pushed: 0 })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.quarantine()).toEqual([
      { record_name: 'list_items:li3', reason: 'parent_unknown', detail: 'waiting for its lists row' },
      { record_name: 'list_items:li4', reason: 'parent_unknown', detail: 'waiting for its lists row' },
      { record_name: 'lists:l2', reason: 'invalid', detail: 'refused by this build' },
    ])
    expect(await status(phone)).toMatchObject({ quarantined: 3 })
    expect(await phone.get('lists', 'l2')).toBeNull()
    expect(await phone.changeLog()).toEqual([])
    // The sender keeps them.
    await ipad.sync()
    expect(await ipad.get('lists', 'l2')).not.toBeNull()
    expect((await ipad.all('list_items')).map((r) => r.id)).toEqual(['li1', 'li3', 'li4'])

    // An app update that accepts the list: the quarantine is checked again.
    phone.remake({ build: '2', extraValidate: undefined })
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect((await phone.all('list_items')).map((r) => r.id)).toEqual(['li1', 'li3', 'li4'])
    expect(await phone.changeLog()).toEqual([])
    expect(await status(phone)).toMatchObject({ quarantined: 0 })
  })
})

describe('children and parents arriving apart', () => {
  it('a child without its parent waits in quarantine, is applied when the parent arrives, and is removed only by the parent deletion', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const stamp = '2026-12-01T11:00:00.000Z|dev-other'
    // Another device's batch that failed half way: the children reached the cloud first.
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l9', text: 'Nails' }), stamp)
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li8', list_id: 'l8', text: 'Glue' }), stamp)
    await phone.sync()
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['list_items:li8', 'parent_unknown'],
      ['list_items:li9', 'parent_unknown'],
    ])
    expect(await phone.get('list_items', 'li9')).toBeNull()

    // l9 arrives: li9 applies. l8 is created and deleted before the phone fetches again: its deletion is in the feed.
    putRow(ck, zone, 'lists', await ipad.fullRow('lists', { id: 'l9', household_id: 'h1', name: 'Hardware' }), stamp)
    putRow(ck, zone, 'lists', await ipad.fullRow('lists', { id: 'l8', household_id: 'h1', name: 'Crafts' }), stamp)
    ck.remove(zone, 'lists:l8')
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect((await phone.get('list_items', 'li9'))?.list_id).toBe('l9')
    // The orphan's delete wins: li8 is not written, and its record is deleted in the cloud.
    expect(await phone.get('list_items', 'li8')).toBeNull()
    expect(ck.rowNames(zone)).not.toContain('list_items:li8')
    expect(await phone.changeLog()).toEqual([])
    await ipad.sync()
    expect(await ipad.get('list_items', 'li9')).not.toBeNull()
  })

  it('a child in page 1 and its parent in page 2 are applied in one transaction', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { pageSize: 1 } } })
    const stamp = '2026-12-01T11:00:00.000Z|dev-other'
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l9', text: 'Nails' }), stamp)
    putRow(ck, zone, 'lists', await ipad.fullRow('lists', { id: 'l9', household_id: 'h1', name: 'Hardware' }), stamp)
    const fetches = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.calls.slice(fetches).filter((c) => c.method === 'fetchChanges').length).toBe(2)
    expect(await phone.quarantine()).toEqual([])
    expect(await phone.get('list_items', 'li9')).not.toBeNull()
    expect(await phone.get('lists', 'l9')).not.toBeNull()
  })
})

describe('a push conflict with a record this device rejects', () => {
  async function conflictWith(newerLocal: boolean) {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: refuses('Party'), batchSize: 1 } } })
    await phone.update('lists', 'l1', { name: 'Phone' })
    // A later batch (batch size 1): it must still go out in the same cycle.
    await phone.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Ice cream', star_cost: 5 })
    let done = false
    ck.onBefore(async (call) => {
      if (done || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      done = true
      ipad.clock = newerLocal ? phone.clock - 60_000 : phone.clock + 60_000
      await ipad.update('lists', 'l1', { name: 'Party' })
      await ipad.sync()
      if (newerLocal) phone.clock = ipad.clock + 120_000
    })
    const result = await phone.sync()
    ck.onBefore(null)
    return { ck, ipad, phone, zone, result }
  }

  it('the record is newer: quarantined, the local edit dropped, nothing written, later batches push, no retry loop; after an update it applies', async () => {
    const { ck, ipad, phone, zone, result } = await conflictWith(false)
    expect(result.kind).toBe('ok')
    expect(await phone.quarantine()).toEqual([{ record_name: 'lists:l1', reason: 'invalid', detail: 'refused by this build' }])
    expect((await phone.get('lists', 'l1'))?.name).toBe('Phone') // nothing written
    expect(await phone.changeLog()).toEqual([]) // the local edit's entries are dropped
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Party' })
    expect(ck.rowNames(zone)).toContain('rewards:rw1')
    const saves = sentNames(ck, 'parent2').flat()
    expect(saves.filter((n) => n === 'lists:l1').length).toBe(1) // sent once, never again
    // The next cycle neither loops nor changes anything.
    await phone.sync()
    expect((await phone.get('lists', 'l1'))?.name).toBe('Phone')
    phone.remake({ build: '2', extraValidate: undefined })
    await phone.sync()
    expect((await phone.get('lists', 'l1'))?.name).toBe('Party')
    expect(await phone.quarantine()).toEqual([])
    await ipad.sync()
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Party')
  })

  it('the local edit is newer: it overwrites the record in the cloud; the entry is dropped when the save is acknowledged', async () => {
    const { ck, ipad, phone, zone, result } = await conflictWith(true)
    expect(result.kind).toBe('ok')
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Phone' })
    expect(await phone.quarantine()).toEqual([])
    expect(await phone.changeLog()).toEqual([])
    await ipad.sync()
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Phone')
  })
})

describe('invalid remote rows', () => {
  it('a bad CHECK value, an unsafe picture file name and a feed address that is not https are quarantined and reported; the rest applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const stamp = '2026-12-01T11:00:00.000Z|dev-other'
    // A role the validator does not check: the CHECK catches it in its savepoint.
    putRow(ck, zone, 'members', { ...(await ipad.fullRow('members', { id: 'm9', household_id: 'h1', name: 'X', color: '#000' })), role: 'boss' }, stamp)
    putRow(ck, zone, 'rewards', await ipad.fullRow('rewards', { id: 'rw9', household_id: 'h1', title: 'T', star_cost: 1, image_url: 'file:../photos/x.jpg' }), stamp)
    putRow(
      ck,
      zone,
      'ics_subscriptions',
      { ...(await ipad.fullRow('ics_subscriptions', { id: 's9', household_id: 'h1', url: 'https://cal.example.com/a.ics', name: 'School', color: '#336699' })), url: 'http://cal.example.com/a.ics' },
      stamp
    )
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l1', text: 'Bread' }), stamp)
    expect((await phone.sync()).kind).toBe('ok')
    const q = await phone.quarantine()
    expect(q.map((x) => [x.record_name, x.reason])).toEqual([
      ['ics_subscriptions:s9', 'invalid'],
      ['members:m9', 'invalid'],
      ['rewards:rw9', 'invalid'],
    ])
    expect(q.find((x) => x.record_name === 'members:m9')?.detail).toMatch(/refused it \(CHECK constraint failed/)
    expect(q.find((x) => x.record_name === 'rewards:rw9')?.detail).toBe('a reward picture has an invalid file name')
    expect(q.find((x) => x.record_name === 'ics_subscriptions:s9')?.detail).toBe('a calendar subscription has an invalid address')
    for (const x of q) expect(x.detail).not.toContain('cal.example.com')
    expect(await phone.get('list_items', 'li9')).not.toBeNull()
    expect(await status(phone)).toMatchObject({ quarantined: 3 })
    expect(await phone.changeLog()).toEqual([])
  })

  it('the share record in the zone change feed is ignored, not reported', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    expect(ck.record(zone, 'cloudkit.zoneshare')?.type).toBe('cloudkit.share')
    ck.share(zone, 'parent2') // touches the share record again
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect(await status(phone)).toMatchObject({ quarantined: 0, lastError: null })
  })
})

describe('the quarantine recheck', () => {
  it('a quarantined record, then a local edit that wins in the cloud, then an app update that would accept it: the row keeps the local edit everywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: refuses('Party') } } })
    await ipad.update('lists', 'l1', { name: 'Party' })
    await ipad.sync()
    await phone.sync()
    expect((await phone.quarantine()).map((x) => x.record_name)).toEqual(['lists:l1'])
    phone.clock = ipad.clock + 60_000
    await phone.update('lists', 'l1', { name: 'Phone' })
    await phone.sync()
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Phone' })
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    expect(await phone.quarantine()).toEqual([])
    for (const d of [ipad, phone]) expect((await d.get('lists', 'l1'))?.name).toBe('Phone')
  })

  it('a stale entry (its change tag is the one in sync_records) is dropped by the recheck, not applied', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: refuses('Party') } } })
    await ipad.update('lists', 'l1', { name: 'Party' })
    await ipad.sync()
    await phone.sync()
    const entry = (await phone.db.get<{ change_tag: string }>(`SELECT change_tag FROM sync_quarantine WHERE record_name = 'lists:l1'`))!
    // The same tag: this device has decided that version already, as after a local edit that won over it (8.3).
    // A live row next to an entry with another tag is not stale, whichever stamp is later: that is the state of #410.
    await phone.db.run(`UPDATE sync_records SET change_tag = ? WHERE table_name = 'lists' AND row_id = 'l1'`, [entry.change_tag])
    phone.remake({ build: '2', extraValidate: undefined })
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect((await phone.get('lists', 'l1'))?.name).toBe('Groceries')
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Party' })
  })

  it('a record quarantined for a timezone this iOS does not know is checked again after an iOS update and applied', async () => {
    const ck = new FakeCloudKit()
    const unknownZone = (table: string, row: Readonly<BackupRow>) =>
      table === 'households' && row.timezone === 'America/Ciudad_Juarez' ? 'the household timezone is not a valid timezone' : null
    const { ipad, phone } = await makePair(ck, { phone: { osVersion: '17.0', engine: { extraValidate: unknownZone } } })
    await ipad.update('households', 'h1', { timezone: 'America/Ciudad_Juarez' })
    await ipad.sync()
    await phone.sync()
    expect(await phone.quarantine()).toEqual([
      { record_name: 'households:h1', reason: 'invalid', detail: 'the household timezone is not a valid timezone' },
    ])
    expect((await phone.get('households', 'h1'))?.timezone).toBe('America/New_York')
    // Same app build, newer iOS: the recheck key includes the iOS version.
    phone.remake({ osVersion: '18.0', extraValidate: undefined })
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect((await phone.get('households', 'h1'))?.timezone).toBe('America/Ciudad_Juarez')
    expect(await phone.kv('sync.quarantineChecked')).toBe('1|18.0')
  })
})

describe('a child this device holds only in quarantine (#291)', () => {
  it('this device deletes its parent: the child goes with it, children first; nothing stays in the zone, and a device joining later quarantines nothing', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && String(row.title).endsWith('!') ? 'stricter' : null)
    const { ipad, phone, zone } = await makePair(ck, {
      ipad: { engine: { extraValidate: strict } },
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      },
    })
    // The phone edits one occurrence under a title the iPad's build refuses, with a member on it.
    await phone.insert('events', { id: 'O', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
    await phone.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['event_members:emO', 'parent_unknown'],
      ['events:O', 'invalid'],
    ])
    // The phone stops syncing before it hears of the deletion; the iPad deletes the series.
    await turnOffSync(phone.db)
    await ipad.remove('events', 'S')
    const from = ck.calls.length
    expect((await ipad.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'owner', from)).toEqual([['event_members:emO', 'events:O', 'events:S']])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual([])
    expect(await ipad.quarantine()).toEqual([])
    expect((await phone.engine.join(zone)).kind).toBe('joined')
    expect(await phone.quarantine()).toEqual([])
    expect(await phone.all('events')).toEqual([])
  })
})

describe('a record created again after this device deleted it, with an older stamp (another device\'s clock is behind)', () => {
  it('held in quarantine next to the tombstone, it is a newer version all the same: its child waits for it, and both apply after the update', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'lists' && String(row.name).includes('X') ? 'stricter' : null)
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: strict } } })
    const l1 = (await ipad.get('lists', 'l1'))!
    const li1 = (await ipad.get('list_items', 'li1'))!
    // The iPad's clock is twenty minutes ahead: its rename carries a late stamp, which the phone's tombstone keeps.
    ipad.tick(20 * 60_000)
    await ipad.update('lists', 'l1', { name: 'Groceries 2' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    await phone.remove('lists', 'l1')
    expect((await phone.sync()).kind).toBe('ok')
    // A Replace on a device whose clock is right brings the list back, under a name the phone refuses.
    const at = '2026-12-01T10:05:00.000Z'
    putRow(ck, zone, 'lists', { ...l1, name: 'Groceries X', updated_at: at }, `${at}|dev-mac`)
    putRow(ck, zone, 'list_items', { ...li1, updated_at: at }, `${at}|dev-mac`)
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['list_items:li1', 'parent_unknown'],
      ['lists:l1', 'invalid'],
    ])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    phone.remake({ build: '2', extraValidate: undefined })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.get('lists', 'l1'))?.name).toBe('Groceries X')
    expect(await phone.get('list_items', 'li1')).not.toBeNull()
    expect(await phone.quarantine()).toEqual([])
  })
})
