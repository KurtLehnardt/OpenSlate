/**
 * Deletions a device derived, against a Replace that undoes their reason (docs/specs/household-sync.md 8.4, 8.5,
 * 11.2, #411): a row that lost a natural key or a fold (the Replace deletes the row it lost to), a child whose parent
 * CloudKit refused from the Replace, and a child refused from it while its parent, deleted meanwhile, came back.
 * What a person deleted stays deleted.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

const nameOf = ([table, row]: Row) => `${table}:${String(row.id)}`
const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]
const eventMember = (id: string, of: string): Row => ['event_members', { id, event_id: of, member_id: 'm2' }]
const dinner = (id: string, extra: Record<string, unknown> = {}): Row => ['meals', { id, household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: id, ...extra }]
const chore: Row = ['tasks', { id: 'P', household_id: 'h1', title: 'Laundry' }]

async function has(d: SimDevice, name: string): Promise<boolean> {
  const [table, id] = name.split(':')
  return (await d.get(table, id)) !== null
}

const pendingSaves = async (d: SimDevice) => [...new Set((await d.changeLog()).filter((e) => e.op !== 'D').map((e) => `${e.table_name}:${e.row_id}`))].sort()
const pendingDeletions = async (d: SimDevice) => [...new Set((await d.changeLog()).filter((e) => e.op === 'D').map((e) => `${e.table_name}:${e.row_id}`))].sort()

interface House {
  ck: FakeCloudKit
  zone: ReturnType<typeof ownerZone>
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
}

async function threeDevices(seed: readonly Row[], ipadBatch?: number): Promise<House> {
  const ck = new FakeCloudKit()
  const zone = ownerZone('owner')
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine: ipadBatch ? { batchSize: ipadBatch } : {} },
    seed: async (d) => {
      for (const row of seed) await d.insert(...row)
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  return { ck, zone, ipad, phone, tablet }
}

const claim = async (h: House) => expect((await h.ipad.engine.replace(h.zone)).kind).toBe('uploading')
const upload = async (h: House) => expect((await h.ipad.upload()).kind).toBe('uploaded')

/** Sync until a push finds no network: at once, or after the full fetch such a deletion may have to wait for. */
async function failedPush(h: House, d: SimDevice) {
  h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: d.user })
  let r = await d.sync()
  if (r.kind === 'ok') r = await d.sync()
  expect(r.kind).toBe('error')
}

/** CloudKit refuses the saves of `name` until the iPad runs a new build. */
const refuse = (h: House, name: string) => h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: name, op: 'save', user: 'owner', times: 1_000_000 })
function appUpdate(h: House) {
  h.ck.clearInjections()
  h.ipad.remake({ build: '2' })
}

/** The Replace's upload, with a sync of each of `devices` after each of its requests. */
async function uploadWithSyncs(h: House, devices: readonly SimDevice[]) {
  let nested = false
  let syncs = 0
  h.ck.onAfter(async (call) => {
    if (nested || call.method !== 'modifyAtomic') return
    nested = true
    syncs++
    for (const d of devices) {
      d.tick()
      expect((await d.sync()).kind).toBe('ok')
    }
    nested = false
  })
  await upload(h)
  h.ck.onAfter(null)
  expect(syncs).toBeGreaterThan(5)
}

/** Every device and the zone have `names` and none of `not`, and nothing waits or is remembered. */
async function expectRows(h: House, names: readonly string[], not: readonly string[] = [], devices: readonly SimDevice[] = [h.ipad, h.phone, h.tablet]) {
  await syncUntilQuiet(devices)
  const all = [...names, ...not]
  expect(all.filter((n) => h.ck.rowNames(h.zone).includes(n)), 'the zone').toEqual(names)
  for (const d of devices) {
    const here: string[] = []
    for (const n of all) if (await has(d, n)) here.push(n)
    expect(here, d.name).toEqual(names)
    expect(await d.changeLog(), d.name).toEqual([])
    for (const key of [KV_KEYS.syncFollowedDeletions, KV_KEYS.syncReplacing, KV_KEYS.syncReplaceLeft]) expect(await d.kv(key), `${d.name} ${key}`).toBeNull()
  }
}

interface FoldCase {
  name: string
  seed: Row[]
  /** The row that wins on the key, made on the phone. */
  winner: Row
  /** The row that loses, made on the tablet, and what goes with it. */
  loser: Row
  under: Row[]
}

const LATER = '2026-12-01T12:00:00.000Z'
const FOLDS: FoldCase[] = [
  { name: 'two dinners on one day', seed: [], winner: dinner('pizza', { created_at: LATER }), loser: dinner('tacos'), under: [event('E', { meal_id: 'tacos' }), eventMember('x', 'E')] },
  { name: 'two events of one dinner', seed: [dinner('M')], winner: event('E1', { meal_id: 'M', created_at: LATER }), loser: event('E2', { meal_id: 'M' }), under: [eventMember('x', 'E2')] },
  { name: 'one person on an event twice', seed: [event('P')], winner: eventMember('a', 'P'), loser: eventMember('b', 'P'), under: [] },
  {
    name: 'one person on a chore twice',
    seed: [chore],
    winner: ['task_members', { id: 'a', task_id: 'P', member_id: 'm2' }],
    loser: ['task_members', { id: 'b', task_id: 'P', member_id: 'm2' }],
    under: [],
  },
  {
    name: 'one pantry item twice',
    seed: [],
    winner: ['pantry_items', { id: 'a', household_id: 'h1', name: 'Flour', name_key: 'flour', created_at: '2026-12-01T09:00:00.000Z' }],
    loser: ['pantry_items', { id: 'b', household_id: 'h1', name: 'Flour', name_key: 'flour', quantity: '2' }],
    under: [],
  },
  {
    name: 'one chore done twice on a day',
    seed: [chore],
    winner: ['task_completions', { id: 'a', task_id: 'P', member_id: 'm2', completed_at: '2026-12-01T17:00:00.000Z', status: 'done' }],
    loser: ['task_completions', { id: 'b', task_id: 'P', member_id: 'm2', completed_at: '2026-12-01T18:00:00.000Z', status: 'done' }],
    under: [],
  },
]

