/**
 * A version held in quarantine, against a Replace from a device whose clock is wrong (docs/specs/household-sync.md
 * 8.6, #410): whether the held version is newer than the row here is decided by its change tag, never by its stamp,
 * which another device's clock wrote. Every scenario ends with the same content on every device and in iCloud.
 */
import { describe, expect, it, vi } from 'vitest'
import type { BackupRow } from '../db/row-validator'
import { SYNC_TABLES } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, syncUntilQuiet, type SimDevice } from './testing/device'
import { compareStamps } from './stamps'
import { localStamp } from './merge'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const MINUTES = 5 * 60_000
const HOURS = 3 * 3_600_000
const YEAR = 365 * 24 * 3_600_000

/** The iPad's build refuses whatever is named with a '!', until it is updated. */
const refuses = (_t: string, row: Readonly<BackupRow>): string | null => ([row.title, row.name, row.text].some((v) => String(v ?? '').includes('!')) ? 'stricter' : null)

type Household = Awaited<ReturnType<typeof household>>

/**
 * The iPad (whose clock is `ipad` ms off, and whose rows `seed` writes with it), the phone (right) and the tablet
 * (`tablet` ms off), in sync; the iPad on the stricter build.
 */
async function household(off: { ipad: number; tablet: number }, seed: (d: SimDevice) => Promise<void>, tabletBatch?: number) {
  const ck = new FakeCloudKit()
  const { ipad, phone, zone } = await makePair(ck)
  const tablet = await makeDevice(ck, {
    name: 'tablet',
    user: 'owner',
    scope: 'private',
    start: '2026-12-01T10:00:00.700Z',
    engine: tabletBatch ? { batchSize: tabletBatch } : {},
  })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  ipad.clock += off.ipad
  tablet.clock += off.tablet
  await seed(ipad)
  await syncUntilQuiet([ipad, phone, tablet])
  ipad.remake({ extraValidate: refuses })
  return { ck, zone, ipad, phone, tablet }
}

/** The tablet turns sync off with what it has; `meanwhile`; then it replaces iCloud with its data. */
async function replaceFromTablet(h: Household, meanwhile: () => Promise<void>, during: () => Promise<void> = async () => undefined) {
  await turnOffSync(h.tablet.db)
  await meanwhile()
  expect((await h.tablet.engine.replace(h.zone)).kind).toBe('uploading')
  await h.tablet.sync() // the first run of the upload
  await during()
  if (await h.tablet.kv('sync.upload')) expect((await h.tablet.upload()).kind).toBe('uploaded')
}

const update = (h: Household) => h.ipad.remake({ build: '2', extraValidate: undefined })
const all = (h: Household) => [h.ipad, h.phone, h.tablet]

async function rowsOf(d: SimDevice): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const t of SYNC_TABLES) for (const row of await d.all(t)) out[`${t}:${String(row.id)}`] = row
  return out
}

/** Every device shows the same content, which is what iCloud holds; nothing waits and nothing is pushed any more. */
async function expectSame(h: Household, what = '') {
  await syncUntilQuiet(all(h), 20)
  const cloud = h.ck.rows(h.zone)
  for (const d of all(h)) {
    expect(await rowsOf(d), `${what}: ${d.name} differs from iCloud`).toEqual(cloud)
    expect(await d.quarantine(), `${what}: ${d.name} quarantine`).toEqual([])
    expect(await d.changeLog(), `${what}: ${d.name} still pushes`).toEqual([])
  }
}

const OFFSETS = [0, -MINUTES, MINUTES, -HOURS, HOURS, -YEAR, YEAR]
const label = (ms: number) => (ms === 0 ? 'right' : `${Math.abs(ms) / 60_000} min ${ms < 0 ? 'behind' : 'ahead'}`)
const task = (d: SimDevice) => d.insert('tasks', { id: 't9', household_id: 'h1', title: 'old' })

