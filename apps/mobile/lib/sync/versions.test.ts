/**
 * Different app versions on different devices (docs/specs/household-sync.md
 * 8.7) and the household gate (8.2 step 2): a newer sync shape pauses an
 * older device, before a pull and inside a push conflict; a device-only
 * migration changes nothing for the others; an older shape is upgraded row by
 * row; a record of another household, or a deletion of this device's
 * households row, pauses with nothing applied.
 */
import { describe, expect, it } from 'vitest'
import { installSyncTriggers, MIGRATIONS, v11MealRow, type Migration } from '../db/migrations'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, savedNames, sentNames, type SimDevice } from './testing/device'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, type SyncCodec } from './codec'
import { localStamp } from './merge'

/** A build one sync shape newer than this one. */
const NEWER_SHAPE = SYNC_SHAPE_VERSION + 1
const NEWER: SyncCodec = { shape: NEWER_SHAPE, upgrades: { ...SYNC_ROW_UPGRADES, [NEWER_SHAPE]: (_t, row) => row } }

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
    ipad.remake({ codec: NEWER })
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
    phone.remake({ build: '2', codec: NEWER })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.get('lists', 'l1'))?.name).toBe('From a newer build')
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: null })
  })

  it('a newer-shape record lands between the pull and the push on a row this device edited: the device pauses and resends nothing', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    ipad.remake({ codec: NEWER })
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
    expect(ck.record(zone, 'lists:l1')?.fields.shape).toBe(NEWER_SHAPE)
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
    // A later build adds a synced column (lists.icon): the next shape, with its row upgrade.
    const addIcon: Migration = {
      v: MIGRATIONS.length + 1,
      name: 'list_icon',
      sql: 'ALTER TABLE lists ADD COLUMN icon TEXT',
      run: (t) => installSyncTriggers(t, 'lists'),
    }
    const codec: SyncCodec = {
      shape: NEWER_SHAPE,
      upgrades: { ...SYNC_ROW_UPGRADES, [NEWER_SHAPE]: (t, row) => (t === 'lists' && !('icon' in row) ? { ...row, icon: null } : row) },
    }
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { migrations: [...MIGRATIONS, addIcon], engine: { codec } } })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Hardware' })
    await ipad.sync()
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('lists', 'l2')).toMatchObject({ name: 'Hardware', icon: null })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(ck.record(zone, 'lists:l2')?.fields.shape).toBe(SYNC_SHAPE_VERSION)
  })
})