/**
 * The tablet makes the loser while the phone's save of the winner is in flight. The iPad gets the loser and turns
 * sync off, so its Replace has the loser and not the winner. Then `waiting` find the two on one key: each deletes the
 * loser, and the push with that deletion fails.
 */
async function folded(c: FoldCase, opts: { waiting?: ('phone' | 'tablet')[]; ipadBatch?: number; ipadFolds?: boolean } = {}) {
  const h = await threeDevices(c.seed, opts.ipadBatch)
  await h.phone.insert(...c.winner)
  let made = false
  h.ck.onBefore(async (call) => {
    if (made || call.method !== 'modifyAtomic') return
    made = true
    for (const row of [c.loser, ...c.under]) await h.tablet.insert(...row)
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect((await h.ipad.sync()).kind).toBe('ok')
    if (!opts.ipadFolds) await turnOffSync(h.ipad.db)
  })
  expect((await h.phone.sync()).kind).toBe('ok')
  h.ck.onBefore(null)
  if (opts.ipadFolds) {
    await failedPush(h, h.ipad)
    await turnOffSync(h.ipad.db)
  }
  const waiting = (opts.waiting ?? ['tablet']).map((n) => h[n])
  const lost = [c.loser, ...c.under].map(nameOf)
  for (const d of waiting) {
    await failedPush(h, d)
    expect(await pendingDeletions(d)).toEqual([...lost].sort())
    expect(await has(d, nameOf(c.winner))).toBe(true)
  }
  return { ...h, waiting, lost, winner: nameOf(c.winner) }
}

describe.each(FOLDS.map((c) => [c.name, c] as const))('%s: the deletion of the one that lost waits to be sent, and a Replace has that one only', (_name, c) => {
  it.each([[['tablet']], [['phone']], [['tablet', 'phone']]] as ('phone' | 'tablet')[][][])('waiting on %s: it stays on every device', async (waiting) => {
    const h = await folded(c, { waiting })
    await claim(h)
    await upload(h)
    await expectRows(h, h.lost, [h.winner])
  })

  it('the others sync after each request of the Replace: it stays', async () => {
    const h = await folded(c, { waiting: ['tablet', 'phone'], ipadBatch: 1 })
    await claim(h)
    await uploadWithSyncs(h, [h.tablet, h.phone])
    await expectRows(h, h.lost, [h.winner])
  })

  it('CloudKit refuses it from the Replace, which leaves it as it was in iCloud: it stays, before and after the app update', async () => {
    const h = await folded(c)
    refuse(h, h.lost[0])
    await claim(h)
    await upload(h)
    await h.tablet.sync()
    await h.tablet.sync()
    expect(await has(h.tablet, h.lost[0])).toBe(true)
    expect(h.ck.rowNames(h.zone)).toContain(h.lost[0])
    appUpdate(h)
    await expectRows(h, h.lost, [h.winner])
  })

  it('a full fetch (an expired token) after the Replace: it stays', async () => {
    const h = await folded(c)
    await claim(h)
    await upload(h)
    h.ck.expireTokens(h.zone)
    await expectRows(h, h.lost, [h.winner])
  })

  it('no Replace: the winner stays, also when the token expires before the deletion goes', async () => {
    for (const expire of [false, true]) {
      const h = await folded(c)
      if (expire) {
        h.ck.expireTokens(h.zone)
        await failedPush(h, h.tablet)
        expect(await pendingDeletions(h.tablet)).toEqual([...h.lost].sort())
      }
      expect((await h.tablet.sync()).kind).toBe('ok')
      await expectRows(h, [h.winner], h.lost, [h.phone, h.tablet])
    }
  })

  it('a person on the tablet deletes the winner before the Replace: neither comes back', async () => {
    const h = await folded(c)
    await h.tablet.remove(c.winner[0], String(c.winner[1].id))
    await failedPush(h, h.tablet)
    await claim(h)
    await upload(h)
    await expectRows(h, [], [h.winner, ...h.lost])
  })

  it.each([[['tablet']], [['tablet', 'phone']]] as ('phone' | 'tablet')[][][])('a person on the tablet deletes the winner during the Replace, and only that deletion is sent (waiting on %s): neither comes back', async (waiting) => {
    const h = await folded(c, { waiting })
    await claim(h)
    expect((await h.tablet.sync()).kind).toBe('ok')
    await h.tablet.remove(c.winner[0], String(c.winner[1].id))
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(h.ck.rowNames(h.zone)).not.toContain(h.winner)
    expect(await pendingDeletions(h.tablet)).toEqual([...h.lost].sort())
    await upload(h)
    await expectRows(h, [], [h.winner, ...h.lost])
  })

  it('the iPad had found the two on one key as well before its Replace: the winner stays', async () => {
    const h = await folded(c, { ipadFolds: true })
    await claim(h)
    await upload(h)
    await expectRows(h, [h.winner], h.lost)
  })
})