describe('one row held in quarantine, and a Replace', () => {
  type Update = 'before' | 'during' | 'after' | 'never'
  type Edit = 'none' | 'before' | 'after'

  /** The iPad holds the phone's version of a chore; the tablet replaces iCloud with that version. */
  async function run(off: { ipad: number; tablet: number }, deleted: boolean, updated: Update, edit: Edit) {
    const what = `iPad ${label(off.ipad)}, tablet ${label(off.tablet)}, ${deleted ? 'deleted first' : 'not deleted'}, updated ${updated}, own edit ${edit}`
    const h = await household(off, task, 4)
    const { ck, zone, ipad, phone, tablet } = h
    const offline = async () => {
      ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      await ipad.sync()
      ck.clearInjections()
    }
    if (edit === 'before') await ipad.update('tasks', 't9', { title: 'mine' })
    await phone.update('tasks', 't9', { title: 'theirs!' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await tablet.sync()).kind).toBe('ok')
    await offline()
    expect(await ipad.quarantine(), what).toHaveLength(1)
    if (edit === 'after') await ipad.update('tasks', 't9', { title: 'mine' })
    if (updated === 'before') update(h)
    // The stamp an unsent edit would be sent with.
    const known = await ipad.db.get<{ stamp: string }>(`SELECT stamp FROM sync_records WHERE table_name = 'tasks' AND row_id = 't9'`)
    const unsent = (await ipad.changeLog()).length > 0 ? localStamp((await ipad.get('tasks', 't9'))?.updated_at, known?.stamp, ipad.deviceId) : null
    await replaceFromTablet(
      h,
      async () => {
        if (!deleted) return
        await phone.remove('tasks', 't9')
        expect((await phone.sync()).kind).toBe('ok')
      },
      async () => {
        if (updated !== 'during') return
        await offline()
        update(h)
        await offline()
      }
    )
    if (updated === 'after') {
      await offline()
      update(h)
    }
    // An unsent edit against what the Replace saved is an ordinary conflict: the last write wins (8.3).
    const saved = ck.record(zone, 'tasks:t9')!
    const mine = unsent !== null && compareStamps(unsent, String(saved.fields.stamp)) > 0
    if (updated === 'never') {
      await syncUntilQuiet(all(h))
      // Until it is updated, the iPad holds exactly what iCloud has, and pushes nothing over it.
      const held = await ipad.db.get<{ data: string }>(`SELECT data FROM sync_quarantine WHERE record_name = 'tasks:t9'`)
      if (mine) expect(ck.rows(zone)['tasks:t9'], what).toMatchObject({ title: 'mine' })
      else expect(JSON.parse(held!.data), what).toEqual(ck.rows(zone)['tasks:t9'])
      await phone.update('tasks', 't9', { title: 'plain' })
      await expectSame(h, what)
      expect((await ipad.get('tasks', 't9'))?.title, what).toBe('plain')
      return
    }
    await expectSame(h, what)
    expect((await ipad.get('tasks', 't9'))?.title, what).toBe(mine ? 'mine' : 'theirs!')
  }

  for (const deleted of [true, false]) {
    for (const ipad of OFFSETS) {
      it(`${deleted ? 'deleted before' : 'still there at'} the Replace, the iPad's clock ${label(ipad)}, the tablet's right or wrong either way`, async () => {
        for (const tablet of OFFSETS) await run({ ipad, tablet }, deleted, 'after', 'none')
      }, 60_000)
    }
  }

  const SOME = [
    { ipad: HOURS, tablet: 0 },
    { ipad: 0, tablet: -YEAR },
    { ipad: 0, tablet: YEAR },
    { ipad: -HOURS, tablet: -YEAR },
    { ipad: YEAR, tablet: HOURS },
  ]
  for (const updated of ['before', 'during', 'after', 'never'] as const) {
    for (const edit of ['none', 'before', 'after'] as const) {
      it(`updated ${updated} the Replace, ${edit === 'none' ? 'no edit of its own' : `an unsent edit of its own made ${edit} it held the version`}`, async () => {
        for (const off of SOME) for (const deleted of [true, false]) await run(off, deleted, updated, edit)
      }, 60_000)
    }
  }
})