describe('sync shape 2 (schema v11: dishes, members and repeating meals)', () => {
  const SHAPE_1: SyncCodec = { shape: 1, upgrades: {} }
  const DISHES = JSON.stringify([
    { id: 'd2', title: 'Rice', recipe_id: null },
    { id: 'd3', title: 'Beans é', recipe_id: null },
  ])

  /** The pair with a recipe both devices have, so a meal can link one. */
  const pairWithRecipe = (ck: FakeCloudKit, seed?: (d: SimDevice) => Promise<void>) =>
    makePair(ck, {
      seed: async (d) => {
        await d.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Tacos al pastor' })
        await seed?.(d)
      },
    })

  it('a shape 1 meals record from an older device is upgraded with SYNC_ROW_UPGRADES[2] and applied, and not pushed back', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await pairWithRecipe(ck)
    // What a build of shape 1 (schema v10) writes: a meals row without the v11 columns.
    const v10Meal = {
      id: 'ml1',
      household_id: 'h1',
      date: '2026-12-08',
      meal_type: 'dinner',
      title: 'Tacos "al pastor" 🌮',
      recipe_id: 'r1',
      created_at: '2026-12-01T11:00:00.000Z',
      updated_at: '2026-12-01T11:00:00.000Z',
    }
    putRow(ck, zone, 'meals', v10Meal, '2026-12-01T11:00:00.000Z|dev-old', 1)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    // Exactly the row the v11 migration gives a v10 meal: one dish, for the whole family.
    expect(await phone.get('meals', 'ml1')).toEqual(v11MealRow(v10Meal))
    expect(await phone.get('meals', 'ml1')).toMatchObject({ extra_dishes: '[]', first_dish_id: null, member_ids: '[]' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.changeLog()).toEqual([])
    expect(ck.record(zone, 'meals:ml1')?.fields.shape).toBe(1)
    // Edited here, it goes back at this build's shape with the new columns, and the other device of that shape applies it.
    await phone.update('meals', 'ml1', { extra_dishes: DISHES, member_ids: '["m2"]' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.record(zone, 'meals:ml1')?.fields.shape).toBe(SYNC_SHAPE_VERSION)
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('meals', 'ml1')).toMatchObject({ title: v10Meal.title, recipe_id: 'r1', extra_dishes: DISHES, first_dish_id: null, member_ids: '["m2"]' })
  })

  it("this device's own unacknowledged shape 1 save, seen after the update to shape 2, is recognised as saved (upgraded before comparing), not pushed again", async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await pairWithRecipe(ck, async (d) => {
      await d.insert('meals', { id: 'ml1', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Tacos', recipe_id: 'r1' })
    })
    // The phone, still a shape 1 build, edits the meal and saves it; the acknowledgement is lost, and the app is
    // updated to shape 2 (the v11 columns at their defaults, the edit still pending).
    await phone.update('meals', 'ml1', { title: 'Tacos and rice' })
    const local = (await phone.get('meals', 'ml1'))!
    const known = await phone.db.get<{ stamp: string }>(`SELECT stamp FROM sync_records WHERE table_name = 'meals' AND row_id = 'ml1'`)
    const stamp = localStamp(local.updated_at, known?.stamp, phone.deviceId)
    const { extra_dishes: _d, first_dish_id: _f, member_ids: _m, ...shape1Row } = local
    putRow(ck, zone, 'meals', shape1Row, stamp, 1)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(savedNames(ck, 'parent2', from)).not.toContain('meals:ml1')
    expect(await phone.changeLog()).toEqual([])
    expect(await phone.get('meals', 'ml1')).toEqual(local)
  })

  it('a device still on shape 1 pauses on a shape 2 record: it applies and pushes nothing until it is updated', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('meals', { id: 'ml1', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    phone.remake({ codec: SHAPE_1 })
    await ipad.update('meals', 'ml1', { extra_dishes: DISHES, member_ids: '["m2"]' })
    expect((await ipad.sync()).kind).toBe('ok')
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    const before = await snapshot(phone)
    const meals = await phone.all('meals')
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await snapshot(phone)).toEqual(before)
    expect(await phone.all('meals')).toEqual(meals)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'newer_shape' })
    // Updated to a build of shape 2, it resumes and gets the dishes and members.
    phone.remake({ build: '2', codec: DEFAULT_CODEC })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('meals', 'ml1')).toMatchObject({ title: 'Tacos', extra_dishes: DISHES, member_ids: '["m2"]' })
  })

  it('meal_series rows sync like any row (insert, edit, skip, delete), and a lineage member whose root is gone still applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const series = {
      household_id: 'h1',
      meal_type: 'dinner',
      title: 'Taco night',
      recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR;WKST=SU',
      start_date: '2026-12-01',
      extra_dishes: DISHES,
      member_ids: '["m1","m2"]',
    }
    await ipad.insert('meal_series', { id: 'root', ...series })
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('meal_series', 'root')).toEqual(await ipad.get('meal_series', 'root'))
    // Skip a day on the phone; split from a later day on the iPad (a member naming the root).
    await phone.update('meal_series', 'root', { skip_dates: '["2026-12-04"]' })
    await ipad.insert('meal_series', { id: 'member', ...series, start_date: '2026-12-15', split_from: 'root', title: 'Taco night (new)' })
    // The root is deleted on the iPad: split_from is a soft reference, so the member is neither held back nor an orphan.
    await ipad.remove('meal_series', 'root')
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    for (const d of [ipad, phone]) {
      expect(await d.get('meal_series', 'root'), d.name).toBeNull()
      expect(await d.get('meal_series', 'member'), d.name).toMatchObject({ split_from: 'root', start_date: '2026-12-15', title: 'Taco night (new)' })
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(await phone.all('meal_series')).toEqual(await ipad.all('meal_series'))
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
