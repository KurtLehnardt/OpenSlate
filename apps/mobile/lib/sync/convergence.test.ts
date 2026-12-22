/**
 * The convergence test (docs/specs/household-sync.md 16.3).
 *
 * Three devices (the owner's iPad, a participant's iPhone with another Apple
 * ID, and a second device on the owner's Apple ID) run a few hundred random
 * operations: create, edit and delete across tables, natural-key collisions
 * (the same dinner, the same pantry item, the same member on an event, the same
 * chore done on two devices), member removals and cascades, with random sync
 * interleavings, injected failures (failed batches, rate limits, crashes before
 * the acknowledgement) and one device with a stricter validator that is later
 * updated. When every device then syncs until quiet, the three databases
 * export (exportBackup, device-only kv left out) to the same data, and every
 * quarantine is empty. A fixed set of seeds runs in CI; a failure names its
 * seed.
 */
import { describe, expect, it, vi } from 'vitest'
import { pantryNameKey } from '../pantry-key'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold, syncUntilQuiet, type SimDevice } from './testing/device'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { exportBackup } = await import('../db/backup')

/** mulberry32: a small seeded PRNG. */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  }
}

type Rng = ReturnType<typeof rng>

const DATES = ['2026-12-01', '2026-12-02', '2026-12-03']
const PANTRY = ['Rice', 'rice', 'Milk', 'Eggs', 'eggs ']
const LIST_NAMES = ['Groceries', 'Hardware', 'Party X', 'Camping', 'Gifts X']

