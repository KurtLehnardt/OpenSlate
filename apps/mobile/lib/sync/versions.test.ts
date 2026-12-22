/**
 * Different app versions on different devices (docs/specs/household-sync.md
 * 8.7) and the household gate (8.2 step 2): a newer sync shape pauses an
 * older device, before a pull and inside a push conflict; a device-only
 * migration changes nothing for the others; an older shape is upgraded row by
 * row; a record of another household, or a deletion of this device's
 * households row, pauses with nothing applied.
 */
import { describe, expect, it } from 'vitest'
import { installSyncTriggers, MIGRATIONS, type Migration } from '../db/migrations'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, savedNames, sentNames, type SimDevice } from './testing/device'
import type { SyncCodec } from './codec'

const SHAPE_2: SyncCodec = { shape: 2, upgrades: { 2: (_t, row) => row } }

const snapshot = async (d: SimDevice) => ({
  lists: await d.all('lists'),
  items: await d.all('list_items'),
  households: await d.all('households'),
  log: await d.changeLog(),
})

describe('a newer sync shape', () => {
  it('the older device applies nothing, pushes nothing and reports newer_shape; local data unchanged; an update resumes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    ipad.remake({ codec: SHAPE_2 })
    await ipad.update('lists', 'l1', { name: 'From a newer build' })
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.sync()
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    const before = await snapshot(phone)
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await snapshot(phone)).toEqual(before)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'newer_shape' })
    // Still paused on the next cycle (the token did not move).
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    phone.remake({ build: '2', codec: SHAPE_2 })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.get('lists', 'l1'))?.name).toBe('From a newer build')
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: null })
  })

  it('a newer-shape record lands between the pull and the push on a row this device edited: the device pauses and resends nothing', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    ipad.remake({ codec: SHAPE_2 })
    await phone.update('lists', 'l1', { name: 'Phone' })
    let done = false
    ck.onBefore(async (c) => {
      if (done || c.user !== 'parent2' || c.method !== 'modifyAtomic') return
      done = true
      await ipad.update('lists', 'l1', { name: 'Newer build' })
      await ipad.sync()
    })
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    ck.onBefore(null)
    expect(savedNames(ck, 'parent2', from)).toEqual(['lists:l1']) // sent once, never resent
    // The cloud keeps the newer record; the local edit stays pending until the app is updated.
    expect(ck.record(zone, 'lists:l1')?.fields.shape).toBe(2)
    expect(ck.rows(zone)['lists:l1']).toMatchObject({ name: 'Newer build' })
    expect((await phone.get('lists', 'l1'))?.name).toBe('Phone')
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['l1'])
  })

  it('Meta.proto newer than this build pauses the same way', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    const meta = ck.meta(zone)!
    ck.put(zone, 'meta', 'Meta', { ...meta, proto: 2 } as unknown as Record<string, string | number | null>)
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
  })
})

describe('schema versions and row upgrades', () => {
  it('a device-only migration on one device (SCHEMA_VERSION up, shape unchanged): the others keep syncing', async () => {
    const deviceOnly: Migration = { v: MIGRATIONS.length + 1, name: 'device_scratch', sql: 'CREATE TABLE device_scratch (k TEXT PRIMARY KEY)' }
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { migrations: [...MIGRATIONS, deviceOnly] } })
    expect((await phone.db.get<{ user_version: number }>('PRAGMA user_version'))!.user_version).toBe(deviceOnly.v)
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.update('lists', 'l1', { name: 'Food' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await ipad.get('list_items', 'li3')).not.toBeNull()
    expect((await phone.get('lists', 'l1'))?.name).toBe('Food')
  })

  it('a record from an older shape is upgraded with SYNC_ROW_UPGRADES and applied, and not pushed back', async () => {
    // A later build adds a synced column (lists.icon): shape 2, with its row upgrade.
    const addIcon: Migration = {
      v: MIGRATIONS.length + 1,
      name: 'list_icon',
      sql: 'ALTER TABLE lists ADD COLUMN icon TEXT',
      run: (t) => installSyncTriggers(t, 'lists'),
    }
    const codec: SyncCodec = { shape: 2, upgrades: { 2: (t, row) => (t === 'lists' && !('icon' in row) ? { ...row, icon: null } : row) } }
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { migrations: [...MIGRATIONS, addIcon], engine: { codec } } })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await ipad.sync()
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('lists', 'l2')).toMatchObject({ name: 'Hardware', icon: null })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(ck.record(zone, 'lists:l2')?.fields.shape).toBe(1)
  })
})

describe('another household', () => {
  async function gated(change: (ck: FakeCloudKit, zone: { zoneName: string; ownerName: string }, ipad: SimDevice) => Promise<void>) {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    // Something the gated batch also carries: it must not be applied either.
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.sync()
    await change(ck, zone, ipad)
    const before = await snapshot(phone)
    const from = ck.calls.length
    const result = await phone.sync()
    expect(result).toEqual({ kind: 'paused', reason: 'household_mismatch' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await snapshot(phone)).toEqual(before)
    expect(await phone.get('list_items', 'li3')).toBeNull()
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'household_mismatch' })
  }

  it('a pulled batch that deletes this device\'s households row', () =>
    gated(async (ck, zone) => {
      ck.remove(zone, 'households:h1')
    }))

  it('a households record with another id', () =>
    gated(async (ck, zone, ipad) => {
      putRow(ck, zone, 'households', { ...(await ipad.get('households', 'h1')), id: 'h2', name: 'Other' }, '2026-12-02T00:00:00.000Z|x')
    }))

  it('a Meta naming another household (a Replace with another household\'s data)', () =>
    gated(async (ck, zone) => {
      ck.put(zone, 'meta', 'Meta', { ...(ck.meta(zone) as unknown as Record<string, string | number | null>), householdId: 'h9' })
    }))

  it('an expired token whose zone has no record for this device\'s households row', () =>
    gated(async (ck, zone) => {
      ck.remove(zone, 'households:h1')
      ck.expireTokens(zone)
    }))
})