describe('a person twice on one event', () => {
  const member = FOLDS[2]

  it('the winner loses to a third row, which a person deletes, and a Replace has the first: none comes back', async () => {
    const h = await folded(member)
    const third = { ...member.winner[1], id: 'A' }
    await h.phone.db.run(`DELETE FROM event_members WHERE id = 'a'`)
    putRow(h.ck, h.zone, 'event_members', await h.phone.fullRow('event_members', third), '2026-12-01T13:00:00.000Z|elsewhere')
    await failedPush(h, h.tablet)
    expect(await pendingDeletions(h.tablet)).toEqual(['event_members:a', 'event_members:b'])
    await h.tablet.remove('event_members', 'A')
    await failedPush(h, h.tablet)
    await claim(h)
    await upload(h)
    await expectRows(h, [], ['event_members:A', 'event_members:a', 'event_members:b'])
  })
})

describe('a person on an event twice, and the event is deleted elsewhere', () => {
  it('the winner, never sent, goes with the event: a Replace that has the event and the other row brings both back', async () => {
    const h = await threeDevices([event('P')])
    await h.phone.remove('events', 'P')
    let done = false
    h.ck.onBefore(async (call) => {
      if (done || call.method !== 'modifyAtomic' || call.user !== h.phone.user) return
      done = true
      await h.ipad.insert(...eventMember('b', 'P'))
      expect((await h.ipad.sync()).kind).toBe('ok')
      await turnOffSync(h.ipad.db)
      await h.tablet.insert(...eventMember('a', 'P'))
      await failedPush(h, h.tablet)
    })
    expect((await h.phone.sync()).kind).toBe('ok')
    h.ck.onBefore(null)
    await failedPush(h, h.tablet)
    // Nobody deleted the winner itself, so the other row's deletion is nobody's choice either.
    expect(await pendingDeletions(h.tablet)).toEqual(['event_members:a', 'event_members:b'])
    await claim(h)
    await upload(h)
    await expectRows(h, ['event_members:b', 'events:P'], ['event_members:a'])
  })
})