/** Run one random local operation on `d`. A local constraint failure (the app would not do it) is skipped. */
async function randomOp(d: SimDevice, r: Rng, n: number): Promise<void> {
  const id = (p: string) => `${p}-${d.name}-${n}`
  const ids = async (table: string, where = '1') =>
    (await d.db.all<{ id: string }>(`SELECT id FROM "${table}" WHERE ${where} ORDER BY id`)).map((x) => x.id)
  const any = async (table: string, where?: string) => {
    const xs = await ids(table, where)
    return xs.length ? r.pick(xs) : null
  }
  const hh = (await d.db.get<{ id: string }>('SELECT id FROM households'))!.id
  try {
    switch (r.int(16)) {
      case 0: {
        const list = await any('lists')
        if (list) await d.insert('list_items', { id: id('li'), list_id: list, text: `item ${n}` })
        break
      }
      case 1: {
        const item = await any('list_items')
        if (item) await d.update('list_items', item, r.chance(0.5) ? { text: `edit ${n}` } : { checked: r.int(2) })
        break
      }
      case 2: {
        const item = await any('list_items')
        if (item) await d.remove('list_items', item)
        break
      }
      case 3: {
        if (r.chance(0.5)) await d.insert('lists', { id: id('l'), household_id: hh, name: r.pick(LIST_NAMES) })
        else {
          const list = await any('lists')
          if (list) await d.remove('lists', list)
        }
        break
      }
      case 4: {
        const list = await any('lists')
        if (list) await d.update('lists', list, { name: r.pick(LIST_NAMES) })
        break
      }
      case 5: {
        const m = await any('members')
        if (m) await d.update('members', m, r.chance(0.3) ? { deleted_at: d.iso() } : { name: `Name ${n}` })
        break
      }
      case 6: {
        // A dinner for a day: the app upserts by (household, date, meal_type).
        const date = r.pick(DATES)
        const existing = await d.db.get<{ id: string }>(`SELECT id FROM meals WHERE date = ? AND meal_type = 'dinner'`, [date])
        if (existing) await d.update('meals', existing.id, { title: `Dinner ${n}` })
        else await d.insert('meals', { id: id('ml'), household_id: hh, date, meal_type: 'dinner', title: `Dinner ${n}` })
        break
      }
      case 7: {
        const meal = await any('meals')
        if (!meal) break
        if (r.chance(0.5)) await d.remove('meals', meal)
        else if (!(await d.db.get('SELECT 1 AS x FROM events WHERE meal_id = ?', [meal]))) {
          await d.insert('events', { id: id('em'), household_id: hh, title: 'Dinner', start_time: '2026-12-01T18:00:00', meal_id: meal })
        }
        break
      }
      case 8: {
        const ev = await any('events', 'recurrence_parent_id IS NULL')
        const m = await any('members')
        if (!ev || !m) break
        const has = await d.db.get<{ id: string }>('SELECT id FROM event_members WHERE event_id = ? AND member_id = ?', [ev, m])
        if (has) await d.remove('event_members', has.id)
        else await d.insert('event_members', { id: id('em'), event_id: ev, member_id: m })
        break
      }
      case 9: {
        const name = r.pick(PANTRY)
        const key = pantryNameKey(name)
        const has = await d.db.get<{ id: string }>('SELECT id FROM pantry_items WHERE name_key = ?', [key])
        if (has) {
          if (r.chance(0.4)) await d.remove('pantry_items', has.id)
          else await d.update('pantry_items', has.id, { quantity: String(r.int(5) + 1) })
        } else await d.insert('pantry_items', { id: id('p'), household_id: hh, name, name_key: key, quantity: String(r.int(3) + 1) })
        break
      }
      case 10: {
        // The same chore done for the same member on the same household day, on two devices.
        const m = await any('members', 'deleted_at IS NULL')
        const t = await any('tasks')
        if (!m || !t) break
        const done = await d.db.get('SELECT 1 AS x FROM task_completions WHERE task_id = ? AND member_id = ? AND status = ?', [t, m, 'done'])
        if (!done) {
          await d.insert('task_completions', { id: id('c'), task_id: t, member_id: m, completed_at: '2026-12-01T15:00:00.000Z', stars_earned: 2 })
        }
        break
      }
      case 11: {
        if (r.chance(0.6)) await d.insert('events', { id: id('e'), household_id: hh, title: `Event ${n}`, start_time: '2026-12-02T09:00:00' })
        else {
          const ev = await any('events')
          if (ev) await d.remove('events', ev)
        }
        break
      }
      case 12: {
        const ev = await any('events')
        if (ev) await d.update('events', ev, { title: `Renamed ${n}` })
        break
      }
      case 13: {
        if (r.chance(0.5)) await d.insert('tasks', { id: id('t'), household_id: hh, title: `Chore ${n}` })
        else {
          const t = await any('tasks')
          if (t) await d.remove('tasks', t)
        }
        break
      }
      case 14: {
        const t = await any('tasks')
        const m = await any('members')
        if (!t || !m) break
        const has = await d.db.get<{ id: string }>('SELECT id FROM task_members WHERE task_id = ? AND member_id = ?', [t, m])
        if (has) await d.remove('task_members', has.id)
        else await d.insert('task_members', { id: id('tm'), task_id: t, member_id: m })
        break
      }
      default: {
        const m = await any('members')
        if (m && r.chance(0.3)) await d.update('members', m, { deleted_at: null })
        else await d.insert('rewards', { id: id('rw'), household_id: hh, title: `Reward ${n}`, star_cost: r.int(9) + 1 })
      }
    }
  } catch (err) {
    if (!(err instanceof Error) || !/constraint/i.test(err.message)) throw err
  }
}