describe('rows with children, and rows that compete for one place', () => {
  const OFF = { ipad: HOURS, tablet: 0 }

  it('a list held in quarantine, deleted with its items and brought back: the name and the items are the same everywhere', async () => {
    const h = await household(OFF, async (d) => {
      await d.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party' })
      await d.insert('list_items', { id: 'li2', list_id: 'l2', text: 'Cake' })
    })
    await h.phone.update('lists', 'l2', { name: 'Party!' })
    await h.phone.update('list_items', 'li2', { text: 'Big cake' })
    await syncUntilQuiet(all(h))
    expect((await h.ipad.quarantine()).map((q) => q.record_name)).toEqual(['lists:l2'])
    await replaceFromTablet(h, async () => {
      await h.phone.remove('lists', 'l2')
      await h.phone.sync()
    })
    await syncUntilQuiet(all(h))
    update(h)
    await expectSame(h)
    expect(await h.ipad.get('lists', 'l2')).toMatchObject({ name: 'Party!' })
    expect(await h.ipad.get('list_items', 'li2')).toMatchObject({ text: 'Big cake' })
  })

  it('an item moved to a list the iPad does not have yet waits for it, whatever its stamp says', async () => {
    const h = await household(OFF, (d) => d.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Cake' }))
    await h.phone.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party!' })
    await h.phone.update('list_items', 'li2', { list_id: 'l2' })
    await syncUntilQuiet(all(h))
    expect((await h.ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['list_items:li2', 'parent_unknown'],
      ['lists:l2', 'invalid'],
    ])
    await replaceFromTablet(h, async () => {
      await h.phone.remove('lists', 'l2')
      await h.phone.sync()
    })
    await syncUntilQuiet(all(h))
    await h.ipad.sync() // another cycle rechecks the item: it still waits
    expect((await h.ipad.quarantine()).map((q) => q.record_name)).toEqual(['list_items:li2', 'lists:l2'])
    update(h)
    await expectSame(h)
    expect(await h.ipad.get('list_items', 'li2')).toMatchObject({ list_id: 'l2' })
  })

  it('a dinner whose move to another day is held does not take its old day from a new dinner: both stay', async () => {
    const dinner = { household_id: 'h1', date: '2026-12-05', meal_type: 'dinner' }
    const h = await household(OFF, (d) => d.insert('meals', { id: 'ml-a', ...dinner, title: 'Soup' }))
    await h.phone.update('meals', 'ml-a', { date: '2026-12-06', title: 'Soup!' })
    await syncUntilQuiet(all(h))
    await replaceFromTablet(h, async () => {
      await h.phone.remove('meals', 'ml-a')
      await h.phone.sync()
    })
    await syncUntilQuiet(all(h))
    await h.phone.insert('meals', { id: 'ml-b', ...dinner, title: 'Tacos' })
    await syncUntilQuiet(all(h))
    update(h)
    await expectSame(h)
    expect((await h.ipad.all('meals')).map((m) => [m.id, m.date, m.title])).toEqual([
      ['ml-a', '2026-12-06', 'Soup!'],
      ['ml-b', '2026-12-05', 'Tacos'],
    ])
  })

  it('a dinner whose held move lost to an unsent edit here is still on its day: a new dinner there does not wait for it', async () => {
    const dinner = { household_id: 'h1', date: '2026-12-05', meal_type: 'dinner' }
    const h = await household({ ipad: 0, tablet: 0 }, (d) => d.insert('meals', { id: 'ml-a', ...dinner, title: 'Soup' }))
    await h.phone.update('meals', 'ml-a', { date: '2026-12-06', title: 'Soup!' })
    h.ipad.clock = h.phone.clock + 60_000
    await h.ipad.update('meals', 'ml-a', { title: 'Stew' })
    await h.phone.sync()
    const offline = async () => {
      h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      await h.ipad.sync()
      h.ck.clearInjections()
    }
    await offline()
    expect((await h.ipad.quarantine()).map((q) => q.record_name)).toEqual(['meals:ml-a'])
    h.phone.clock = h.ipad.clock + 60_000
    await h.phone.insert('meals', { id: 'ml-b', ...dinner, title: 'Tacos' })
    await h.phone.sync()
    await offline()
    // Decided at once by the rule of the key (8.5): the dinner added last has the day.
    expect((await h.ipad.all('meals')).map((m) => m.id)).toEqual(['ml-b'])
    update(h)
    await expectSame(h)
  })

  it('a pantry item whose new name is held does not fold with a new item of its old name: both amounts stay as they are', async () => {
    const h = await household(OFF, (d) => d.insert('pantry_items', { id: 'p-a', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '1' }))
    await h.phone.update('pantry_items', 'p-a', { name: 'Flour!', name_key: 'flour!', quantity: '2' })
    await syncUntilQuiet(all(h))
    await replaceFromTablet(h, async () => {
      await h.phone.remove('pantry_items', 'p-a')
      await h.phone.sync()
    })
    await syncUntilQuiet(all(h))
    await h.phone.insert('pantry_items', { id: 'p-b', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '4' })
    await syncUntilQuiet(all(h))
    update(h)
    await expectSame(h)
    expect((await h.ipad.all('pantry_items')).map((p) => [p.id, p.name, p.quantity])).toEqual([
      ['p-a', 'Flour!', '2'],
      ['p-b', 'Rice', '4'],
    ])
  })
})

describe('a held version that is older than what iCloud has', () => {
  it('a newer version that arrives with the update is the one applied, though its stamp is older', async () => {
    const h = await household({ ipad: HOURS, tablet: 0 }, task)
    await h.phone.update('tasks', 't9', { title: 'theirs!' })
    await syncUntilQuiet(all(h))
    expect(await h.ipad.quarantine()).toHaveLength(1)
    await h.tablet.update('tasks', 't9', { title: 'newest' })
    await h.tablet.sync()
    await replaceFromTablet(h, async () => {
      await h.phone.sync()
      await h.phone.remove('tasks', 't9')
      await h.phone.sync()
    })
    update(h) // the iPad has not synced since it held 'theirs!'
    await expectSame(h)
    expect((await h.ipad.get('tasks', 't9'))?.title).toBe('newest')
  })

  it('a held version the iPad has overwritten with its own edit is not applied by the update, the save acknowledged or not', async () => {
    for (const sent of [true, false]) {
      const h = await household({ ipad: 0, tablet: 0 }, task)
      await h.phone.update('tasks', 't9', { title: 'theirs!' })
      h.ipad.clock = h.phone.clock + 60_000
      await h.ipad.update('tasks', 't9', { title: 'mine' })
      await h.phone.sync()
      if (!sent) h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      await h.ipad.sync()
      expect(await h.ipad.quarantine()).toHaveLength(sent ? 0 : 1)
      update(h)
      await expectSame(h, `sent ${sent}`)
      expect((await h.phone.get('tasks', 't9'))?.title).toBe('mine')
    }
  })

  it('a newer version that loses to an unsent edit drops the entry of the one held before it', async () => {
    const h = await household({ ipad: 0, tablet: 0 }, task)
    const offline = async () => {
      h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      await h.ipad.sync()
      h.ck.clearInjections()
    }
    await h.phone.update('tasks', 't9', { title: 'theirs!' })
    await h.phone.sync()
    h.ipad.clock = h.phone.clock + 60_000
    await h.ipad.update('tasks', 't9', { title: 'mine' })
    await offline()
    expect(await h.ipad.quarantine()).toHaveLength(1)
    await h.phone.update('tasks', 't9', { title: 'plain' })
    await h.phone.sync()
    await offline()
    // Left behind, it would have another tag than the version known now, and look like a later one.
    expect(await h.ipad.quarantine()).toEqual([])
    update(h)
    await expectSame(h)
    expect((await h.phone.get('tasks', 't9'))?.title).toBe('mine')
  })

  it('a dinner that lost its day here while its held move had lost to an unsent edit comes back once the winner is deleted', async () => {
    const dinner = { household_id: 'h1', date: '2026-12-05', meal_type: 'dinner' }
    const h = await household({ ipad: 0, tablet: 0 }, (d) => d.insert('meals', { id: 'ml-a', ...dinner, title: 'Soup' }))
    const offline = async () => {
      h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      await h.ipad.sync()
      h.ck.clearInjections()
    }
    await h.phone.update('meals', 'ml-a', { date: '2026-12-06', title: 'Soup!' })
    h.ipad.clock = h.phone.clock + 60_000
    await h.ipad.update('meals', 'ml-a', { title: 'Stew' })
    await h.phone.sync()
    await offline()
    h.phone.clock = h.ipad.clock + 60_000
    await h.phone.insert('meals', { id: 'ml-b', ...dinner, title: 'Tacos' })
    await h.phone.sync()
    await offline()
    expect((await h.ipad.all('meals')).map((m) => m.id)).toEqual(['ml-b'])
    await h.phone.remove('meals', 'ml-b')
    await h.phone.sync()
    update(h)
    await expectSame(h)
    expect((await h.phone.all('meals')).map((m) => [m.id, m.date, m.title])).toEqual([['ml-a', '2026-12-06', 'Soup!']])
  })

  describe('a row that lost its place while its held version had lost to an unsent edit, once the winner is deleted, and a version that still cannot be written then', () => {
    const at = { household_id: 'h1', start_time: '2026-12-11T18:00:00' }
    const dinner = (id: string, date: string) => ({ id, household_id: 'h1', date, meal_type: 'dinner', title: id })
    /** `loser` is on the iPad and moved by `move` on the phone; `edit` is the iPad's; `winner` takes the place it had. */
    interface Place {
      table: string
      seed?: (d: SimDevice) => Promise<void>
      loser: Record<string, unknown>
      move: Record<string, unknown>
      edit: Record<string, unknown>
      winner: Record<string, unknown>
    }
    const chore = (d: SimDevice) => d.insert('tasks', { id: 'c1', household_id: 'h1', title: 'Dishes' })
    const twoDinners = async (d: SimDevice) => {
      await d.insert('meals', dinner('d1', '2026-12-11'))
      await d.insert('meals', dinner('d2', '2026-12-12'))
    }
    const PLACES: Place[] = [
      { table: 'meals', loser: dinner('x-b', '2026-12-05'), move: { date: '2026-12-06' }, edit: { title: 'Stew' }, winner: dinner('x-a', '2026-12-05') },
      { table: 'events', seed: twoDinners, loser: { id: 'x-b', ...at, title: 'E', meal_id: 'd1' }, move: { meal_id: 'd2' }, edit: { title: 'mine' }, winner: { id: 'x-a', ...at, title: 'F', meal_id: 'd1' } },
      {
        table: 'pantry_items',
        loser: { id: 'x-b', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '1' },
        move: { name: 'Flour', name_key: 'flour' },
        edit: { quantity: '3' },
        // Added first, so it wins.
        winner: { id: 'x-a', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '10', created_at: '2026-11-01T10:00:00.000Z' },
      },
      { table: 'event_members', seed: (d) => d.insert('events', { id: 'e1', ...at, title: 'E' }), loser: { id: 'x-b', event_id: 'e1', member_id: 'm1' }, move: { member_id: 'm2' }, edit: {}, winner: { id: 'x-a', event_id: 'e1', member_id: 'm1' } },
      { table: 'task_members', seed: chore, loser: { id: 'x-b', task_id: 'c1', member_id: 'm1' }, move: { member_id: 'm2' }, edit: {}, winner: { id: 'x-a', task_id: 'c1', member_id: 'm1' } },
      {
        table: 'task_completions',
        seed: chore,
        loser: { id: 'x-b', task_id: 'c1', member_id: 'm1', completed_at: '2026-12-05T18:00:00.000Z' },
        move: { completed_at: '2026-12-08T18:00:00.000Z' },
        edit: { completed_at: '2026-12-05T18:30:00.000Z' },
        winner: { id: 'x-a', task_id: 'c1', member_id: 'm1', completed_at: '2026-12-05T19:00:00.000Z' },
      },
    ]
    /** The iPad's build `build` refuses the records in `names`. */
    const refuse = (h: Household, build: string, names: readonly string[]) =>
      h.ipad.remake({ build, extraValidate: (t, row) => (names.includes(`${t}:${String(row.id)}`) ? 'stricter' : null) })

    /** The iPad has lost its row to the winner, which is deleted from iCloud, and still holds the phone's version of the row. */
    async function lost(place: Place, held: readonly string[] = [], before: (d: SimDevice) => Promise<void> = async () => undefined) {
      const { table } = place
      const h = await household({ ipad: 0, tablet: 0 }, async (d) => {
        await place.seed?.(d)
        await d.insert(table, place.loser)
      })
      const offline = async () => {
        h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
        await h.ipad.sync()
        h.ck.clearInjections()
      }
      const names = [`${table}:x-b`, ...held]
      refuse(h, '1', names)
      await before(h.phone)
      await h.phone.update(table, 'x-b', place.move)
      h.ipad.clock = h.phone.clock + 60_000
      await h.ipad.update(table, 'x-b', place.edit)
      await h.phone.sync()
      await offline()
      expect((await h.ipad.quarantine()).map((e) => e.record_name)).toContain(`${table}:x-b`)
      h.phone.clock = h.ipad.clock + 60_000
      await h.phone.insert(table, place.winner)
      await h.phone.sync()
      await offline()
      expect(await h.ipad.get(table, 'x-b')).toBeNull()
      expect(await h.ipad.get(table, 'x-a')).not.toBeNull()
      await h.phone.remove(table, 'x-a')
      await h.phone.sync()
      return { h, names, offline }
    }
    const expectBack = async (h: Household, place: Place) => {
      await expectSame(h, place.table)
      expect(await h.ipad.get(place.table, 'x-b'), place.table).toMatchObject(place.move)
    }

    for (const place of PLACES) {
      it(`${place.table}: an update that still refuses it, then one that accepts it`, async () => {
        const { h, names } = await lost(place)
        refuse(h, '1b', names)
        await h.ipad.sync()
        expect((await h.ipad.quarantine()).map((e) => e.record_name)).toEqual(names)
        update(h)
        await expectBack(h, place)
      })

      it(`${place.table}: the token expires on the old build, then an update that accepts it`, async () => {
        const { h, names, offline } = await lost(place)
        h.ck.expireTokens(h.zone)
        await offline()
        expect((await h.ipad.quarantine()).map((e) => e.record_name)).toEqual(names)
        update(h)
        await expectBack(h, place)
      })
    }

    it('events: an update that accepts the event while its dinner is still held, then one that accepts the dinner', async () => {
      const place: Place = { ...PLACES[1], move: { meal_id: 'd9' } }
      const { h, offline } = await lost(place, ['meals:d9'], (d) => d.insert('meals', dinner('d9', '2026-12-19')))
      refuse(h, '1b', ['meals:d9'])
      await offline()
      await h.ipad.sync()
      await h.ipad.sync()
      expect((await h.ipad.quarantine()).map((e) => `${e.record_name} ${e.reason}`)).toEqual(['events:x-b parent_unknown', 'meals:d9 invalid'])
      update(h)
      await expectBack(h, place)
    })
  })

  it('two devices: a chore deleted from iCloud while the phone is off, and brought back by its Replace, is the same on both', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { user: 'owner', scope: 'private' } })
    ipad.clock += HOURS
    await task(ipad)
    await syncUntilQuiet([ipad, phone])
    ipad.remake({ extraValidate: refuses })
    await phone.update('tasks', 't9', { title: 'theirs!' })
    await syncUntilQuiet([phone, ipad])
    await turnOffSync(phone.db)
    // iCloud loses the record while the phone is off (another device deleted it).
    ck.remove(zone, 'tasks:t9')
    expect((await phone.engine.replace(zone)).kind).toBe('uploading')
    expect((await phone.upload()).kind).toBe('uploaded')
    await syncUntilQuiet([ipad, phone])
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    expect(await rowsOf(ipad)).toEqual(ck.rows(zone))
    expect(await rowsOf(phone)).toEqual(ck.rows(zone))
    expect((await ipad.get('tasks', 't9'))?.title).toBe('theirs!')
  })
})