describe('a pantry item whose amount another one took', () => {
  const flour = (id: string, quantity: string, extra: Record<string, unknown> = {}): Row => ['pantry_items', { id, household_id: 'h1', name: 'Flour', name_key: 'flour', quantity, unit: 'cup', ...extra }]
  const EARLY = { created_at: '2026-12-01T09:00:00.000Z' }
  const pantry = async (d: SimDevice) => (await d.all('pantry_items')).map((r) => `${r.id} ${r.name} ${r.quantity}`).sort()

  /** The tablet adds 1 cup of flour and the phone 2: the tablet finds both, and the push of what it made of them fails. */
  async function twoAdded(): Promise<House> {
    const h = await threeDevices([])
    await h.tablet.insert(...flour('a', '1', EARLY))
    await h.phone.insert(...flour('b', '2'))
    expect((await h.phone.sync()).kind).toBe('ok')
    await failedPush(h, h.tablet)
    expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
    expect(await pendingDeletions(h.tablet)).toEqual(['pantry_items:b'])
    return h
  }

  async function expectPantry(h: House, want: string[], devices: readonly SimDevice[] = [h.ipad, h.phone, h.tablet]) {
    const ids = want.map((x) => `pantry_items:${x.split(' ')[0]}`)
    await expectRows(h, ids, ['pantry_items:a', 'pantry_items:b'].filter((n) => !ids.includes(n)), devices)
    for (const d of devices) expect(await pantry(d), d.name).toEqual(want)
  }

  it.each([[1], [5]])('the other device changes its category before the push goes, %i times: added once', async (times) => {
    const h = await twoAdded()
    for (let i = 0; i < times; i++) {
      await h.phone.update('pantry_items', 'b', { category: `shelf ${i}` })
      expect((await h.phone.sync()).kind).toBe('ok')
      await failedPush(h, h.tablet)
      expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
    }
    await expectPantry(h, ['a Flour 3'])
  })

  it('the token expires before the push goes: added once', async () => {
    const h = await twoAdded()
    h.ck.expireTokens(h.zone)
    await expectPantry(h, ['a Flour 3'])
  })

  it('the other device changes its amount from 2 to 1.5 before the push goes: the first amount counts, once', async () => {
    const h = await twoAdded()
    await h.phone.update('pantry_items', 'b', { quantity: '1.5' })
    expect((await h.phone.sync()).kind).toBe('ok')
    await expectPantry(h, ['a Flour 3'])
  })

  it('a person lowers the amount to 1 before the other one arrives again: it stays 1, with the time of that change', async () => {
    const h = await twoAdded()
    await h.tablet.update('pantry_items', 'a', { quantity: '1' })
    const at = (await h.tablet.get('pantry_items', 'a'))?.updated_at
    h.phone.tick(60_000)
    await h.phone.update('pantry_items', 'b', { category: 'shelf' })
    expect((await h.phone.sync()).kind).toBe('ok')
    await failedPush(h, h.tablet)
    expect((await h.tablet.get('pantry_items', 'a'))?.updated_at).toBe(at)
    await expectPantry(h, ['a Flour 1'])
  })

  it.each([
    ['the other one elsewhere', 'phone', 'b', ['a Flour 3']],
    ['the one that took it here', 'tablet', 'a', ['a Rye 3']],
  ] as const)('a person renames %s before the push goes: the amount is not in two items', async (_name, device, id, want) => {
    const h = await twoAdded()
    await h[device].update('pantry_items', id, { name: 'Rye', name_key: 'rye' })
    await h.phone.update('pantry_items', 'b', { category: 'shelf' })
    expect((await h.phone.sync()).kind).toBe('ok')
    await expectPantry(h, [...want])
  })

  /** The phone adds its flour while the tablet's is on its way: iCloud has both. */
  async function bothInCloud(): Promise<House> {
    const h = await threeDevices([])
    await h.tablet.insert(...flour('a', '1', EARLY))
    let added = false
    h.ck.onBefore(async (call) => {
      if (added || call.method !== 'modifyAtomic') return
      added = true
      await h.phone.insert(...flour('b', '2'))
      expect((await h.phone.sync()).kind).toBe('ok')
    })
    expect((await h.tablet.sync()).kind).toBe('ok')
    h.ck.onBefore(null)
    return h
  }

  it('both are in iCloud, and a Replace does not finish: only the merged item waits, and other pantry items are sent', async () => {
    const h = await bothInCloud()
    await claim(h)
    expect((await h.tablet.sync()).kind).toBe('ok')
    await h.tablet.insert('pantry_items', { id: 'c', household_id: 'h1', name: 'Rye', name_key: 'rye', quantity: '1' })
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect((await h.phone.sync()).kind).toBe('ok')
    expect((await h.phone.get('pantry_items', 'c'))?.quantity).toBe('1')
    await h.tablet.update('pantry_items', 'c', { quantity: '2' })
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(await pendingSaves(h.tablet)).toEqual(['pantry_items:a'])
    await upload(h)
    // The Replace has none of the three. The two that were in iCloud when it was chosen go, the one added since stays (#413).
    await expectPantry(h, ['c Rye 2'])
  })

  it.each([['a full fetch brings both', true], ['the other one is changed later', false]] as const)('both are in iCloud, and another device changes the one that took it, which replaces the merge here; %s: added again, once', async (_name, together) => {
    const h = await bothInCloud()
    await failedPush(h, h.tablet)
    expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
    const row = { ...(await h.tablet.get('pantry_items', 'a')), quantity: '1', category: 'shelf' }
    putRow(h.ck, h.zone, 'pantry_items', row, '2026-12-01T13:00:00.000Z|elsewhere')
    if (together) h.ck.expireTokens(h.zone)
    else {
      await failedPush(h, h.tablet)
      expect(await pantry(h.tablet)).toEqual(['a Flour 1'])
      putRow(h.ck, h.zone, 'pantry_items', { ...(await h.phone.get('pantry_items', 'b')), category: 'shelf' }, '2026-12-01T13:00:01.000Z|elsewhere')
    }
    for (let i = 0; i < 3; i++) expect((await h.tablet.sync()).kind).toBe('ok')
    await expectPantry(h, ['a Flour 3'])
  })

  /** Both devices add flour while the iPad's Replace, which has neither, is under way. */
  async function duringReplace(extra: readonly SimDevice[], h: House) {
    await h.tablet.insert(...flour('a', '1', EARLY))
    await h.phone.insert(...flour('b', '2'))
    for (const d of [h.phone, ...extra, h.tablet, h.phone, ...extra, h.tablet]) expect((await d.sync()).kind).toBe('ok')
  }

  it('a Replace from a device that has only the other one: added once', async () => {
    const h = await threeDevices([])
    await h.phone.insert(...flour('b', '2'))
    for (const d of [h.phone, h.ipad]) expect((await d.sync()).kind).toBe('ok')
    await turnOffSync(h.ipad.db)
    await h.tablet.insert(...flour('a', '1', EARLY))
    await failedPush(h, h.tablet)
    await claim(h)
    await upload(h)
    await expectPantry(h, ['a Flour 3'])
  })

  it('a third device syncs too while a Replace finishes: added once', async () => {
    const h = await threeDevices([])
    const other = await makeDevice(h.ck, { name: 'other', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    expect((await other.engine.join(h.zone)).kind).toBe('joined')
    await claim(h)
    let added = false
    h.ck.onBefore(async (call) => {
      if (added || call.method !== 'modifyAtomic') return
      added = true
      await duringReplace([other], h)
    })
    await upload(h)
    h.ck.onBefore(null)
    expect(added).toBe(true)
    await expectPantry(h, ['a Flour 3'], [h.ipad, h.phone, h.tablet, other])
  })

  it('a Replace that does not finish: the amount does not grow, and the item that took it waits until another Replace ends', async () => {
    const h = await threeDevices([])
    await claim(h)
    await duringReplace([], h)
    for (let i = 0; i < 4; i++) {
      await h.phone.update('pantry_items', 'b', { category: `shelf ${i}` })
      for (const d of [h.phone, h.tablet]) expect((await d.sync()).kind).toBe('ok')
      expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
      expect(await pantry(h.phone)).toEqual(['b Flour 2'])
      expect(h.ck.rowNames(h.zone)).not.toContain('pantry_items:a')
    }
    await upload(h)
    await expectPantry(h, ['a Flour 3'])
  })
})

describe('a dinner CloudKit refused from a Replace', () => {
  it('a person on the iPad moves an event to it, and one elsewhere deletes that event before the move is sent: it stays deleted', async () => {
    const h = await threeDevices([dinner('M'), event('E'), eventMember('x', 'E')])
    await turnOffSync(h.ipad.db)
    await h.phone.remove('meals', 'M')
    expect((await h.phone.sync()).kind).toBe('ok')
    refuse(h, 'meals:M')
    await claim(h)
    await upload(h)
    await h.ipad.update('events', 'E', { meal_id: 'M' })
    expect((await h.ipad.sync()).kind).toBe('ok')
    for (let i = 0; i < 2; i++) expect((await h.phone.sync()).kind).toBe('ok')
    await h.phone.remove('events', 'E')
    expect((await h.phone.sync()).kind).toBe('ok')
    expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, ['meals:M'], ['events:E', 'event_members:x'])
  })
})

describe('a dinner that lost its day', () => {
  const c = FOLDS[0]

  it('its deletion waits while another device replaces the household, with those of its event and member; everything else goes', async () => {
    const h = await folded(c)
    await claim(h)
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    await h.tablet.insert(...dinner('soup', { date: '2026-12-07' }))
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat().sort()).toEqual(['lists:l1', 'meals:soup'])
    expect(await pendingDeletions(h.tablet)).toEqual([...h.lost].sort())
    await upload(h)
    // The Replace deletes what the iPad does not have, except what was added since it was chosen (#413).
    await expectRows(h, ['meals:soup', ...h.lost], [h.winner])
  })

  it('a person changes the winner during a Replace that does not finish: that is sent', async () => {
    const h = await folded(FOLDS[0])
    await claim(h)
    expect((await h.tablet.sync()).kind).toBe('ok')
    await h.tablet.update('meals', 'pizza', { title: 'Pizza with olives' })
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(await pendingSaves(h.tablet)).toEqual([])
    expect((await h.phone.sync()).kind).toBe('ok')
    expect((await h.phone.get('meals', 'pizza'))?.title).toBe('Pizza with olives')
  })

  it('a person plans another dinner that day during the Replace, once the winner is gone: every device keeps that one', async () => {
    const h = await folded(c, { ipadBatch: 1 })
    await claim(h)
    let planned = false
    let nested = false
    h.ck.onAfter(async (call) => {
      if (planned || nested || call.method !== 'modifyAtomic' || h.ck.rowNames(h.zone).includes(h.winner)) return
      nested = true
      expect((await h.tablet.sync()).kind).toBe('ok')
      if (!(await has(h.tablet, h.lost[0]))) {
        planned = true
        h.tablet.clock = Date.parse('2026-12-01T14:00:00.000Z')
        await h.tablet.insert(...dinner('soup'))
        expect((await h.tablet.sync()).kind).toBe('ok')
      }
      nested = false
    })
    await upload(h)
    h.ck.onAfter(null)
    expect(planned).toBe(true)
    await expectRows(h, ['meals:soup'], [h.winner, ...h.lost])
  })

  it.each([['no Replace', false], ['a Replace that has it on its old day', true]] as const)('a person had moved it to that day, and iCloud still has it on its old one: %s', async (_n, replace) => {
    const h = await threeDevices([dinner('tacos', { date: '2026-12-05' })])
    if (replace) await turnOffSync(h.ipad.db)
    await h.phone.insert(...dinner('pizza', { created_at: LATER }))
    expect((await h.phone.sync()).kind).toBe('ok')
    await h.tablet.update('meals', 'tacos', { date: '2026-12-02' })
    await failedPush(h, h.tablet)
    expect(await pendingDeletions(h.tablet)).toEqual(['meals:tacos'])
    h.ck.expireTokens(h.zone)
    await failedPush(h, h.tablet)
    // The full fetch brings it as it was before the move: it does not go back to a day a person took it from.
    expect(await pendingDeletions(h.tablet)).toEqual(['meals:tacos'])
    expect(await has(h.tablet, 'meals:tacos')).toBe(false)
    if (!replace) return expectRows(h, ['meals:pizza'], ['meals:tacos'], [h.phone, h.tablet])
    await claim(h)
    await upload(h)
    await expectRows(h, ['meals:tacos'], ['meals:pizza'])
    expect((await h.phone.get('meals', 'tacos'))?.date).toBe('2026-12-05')
  })

  it('iCloud still has it on the day a person moved it from, and they planned another dinner there: that one waits for its deletion, and stays', async () => {
    const h = await threeDevices([dinner('tacos', { date: '2026-12-05', created_at: LATER })])
    await h.phone.insert(...dinner('pizza', { created_at: '2026-12-01T13:00:00.000Z' }))
    for (const d of [h.phone, h.ipad]) expect((await d.sync()).kind).toBe('ok')
    await h.tablet.update('meals', 'tacos', { date: '2026-12-02' })
    await failedPush(h, h.tablet)
    expect(await pendingDeletions(h.tablet)).toEqual(['meals:tacos'])
    await h.tablet.insert(...dinner('soup', { date: '2026-12-05' }))
    // The Replace leaves the tacos as they are in iCloud. After it the tablet reads the whole zone before it deletes them.
    await turnOffSync(h.ipad.db)
    refuse(h, 'meals:tacos')
    await claim(h)
    await upload(h)
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect((await h.phone.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).not.toContain('meals:soup')
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(h.ck.rowNames(h.zone).filter((n) => n.startsWith('meals:')).sort()).toEqual(['meals:pizza', 'meals:soup'])
    appUpdate(h)
    await expectRows(h, ['meals:pizza', 'meals:soup'], ['meals:tacos'])
  })

  it('the same, and the Replace has the winner too: each stays on its day', async () => {
    const h = await threeDevices([dinner('tacos', { date: '2026-12-05' })])
    await h.phone.insert(...dinner('pizza', { created_at: LATER }))
    for (const d of [h.phone, h.ipad]) expect((await d.sync()).kind).toBe('ok')
    await h.tablet.update('meals', 'tacos', { date: '2026-12-02' })
    await failedPush(h, h.tablet)
    expect(await pendingDeletions(h.tablet)).toEqual(['meals:tacos'])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await upload(h)
    await expectRows(h, ['meals:pizza', 'meals:tacos'])
  })

  it('a person moves the winner to another day, and the device reads the whole zone before its deletion goes: the day has its dinner again', async () => {
    const h = await folded(FOLDS[0])
    await h.phone.update('meals', 'pizza', { date: '2026-12-06' })
    expect((await h.phone.sync()).kind).toBe('ok')
    h.ck.expireTokens(h.zone)
    await expectRows(h, [h.winner, ...h.lost], [], [h.phone, h.tablet])
  })

  it('the winner itself then loses the day to a third dinner, which a person deletes: none comes back', async () => {
    const h = await folded(c)
    const at = '2026-12-01T13:00:00.000Z'
    putRow(h.ck, h.zone, 'meals', { ...(await h.phone.fullRow('meals', { ...dinner('soup')[1], date: '2026-12-30', created_at: at, updated_at: at })), date: '2026-12-02' }, `${at}|elsewhere`)
    await failedPush(h, h.tablet)
    expect(await has(h.tablet, 'meals:soup')).toBe(true)
    expect(await pendingDeletions(h.tablet)).toEqual(expect.arrayContaining(['meals:pizza', 'meals:tacos']))
    await h.tablet.remove('meals', 'soup')
    await failedPush(h, h.tablet)
    await claim(h)
    await upload(h)
    await expectRows(h, [], ['meals:soup', h.winner, ...h.lost])
  })
})

interface Family {
  name: string
  parent: Row
  /** Each after what it references. */
  children: Row[]
}

const FAMILIES: Family[] = [
  { name: 'a chore and its assignment', parent: chore, children: [['task_members', { id: 'x', task_id: 'P', member_id: 'm2' }]] },
  { name: 'an event and its member', parent: event('P'), children: [eventMember('x', 'P')] },
  { name: 'a list and its item', parent: ['lists', { id: 'P', household_id: 'h1', name: 'Hardware' }], children: [['list_items', { id: 'x', list_id: 'P', text: 'Nails' }]] },
  { name: "a dinner, its event and that event's member", parent: dinner('P'), children: [event('E', { meal_id: 'P' }), eventMember('x', 'E')] },
  {
    name: "a series, an occurrence of it and that occurrence's member",
    parent: event('P', { recurrence_rule: 'FREQ=WEEKLY' }),
    children: [event('O', { start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'P', original_start: '2026-12-09T17:00:00' }), eventMember('x', 'O')],
  },
]

/** iCloud has the children without their parent, which the phone deleted before it heard of them; the iPad, off, has all of it. */
async function orphaned(f: Family, ipadBatch?: number) {
  const h = await threeDevices([f.parent], ipadBatch)
  await h.phone.remove(f.parent[0], 'P')
  let added = false
  h.ck.onBefore(async (call) => {
    if (added || call.method !== 'modifyAtomic') return
    added = true
    for (const row of f.children) await h.tablet.insert(...row)
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect((await h.ipad.sync()).kind).toBe('ok')
    await turnOffSync(h.ipad.db)
  })
  expect((await h.phone.sync()).kind).toBe('ok')
  h.ck.onBefore(null)
  const [parent, children] = [nameOf(f.parent), f.children.map(nameOf)]
  return { ...h, parent, children, all: [parent, ...children] }
}

describe.each(FAMILIES.map((f) => [f.name, f] as const))('%s: CloudKit refuses the parent from a Replace, with the children in iCloud without it', (_name, f) => {
  type Orphaned = Awaited<ReturnType<typeof orphaned>>
  /** The Replace, the parent refused; the others then delete the children from iCloud, and the iPad hears of it. */
  async function refused(h: Orphaned, run: () => Promise<void> = () => upload(h)) {
    refuse(h, h.parent)
    await claim(h)
    await run()
    await syncUntilQuiet([h.tablet, h.phone])
    for (const n of h.children) expect(h.ck.rowNames(h.zone)).not.toContain(n)
    for (let i = 0; i < 2; i++) expect((await h.ipad.sync()).kind).toBe('ok')
  }

  it('the iPad keeps the children, and all of it reaches every device after the app update', async () => {
    const h = await orphaned(f)
    await failedPush(h, h.tablet)
    await refused(h)
    for (const n of h.all) expect(await has(h.ipad, n), n).toBe(true)
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.syncReplaceLeft)) ?? '[]')).toEqual([...h.all].sort())
    // Nothing is sent again and again meanwhile.
    const from = h.ck.calls.length
    for (let i = 0; i < 3; i++) for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.sync()).kind).toBe('ok')
    expect(h.ck.calls.slice(from).filter((call) => call.method === 'modifyAtomic')).toEqual([])
    appUpdate(h)
    await expectRows(h, h.all)
  })

  it('the same one record per request, with the others syncing after each, in the Replace and after the update', async () => {
    const h = await orphaned(f, 1)
    await failedPush(h, h.tablet)
    await refused(h, () => uploadWithSyncs(h, [h.tablet, h.phone]))
    appUpdate(h)
    let nested = false
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      for (const d of [h.tablet, h.phone]) expect((await d.sync()).kind).toBe('ok')
      nested = false
    })
    expect((await h.ipad.sync()).kind).toBe('ok')
    h.ck.onAfter(null)
    await expectRows(h, h.all)
  })

  it("the iPad's token expires before it hears of the deletions: the same", async () => {
    const h = await orphaned(f)
    refuse(h, h.parent)
    await claim(h)
    await upload(h)
    await syncUntilQuiet([h.tablet, h.phone])
    h.ck.expireTokens(h.zone)
    expect((await h.ipad.sync()).kind).toBe('ok')
    for (const n of h.all) expect(await has(h.ipad, n), n).toBe(true)
    appUpdate(h)
    await expectRows(h, h.all)
  })

  it('the Replace is stopped after the refusal and run again: the same', async () => {
    const h = await orphaned(f, 1)
    refuse(h, h.parent)
    await claim(h)
    let sent = false
    h.ck.onBefore(async (call) => {
      if (sent && call.names?.[0] !== h.parent) throw new Error('stopped')
      if ((call.names ?? []).includes(h.parent)) sent = true
    })
    await expect(h.ipad.upload()).rejects.toThrow('stopped')
    h.ck.onBefore(null)
    h.ipad.remake()
    await upload(h)
    await syncUntilQuiet([h.tablet, h.phone])
    for (let i = 0; i < 2; i++) expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, h.all)
  })

  it('a device that joins meanwhile deletes the children from iCloud too: they come back with the parent', async () => {
    const h = await orphaned(f)
    refuse(h, h.parent)
    await claim(h)
    await upload(h)
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    expect((await fresh.engine.join(h.zone)).kind).toBe('joined')
    expect((await fresh.sync()).kind).toBe('ok')
    expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, h.all, [], [h.ipad, fresh, h.tablet, h.phone])
  })

  it("a device whose deletions still wait when the parent arrives reads the whole zone before it sends them", async () => {
    const h = await orphaned(f, 1)
    refuse(h, h.parent)
    await claim(h)
    await upload(h)
    await failedPush(h, h.tablet)
    await failedPush(h, h.tablet)
    appUpdate(h)
    // The tablet syncs when the parent is in iCloud and the children, as they were, still wait to be saved again.
    let nested = false
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic' || !(call.saves ?? []).includes(h.parent)) return
      nested = true
      expect((await h.tablet.sync()).kind).toBe('ok')
      nested = false
    })
    expect((await h.ipad.sync()).kind).toBe('ok')
    h.ck.onAfter(null)
    await expectRows(h, h.all)
  })

  it('no other device syncs before the app update: the iPad does not go on ignoring deletions of them', async () => {
    const h = await orphaned(f)
    refuse(h, h.parent)
    await claim(h)
    await upload(h)
    expect(await h.ipad.kv(KV_KEYS.syncReplaceLeft)).not.toBeNull()
    appUpdate(h)
    for (let i = 0; i < 2; i++) expect((await h.ipad.sync()).kind).toBe('ok')
    expect(await h.ipad.kv(KV_KEYS.syncReplaceLeft)).toBeNull()
    await expectRows(h, h.all)
  })

  it('a person on the iPad adds a row beside the last child meanwhile: it stays too', async () => {
    const h = await orphaned(f)
    refuse(h, h.parent)
    await claim(h)
    await upload(h)
    const [table, row] = f.children[f.children.length - 1]
    const added = { ...row, id: 'y', ...('member_id' in row ? { member_id: 'm1' } : {}) }
    await h.ipad.insert(table, added)
    expect((await h.ipad.sync()).kind).toBe('ok')
    await syncUntilQuiet([h.tablet, h.phone])
    for (let i = 0; i < 2; i++) expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, [...h.all, `${table}:y`])
  })

  it('a person on the iPad removes the last child meanwhile: it stays removed, and the rest comes', async () => {
    const h = await orphaned(f)
    await refused(h)
    const last = f.children[f.children.length - 1]
    await h.ipad.remove(last[0], String(last[1].id))
    appUpdate(h)
    await expectRows(h, h.all.filter((n) => n !== nameOf(last)), [nameOf(last)])
  })

  it('a person on the iPad deletes the parent meanwhile: all of it goes', async () => {
    const h = await orphaned(f)
    await refused(h)
    await h.ipad.remove(f.parent[0], 'P')
    appUpdate(h)
    await expectRows(h, [], h.all)
  })

  it('once all of it is in iCloud, a person elsewhere removes the last child, and then the parent: both go', async () => {
    const h = await orphaned(f)
    await refused(h)
    appUpdate(h)
    await expectRows(h, h.all)
    const last = f.children[f.children.length - 1]
    await h.phone.remove(last[0], String(last[1].id))
    await expectRows(h, h.all.filter((n) => n !== nameOf(last)), [nameOf(last)])
    await h.tablet.remove(f.parent[0], 'P')
    await expectRows(h, [], h.all)
  })
})