/** The household as exportBackup sees it, rows sorted by id, without kv (device state). */
async function exported(d: SimDevice) {
  const { backup } = await exportBackup(d.db)
  const tables: Record<string, unknown[]> = {}
  for (const [t, rows] of Object.entries(backup.tables)) {
    if (t === 'kv') continue
    tables[t] = [...(rows ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  }
  return tables
}

async function runSeed(seed: number, ops: number): Promise<void> {
  const r = rng(seed)
  const ck = new FakeCloudKit()
  ck.itemLimit = 7 // small enough that pushes get halved
  const a = await makeDevice(ck, { name: 'a', user: 'owner', scope: 'private', engine: { batchSize: 12, pageSize: 9 } })
  const b = await makeDevice(ck, {
    name: 'b',
    user: 'p2',
    scope: 'shared',
    // An older, stricter build: refuses list names with an X until it is updated.
    engine: { batchSize: 12, pageSize: 9, extraValidate: (table, row) => (table === 'lists' && String(row.name).includes('X') ? 'stricter' : null) },
  })
  const c = await makeDevice(ck, { name: 'c', user: 'owner', scope: 'private', engine: { batchSize: 12, pageSize: 9 } })
  // Clocks that disagree: b is ten minutes behind.
  b.clock -= 10 * 60_000
  await seedHousehold(a)
  await a.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00' })
  await a.insert('pantry_items', { id: 'p0', household_id: 'h1', name: 'Flour', name_key: 'flour' })
  const devices = [a, b, c]
  await setupHousehold(ck, a, [b, c])

  // Interleavings: while a device's request is in flight, another device
  // syncs, or the person edits on the same device (8.1 step 5).
  let current: SimDevice | null = null
  let nested = false
  ck.onBefore(async (call) => {
    if (nested || !current || (call.method !== 'modifyAtomic' && call.method !== 'fetchChanges')) return
    const self = current
    nested = true
    try {
      if (r.chance(0.25)) {
        const other = r.pick(devices.filter((x) => x !== self))
        current = other
        await other.sync()
      } else if (r.chance(0.15)) await randomOp(self, r, 10_000 + r.int(1_000_000))
    } finally {
      current = self
      nested = false
    }
  })

  let crashArmed: string | null = null
  ck.onAfter((call) => {
    if (crashArmed && call.method === 'modifyAtomic' && call.user === crashArmed) {
      crashArmed = null
      throw new Error('simulated crash before the acknowledgement')
    }
  })

  for (let n = 0; n < ops; n++) {
    const d = r.pick(devices)
    const roll = r.next()
    if (roll < 0.62) await randomOp(d, r, n)
    else {
      if (r.chance(0.08)) ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', user: d.user, retryAfterSeconds: 3 })
      else if (r.chance(0.06)) ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', record: /^list_items:/, user: d.user })
      else if (r.chance(0.05)) crashArmed = d.user
      try {
        current = d
        await d.sync()
      } catch (err) {
        if (!(err instanceof Error) || !err.message.startsWith('simulated crash')) throw err
      }
      crashArmed = null
      current = null
    }
    d.tick(r.int(4000))
  }

  ck.clearInjections()
  ck.onAfter(null)
  ck.onBefore(null)
  // b is updated: a new build without the stricter rule checks its quarantine again.
  b.remake({ build: '2', extraValidate: undefined })
  await syncUntilQuiet(devices, 30)

  const ea = await exported(a)
  expect(await exported(b), `seed ${seed}: b differs from a`).toEqual(ea)
  expect(await exported(c), `seed ${seed}: c differs from a`).toEqual(ea)
  for (const d of devices) {
    expect(await d.quarantine(), `seed ${seed}: ${d.name} quarantine`).toEqual([])
    expect(await d.db.all('PRAGMA foreign_key_check'), `seed ${seed}: ${d.name} references`).toEqual([])
  }
  // The cloud holds exactly the household too.
  const cloud = ck.rows({ zoneName: 'household', ownerName: 'owner' })
  const local: Record<string, unknown> = {}
  for (const [t, rows] of Object.entries(ea)) {
    if (t === 'albums' || t === 'media') continue
    for (const row of rows as { id: string }[]) local[`${t}:${row.id}`] = row
  }
  expect(Object.keys(cloud).sort(), `seed ${seed}: cloud record names`).toEqual(Object.keys(local).sort())
  for (const d of devices) d.db.close()
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8]

describe('three devices converge after random operations, failures and interleavings', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, async () => {
      await runSeed(seed, 300)
    }, 60_000)
  }
})
