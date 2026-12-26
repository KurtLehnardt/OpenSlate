/**
 * Sync shape 4 (schema v13, #247): the picture of a task, and the two columns
 * that travel with it (events.countdown, lists.color), between devices of the
 * same and of different builds (docs/specs/household-sync.md 8.7).
 */
import { describe, expect, it } from 'vitest'
import { v13Row } from '../db/migrations'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, type SyncCodec } from './codec'
import { localStamp } from './merge'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, savedNames, sentNames } from './testing/device'

/** A build of before v13. Its database here has the new columns, but it upgrades and writes nothing above shape 3. */
const SHAPE_3: SyncCodec = { shape: 3, upgrades: { 2: SYNC_ROW_UPGRADES[2], 3: SYNC_ROW_UPGRADES[3] } }

const EVENT = { id: 'e1', household_id: 'h1', title: 'Trip', start_time: '2027-07-01T00:00:00' }

describe('sync shape 4 (task pictures)', () => {
  it('a picture, a countdown and a list colour reach the other device, and so does taking the picture away', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.update('tasks', 't1', { icon: '👨🏽‍👩🏽‍👧🏽‍👦🏽' })
    await ipad.insert('events', { ...EVENT, countdown: 1 })
    await ipad.update('lists', 'l1', { color: '#336699' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('tasks', 't1')).toMatchObject({ icon: '👨🏽‍👩🏽‍👧🏽‍👦🏽' })
    expect(await phone.get('events', 'e1')).toMatchObject({ countdown: 1 })
    expect(await phone.get('lists', 'l1')).toMatchObject({ color: '#336699' })
    expect(ck.record(zone, 'tasks:t1')?.fields.shape).toBe(SYNC_SHAPE_VERSION)

    await phone.update('tasks', 't1', { icon: null })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('tasks', 't1')).toEqual(await phone.get('tasks', 't1'))
    expect((await ipad.get('tasks', 't1'))?.icon).toBeNull()
  })

  it('records of shape 3 are applied as the migration would have left them, and not pushed back', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    const at = '2026-12-01T11:00:00.000Z'
    const strip = (row: Record<string, unknown>, column: string) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== column))
    await phone.insert('events', EVENT)
    expect((await phone.sync()).kind).toBe('ok')
    const old = {
      tasks: { ...strip((await phone.get('tasks', 't1'))!, 'icon'), id: 't9', title: 'Old build', updated_at: at },
      events: { ...strip((await phone.get('events', 'e1'))!, 'countdown'), id: 'e9', updated_at: at },
      lists: { ...strip((await phone.get('lists', 'l1'))!, 'color'), id: 'l9', is_default: 0, updated_at: at },
    }
    for (const [table, row] of Object.entries(old)) putRow(ck, zone, table, row, `${at}|dev-old`, 3)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    for (const [table, row] of Object.entries(old)) expect(await phone.get(table, row.id), table).toEqual(v13Row(table, row))
    expect(await phone.get('tasks', 't9')).toMatchObject({ title: 'Old build', icon: null })
    expect(await phone.quarantine()).toEqual([])
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.changeLog()).toEqual([])
  })

  it("this device's own unacknowledged shape 3 save, seen after the update, is recognised as saved and not pushed again", async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    await phone.update('tasks', 't1', { title: 'Dishes and pans' })
    const local = (await phone.get('tasks', 't1'))!
    const known = await phone.db.get<{ stamp: string }>(`SELECT stamp FROM sync_records WHERE table_name = 'tasks' AND row_id = 't1'`)
    const { icon: _icon, ...shape3Row } = local
    putRow(ck, zone, 'tasks', shape3Row, localStamp(local.updated_at, known?.stamp, phone.deviceId), 3)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(savedNames(ck, 'parent2', from)).not.toContain('tasks:t1')
    expect(await phone.changeLog()).toEqual([])
    expect(await phone.get('tasks', 't1')).toEqual(local)
  })

  it('a device not updated yet pauses: it applies and pushes nothing, so it cannot drop the picture; updated, it gets it and sends its own edit', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    phone.remake({ codec: SHAPE_3 })
    await ipad.update('tasks', 't1', { icon: '🍽️' })
    expect((await ipad.sync()).kind).toBe('ok')
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    const before = await phone.all('tasks')
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.all('tasks')).toEqual(before)
    expect(ck.rows(zone)['tasks:t1']).toMatchObject({ icon: '🍽️' })

    phone.remake({ build: '2', codec: DEFAULT_CODEC })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.get('tasks', 't1'))?.icon).toBe('🍽️')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('list_items', 'li4')).toMatchObject({ text: 'Ham' })
  })

  it('a record with a damaged picture is held back and the rest of the batch applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    putRow(ck, zone, 'tasks', { ...(await phone.get('tasks', 't1'))!, icon: '' }, '2026-12-01T11:00:00.000Z|dev-x')
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.get('tasks', 't1'))?.icon).toBeNull()
    expect(await phone.get('list_items', 'li3')).not.toBeNull()
    expect(await phone.quarantine()).toHaveLength(1)
  })
})