describe.each(FAMILIES.map((f) => [f.name, f] as const))('%s: a person deletes it on the tablet during a Replace, from which CloudKit refuses the last child', (_name, f) => {
  const all = [f.parent, ...f.children].map(nameOf)
  const last = f.children[f.children.length - 1]
  const lastName = nameOf(last)

  /** The Replace with the last child refused; `then` runs before its first request that has `at`. */
  async function during(at: string, then: (h: House) => Promise<void>, ipadBatch = 1) {
    const h = await threeDevices([f.parent, ...f.children], ipadBatch)
    await turnOffSync(h.ipad.db)
    refuse(h, lastName)
    await claim(h)
    let done = false
    h.ck.onBefore(async (call) => {
      if (done || call.method !== 'modifyAtomic' || !(call.names ?? []).includes(at)) return
      done = true
      await then(h)
    })
    await upload(h)
    h.ck.onBefore(null)
    expect(done).toBe(true)
    return h
  }
  const deleteParent = async (h: House) => {
    await h.tablet.remove(f.parent[0], 'P')
    expect((await h.tablet.sync()).kind).toBe('ok')
    for (const n of all) expect(h.ck.rowNames(h.zone)).not.toContain(n)
  }

  it.each([[1], [200]])('the Replace brings it back, and the refused child follows after the app update (batches of %i)', async (batch) => {
    const h = await during(nameOf(f.parent), deleteParent, batch)
    for (let i = 0; i < 2; i++) for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.sync()).kind).toBe('ok')
    for (const n of all) expect(await has(h.ipad, n), n).toBe(true)
    for (const n of all.slice(0, -1)) expect(await has(h.tablet, n), n).toBe(true)
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.syncReplaceLeft)) ?? '[]')).toEqual([lastName])
    appUpdate(h)
    await expectRows(h, all)
  })

  it("the iPad's token expires before its first pull after that: the same", async () => {
    const h = await during(nameOf(f.parent), deleteParent)
    h.ck.expireTokens(h.zone)
    expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, all)
  })

  it('CloudKit refuses nothing, and a person deletes the last child before the first pull of the iPad: it stays deleted', async () => {
    const h = await threeDevices([f.parent, ...f.children])
    await turnOffSync(h.ipad.db)
    await claim(h)
    let done = false
    h.ck.onBefore(async (call) => {
      if (done || call.method !== 'modifyAtomic' || !(call.names ?? []).includes(nameOf(f.parent))) return
      done = true
      await deleteParent(h)
    })
    await upload(h)
    h.ck.onBefore(null)
    expect(done).toBe(true)
    for (let i = 0; i < 2; i++) expect((await h.phone.sync()).kind).toBe('ok')
    expect(await has(h.phone, lastName)).toBe(true)
    await h.phone.remove(last[0], String(last[1].id))
    expect((await h.phone.sync()).kind).toBe('ok')
    await expectRows(h, all.slice(0, -1), [lastName])
  })

  it('deleted between two runs of the Replace: the same', async () => {
    const h = await threeDevices([f.parent, ...f.children], 1)
    await turnOffSync(h.ipad.db)
    refuse(h, lastName)
    await claim(h)
    h.ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic') throw new Error('stopped')
    })
    await h.ipad.upload().catch(() => undefined)
    h.ck.onBefore(null)
    h.ipad.remake()
    await deleteParent(h)
    await upload(h)
    for (let i = 0; i < 2; i++) for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, all)
  })

  it('deleted right after the Replace saved the parent: all of it stays deleted', async () => {
    const h = await during(lastName, deleteParent)
    appUpdate(h)
    await expectRows(h, [], all)
  })

  it('deleted again after the Replace: all of it goes', async () => {
    const h = await during(nameOf(f.parent), deleteParent)
    for (const d of [h.ipad, h.tablet]) expect((await d.sync()).kind).toBe('ok')
    await h.tablet.remove(f.parent[0], 'P')
    expect((await h.tablet.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, [], all)
  })

  it('deleted again before the iPad hears of the first time: all of it goes, and the iPad sends no deletion of its own', async () => {
    const h = await during(nameOf(f.parent), deleteParent)
    expect((await h.tablet.sync()).kind).toBe('ok')
    await h.tablet.remove(f.parent[0], 'P')
    expect((await h.tablet.sync()).kind).toBe('ok')
    const from = h.ck.calls.length
    expect((await h.ipad.sync()).kind).toBe('ok')
    for (const n of all) expect(await has(h.ipad, n), n).toBe(false)
    expect(await h.ipad.changeLog()).toEqual([])
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual([])
    appUpdate(h)
    await expectRows(h, [], all)
  })

  it('only the refused child deleted: it stays deleted', async () => {
    const h = await during(lastName, async (x) => {
      await x.tablet.remove(last[0], String(last[1].id))
      expect((await x.tablet.sync()).kind).toBe('ok')
    })
    appUpdate(h)
    await expectRows(h, all.slice(0, -1), [lastName])
  })

  it('the child deleted by a person weeks after the Replace that left it out as it was: it stays deleted', async () => {
    const h = await threeDevices([f.parent, ...f.children])
    await turnOffSync(h.ipad.db)
    refuse(h, lastName)
    await claim(h)
    await upload(h)
    for (let i = 0; i < 2; i++) for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.sync()).kind).toBe('ok')
    await h.phone.remove(last[0], String(last[1].id))
    expect((await h.phone.sync()).kind).toBe('ok')
    expect((await h.ipad.sync()).kind).toBe('ok')
    appUpdate(h)
    await expectRows(h, all.slice(0, -1), [lastName])
  })
})
