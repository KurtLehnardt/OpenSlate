/**
 * A row that CloudKit refuses, and another device's row for the same place (docs/specs/household-sync.md 8.5, #422):
 * the refused one is on its own device only, so it must not take the place of a row that iCloud has.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

const nameOf = ([table, row]: Row) => `${table}:${String(row.id)}`
const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]
const eventMember = (id: string, of: string, member = 'm2'): Row => ['event_members', { id, event_id: of, member_id: member }]
const dinner = (id: string, extra: Record<string, unknown> = {}): Row => ['meals', { id, household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: id, ...extra }]
const flour = (id: string, quantity: string, extra: Record<string, unknown> = {}): Row => ['pantry_items', { id, household_id: 'h1', name: 'Flour', name_key: 'flour', quantity, unit: 'cup', ...extra }]
const done = (id: string, status = 'done'): Row => ['task_completions', { id, task_id: 'P', member_id: 'm2', completed_at: '2026-12-01T17:00:00.000Z', status }]
const chore: Row = ['tasks', { id: 'P', household_id: 'h1', title: 'Laundry' }]
const EARLY = { created_at: '2026-12-01T09:00:00.000Z' }
const LATER = { created_at: '2026-12-01T12:00:00.000Z' }

interface House {
  ck: FakeCloudKit
  zone: ReturnType<typeof ownerZone>
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
  all: SimDevice[]
}

async function threeDevices(seed: readonly Row[]): Promise<House> {
  const ck = new FakeCloudKit()
  const zone = ownerZone('owner')
  const { ipad, phone } = await makePair(ck, {
    seed: async (d) => {
      for (const row of seed) await d.insert(...row)
    },
  })
  // An Apple ID of its own, so that a refusal can be for one device.
  ck.share(zone, 'parent3')
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'parent3', scope: 'shared', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  return { ck, zone, ipad, phone, tablet, all: [ipad, phone, tablet] }
}

const add = async (d: SimDevice, rows: readonly Row[]) => {
  for (const row of rows) await d.insert(...row)
}
const ok = async (d: SimDevice) => expect((await d.sync()).kind, d.name).toBe('ok')
const has = async (d: SimDevice, name: string) => (await d.get(name.split(':')[0], name.split(':')[1])) !== null
const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv(KV_KEYS.syncHeldBack)) ?? '{}') as Record<string, unknown>)
const pantry = async (d: SimDevice) => (await d.all('pantry_items')).map((r) => `${r.id} ${r.quantity} ${r.unit}`)

/** CloudKit refuses every save of `name` from this device for good. */
const refuse = (h: House, d: SimDevice, name: string | RegExp) => h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: name, op: 'save', user: d.user, times: 1_000_000 })
/** The refusals end with an app update of `devices`. */
function appUpdate(h: House, ...devices: SimDevice[]) {
  h.ck.clearInjections()
  for (const d of devices) d.remake({ build: '2' })
}
async function noNetwork(h: House, d: SimDevice) {
  h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: d.user })
  expect((await d.sync()).kind).toBe('error')
}

/** Every device and the zone have `names` and none of `not`, with the same content, and nothing waits or is remembered. */
async function expectRows(h: House, names: readonly string[], not: readonly string[]) {
  await syncUntilQuiet(h.all)
  const all = [...names, ...not]
  expect(all.filter((n) => h.ck.rowNames(h.zone).includes(n)), 'the zone').toEqual(names)
  for (const d of h.all) {
    const here: string[] = []
    for (const n of all) if (await has(d, n)) here.push(n)
    expect(here, d.name).toEqual(names)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await heldBack(d), d.name).toEqual([])
    for (const key of [KV_KEYS.syncFollowedDeletions, KV_KEYS.syncReplacing, KV_KEYS.syncReplaceLeft, KV_KEYS.syncWaitingRows]) expect(await d.kv(key), `${d.name} ${key}`).toBeNull()
  }
  for (const table of new Set(all.map((n) => n.split(':')[0]))) {
    const want = await h.phone.all(table)
    for (const d of [h.ipad, h.tablet]) expect(await d.all(table), `${d.name} ${table}`).toEqual(want)
  }
}

interface Place {
  name: string
  seed: Row[]
  /** The row that the rule of 8.5 would keep, made on the iPad and refused, and what goes with it. */
  refused: Row
  itsRows: Row[]
  /** The other device's row, which iCloud accepts, and what goes with it. */
  accepted: Row
  rows: Row[]
  /** The pantry amount every device ends with. */
  amount?: string
}

const PLACES: Place[] = [
  {
    name: 'two dinners on a day',
    seed: [],
    refused: dinner('pizza', LATER),
    itsRows: [event('E1', { meal_id: 'pizza', ...LATER }), eventMember('x1', 'E1')],
    accepted: dinner('tacos'),
    rows: [event('E2', { meal_id: 'tacos' }), eventMember('x2', 'E2')],
  },
  {
    name: 'two events of one dinner',
    seed: [dinner('M')],
    refused: event('E1', { meal_id: 'M', ...LATER }),
    itsRows: [eventMember('x1', 'E1')],
    accepted: event('E2', { meal_id: 'M' }),
    rows: [eventMember('x2', 'E2')],
  },
  { name: 'one person twice on an event', seed: [event('P')], refused: eventMember('a', 'P'), itsRows: [], accepted: eventMember('b', 'P'), rows: [] },
  {
    name: 'one person twice on a chore',
    seed: [chore],
    refused: ['task_members', { id: 'a', task_id: 'P', member_id: 'm2' }],
    itsRows: [],
    accepted: ['task_members', { id: 'b', task_id: 'P', member_id: 'm2' }],
    rows: [],
  },
  { name: 'one pantry item twice', seed: [], refused: flour('a', '1', EARLY), itsRows: [], accepted: flour('b', '2'), rows: [], amount: 'b 3 cup' },
  { name: 'one chore done twice on a day', seed: [chore], refused: done('a'), itsRows: [], accepted: done('b'), rows: [] },
]

describe.each(PLACES.map((p) => [p.name, p] as const))('%s: iCloud refuses the one and has the other', (_name, p) => {
  const mine = [p.refused, ...p.itsRows].map(nameOf)
  const theirs = [p.accepted, ...p.rows].map(nameOf)
  const expectTheirs = async (h: House) => {
    await expectRows(h, theirs, mine)
    if (p.amount) for (const d of h.all) expect(await pantry(d), d.name).toEqual([p.amount])
  }

  /** The iPad's row is refused and held back. */
  async function refusedRow(): Promise<House> {
    const h = await threeDevices(p.seed)
    refuse(h, h.ipad, mine[0])
    await add(h.ipad, [p.refused, ...p.itsRows])
    await ok(h.ipad)
    expect(await heldBack(h.ipad)).toEqual([mine[0]])
    return h
  }
  const accept = async (h: House, d = h.phone) => {
    await add(d, [p.accepted, ...p.rows])
    await ok(d)
  }

  it('the refusal never ends: the one in iCloud stays on every device', async () => {
    const h = await refusedRow()
    await accept(h)
    await expectTheirs(h)
  })

  it('the refusal ends after the two met: nothing comes back', async () => {
    const h = await refusedRow()
    await accept(h)
    await ok(h.ipad)
    appUpdate(h, h.ipad)
    await expectTheirs(h)
  })

  it('the refusal ends with an app update before they meet: one stays, the same on every device', async () => {
    const h = await refusedRow()
    await accept(h)
    appUpdate(h, h.ipad)
    await expectTheirs(h)
  })

  it('the row is edited while refused, the push finds no network, and they meet before it is refused again', async () => {
    const h = await refusedRow()
    await h.ipad.update(p.refused[0], String(p.refused[1].id), {})
    await noNetwork(h, h.ipad)
    expect(await heldBack(h.ipad)).toEqual([])
    await accept(h)
    await expectTheirs(h)
  })

  it('they meet before the first refusal: the push does not delete the other', async () => {
    const h = await threeDevices(p.seed)
    refuse(h, h.ipad, mine[0])
    await accept(h)
    await add(h.ipad, [p.refused, ...p.itsRows])
    await ok(h.ipad)
    expect(h.ck.rowNames(h.zone)).toEqual(expect.arrayContaining(theirs))
    await expectTheirs(h)
  })

  it('they meet before the first refusal, and the network goes right after it', async () => {
    const h = await threeDevices(p.seed)
    await accept(h)
    await add(h.ipad, [p.refused, ...p.itsRows])
    await noNetwork(h, h.ipad)
    refuse(h, h.ipad, mine[0])
    let refusals = 0
    h.ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== h.ipad.user || refusals++ > 0) return
      h.ck.inject({ method: 'fetchChanges', code: 'networkUnavailable', user: h.ipad.user })
    })
    await h.ipad.sync()
    h.ck.onAfter(null)
    expect(h.ck.rowNames(h.zone)).toEqual(expect.arrayContaining(theirs))
    await expectTheirs(h)
  })

  it('a person deletes the refused row before the other, which they never saw, is back: the other stays', async () => {
    const h = await threeDevices(p.seed)
    await accept(h)
    await add(h.ipad, [p.refused, ...p.itsRows])
    refuse(h, h.ipad, mine[0])
    // The network goes right after the refusal, before the zone is read again.
    h.ck.onAfter((call) => {
      if (call.method === 'fetchChanges' && call.user === h.ipad.user) h.ck.inject({ method: 'fetchChanges', code: 'networkUnavailable', user: h.ipad.user })
    })
    expect((await h.ipad.sync()).kind).toBe('error')
    h.ck.onAfter(null)
    expect(await heldBack(h.ipad)).toEqual([mine[0]])
    expect(await has(h.ipad, theirs[0])).toBe(false)
    await h.ipad.remove(p.refused[0], String(p.refused[1].id))
    await expectRows(h, theirs, mine)
    if (p.amount) for (const d of h.all) expect(await pantry(d), d.name).toEqual(['b 2 cup'])
  })

  it('without a refusal the rule of 8.5 decides as before', async () => {
    const h = await threeDevices(p.seed)
    await accept(h)
    await add(h.ipad, [p.refused, ...p.itsRows])
    await expectRows(h, mine, theirs)
  })
})

describe('a pantry item CloudKit refused', () => {
  const A = 'pantry_items:a'
  const both = async (h: House, want: string) => {
    await expectRows(h, ['pantry_items:b'], [A])
    for (const d of h.all) expect(await pantry(d), d.name).toEqual([want])
  }

  /** The iPad's 1 cup took the phone's 2, and neither the merged item nor the deletion went. */
  async function merged(): Promise<House> {
    const h = await threeDevices([])
    await add(h.phone, [flour('b', '2')])
    await ok(h.phone)
    await add(h.ipad, [flour('a', '1', EARLY)])
    await noNetwork(h, h.ipad)
    expect(await pantry(h.ipad)).toEqual(['a 3 cup'])
    refuse(h, h.ipad, A)
    return h
  }

  it('merged before the refusal, and the person changes the amount meanwhile: that amount stays', async () => {
    const h = await merged()
    await h.ipad.update('pantry_items', 'a', { quantity: '5' })
    await both(h, 'b 5 cup')
  })

  it('merged before the refusal, and the phone changes the amount meanwhile: that amount stays, not added to again', async () => {
    const h = await merged()
    h.phone.tick(60_000)
    await h.phone.update('pantry_items', 'b', { quantity: '7' })
    await ok(h.phone)
    await both(h, 'b 7 cup')
  })

  it('it had merged two items: the older one stays, with all three amounts', async () => {
    const h = await threeDevices([])
    await add(h.phone, [flour('b', '2')])
    await ok(h.phone)
    await add(h.ipad, [flour('a', '1', EARLY)])
    await noNetwork(h, h.ipad)
    // The tablet, which has b, renames it and adds another flour.
    await ok(h.tablet)
    await h.tablet.update('pantry_items', 'b', { name: 'Rye', name_key: 'rye' })
    await add(h.tablet, [flour('c', '4')])
    await ok(h.tablet)
    await noNetwork(h, h.ipad)
    expect(await pantry(h.ipad)).toEqual(['a 7 cup'])
    refuse(h, h.ipad, A)
    await expectRows(h, ['pantry_items:b'], [A, 'pantry_items:c'])
    for (const d of h.all) expect((await d.all('pantry_items')).reduce((n, r) => n + Number(r.quantity), 0), d.name).toBe(7)
  })

  it('refused, then met: the other keeps its name, and takes the earlier date, the staple mark and both amounts', async () => {
    const h = await threeDevices([])
    refuse(h, h.ipad, A)
    await add(h.ipad, [flour('a', '1', { ...EARLY, name: 'flour', expires_on: '2026-12-20', is_staple: 1 })])
    await ok(h.ipad)
    await add(h.phone, [flour('b', '2', { expires_on: '2026-12-24' })])
    await ok(h.phone)
    await both(h, 'b 3 cup')
    for (const d of h.all) expect(await d.get('pantry_items', 'b'), d.name).toMatchObject({ name: 'Flour', expires_on: '2026-12-20', is_staple: 1 })
  })

  it('the merged item is refused as well: the amount is on the iPad until iCloud takes it, and counts once', async () => {
    const h = await threeDevices([])
    refuse(h, h.ipad, /^pantry_items:/)
    await add(h.ipad, [flour('a', '1', EARLY)])
    await ok(h.ipad)
    await add(h.phone, [flour('b', '2')])
    await syncUntilQuiet(h.all, 4)
    expect(await pantry(h.ipad)).toEqual(['b 3 cup'])
    expect(await pantry(h.phone)).toEqual(['b 2 cup'])
    appUpdate(h, h.ipad)
    await both(h, 'b 3 cup')
  })
})

describe.each(PLACES.map((p) => [p.name, p] as const))('%s: two devices each hold a refused one', (_name, p) => {
  const mine = [p.refused, ...p.itsRows].map(nameOf)
  const theirs = [p.accepted, ...p.rows].map(nameOf)

  async function twoRefused(): Promise<House> {
    const h = await threeDevices(p.seed)
    refuse(h, h.ipad, mine[0])
    refuse(h, h.tablet, theirs[0])
    await add(h.ipad, [p.refused, ...p.itsRows])
    await add(h.tablet, [p.accepted, ...p.rows])
    await syncUntilQuiet(h.all, 4)
    // Each keeps its own, and nothing is deleted.
    expect(await has(h.ipad, mine[0])).toBe(true)
    expect(await has(h.tablet, theirs[0])).toBe(true)
    return h
  }

  it('the iPad\'s refusal ends: its row is on every device', async () => {
    const h = await twoRefused()
    h.ck.clearInjections()
    refuse(h, h.tablet, theirs[0])
    h.ipad.remake({ build: '2' })
    await expectRows(h, mine, theirs)
  })

  it('the tablet\'s refusal ends: its row is on every device', async () => {
    const h = await twoRefused()
    h.ck.clearInjections()
    refuse(h, h.ipad, mine[0])
    h.tablet.remake({ build: '2' })
    await expectRows(h, theirs, mine)
    if (p.amount) for (const d of h.all) expect(await pantry(d), d.name).toEqual([p.amount])
  })

  it.each([[0], [1]])('both refusals end at once, and the pushes cross (order %i): the same one on every device', async (order) => {
    const h = await twoRefused()
    appUpdate(h, h.ipad, h.tablet)
    const [first, second] = order === 0 ? [h.ipad, h.tablet] : [h.tablet, h.ipad]
    let nested = false
    h.ck.onBefore(async (call) => {
      if (nested || call.method !== 'modifyAtomic' || call.user !== first.user) return
      nested = true
      await ok(second)
    })
    await ok(first)
    h.ck.onBefore(null)
    expect(nested).toBe(true)
    await syncUntilQuiet(h.all)
    const stays = (await has(h.phone, mine[0])) ? mine : theirs
    await expectRows(h, stays, stays === mine ? theirs : mine)
    if (p.amount) for (const d of h.all) expect((await pantry(d)).map((x) => x.slice(2)), d.name).toEqual(['3 cup'])
  })
})

describe.each(PLACES.map((p) => [p.name, p] as const))('%s: only the latest change of a row in iCloud is refused', (_name, p) => {
  it('it does not lose for that: the rule of 8.5 decides', async () => {
    const h = await threeDevices(p.seed)
    const mine = [p.refused, ...p.itsRows].map(nameOf)
    const theirs = [p.accepted, ...p.rows].map(nameOf)
    await add(h.ipad, [p.refused, ...p.itsRows])
    await ok(h.ipad)
    refuse(h, h.ipad, mine[0])
    await h.ipad.update(p.refused[0], String(p.refused[1].id), {})
    await ok(h.ipad)
    expect(await heldBack(h.ipad)).toEqual([mine[0]])
    // Saved by a device that had not heard of the iPad's row; the iPad is the one that finds the two.
    putRow(h.ck, h.zone, p.accepted[0], await h.phone.fullRow(...p.accepted), `${h.phone.iso()}|elsewhere`)
    const from = h.ck.calls.length
    await ok(h.ipad)
    // Decided at once, without another fetch. (A pantry item is merged, so its change is tried and refused again first.)
    expect(h.ck.calls.slice(from).filter((c) => c.method === 'fetchChanges' && c.user === h.ipad.user)).toHaveLength(p.amount ? 2 : 1)
    expect(await has(h.ipad, mine[0])).toBe(true)
    expect(await has(h.ipad, theirs[0])).toBe(false)
    expect(h.ck.rowNames(h.zone)).toContain(mine[0])
  })
})

describe.each(PLACES.map((p) => [p.name, p] as const))('%s: during a Replace', (_name, p) => {
  const mine = [p.refused, ...p.itsRows].map(nameOf)
  const theirs = [p.accepted, ...p.rows].map(nameOf)
  const expectTheirs = async (h: House) => {
    await expectRows(h, theirs, mine)
    if (p.amount) for (const d of h.all) expect(await pantry(d), d.name).toEqual([p.amount])
  }
  /** Runs `op` once, before request `at` of the iPad's Replace, and syncs `then` after each of its requests. */
  async function replaceWith(h: House, at: number, op: () => Promise<void>, then: readonly SimDevice[] = []) {
    expect((await h.ipad.engine.replace(h.zone)).kind).toBe('uploading')
    let n = 0
    let nested = false
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      if (++n === at) await op()
      for (const d of then) {
        d.tick()
        await ok(d)
      }
      nested = false
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    h.ck.onAfter(null)
    expect(n).toBeGreaterThanOrEqual(at)
  }

  it.each([[false], [true]])('the phone holds a refused one, and the iPad replaces the household with the other (the phone syncs meanwhile: %s)', async (meanwhile) => {
    const h = await threeDevices(p.seed)
    refuse(h, h.phone, mine[0])
    await add(h.phone, [p.refused, ...p.itsRows])
    await ok(h.phone)
    await turnOffSync(h.ipad.db)
    await add(h.ipad, [p.accepted, ...p.rows])
    h.ipad.remake({ batchSize: 1 })
    await replaceWith(h, 1, async () => undefined, meanwhile ? [h.phone, h.tablet] : [])
    await expectTheirs(h)
  })

  it.each([
    ['never ends', false],
    ['ends after the Replace', true],
  ])('CloudKit refuses the iPad\'s from its Replace, during which the tablet adds the other; the refusal %s', async (_when, ends) => {
    const h = await threeDevices(p.seed)
    await turnOffSync(h.ipad.db)
    await add(h.ipad, [p.refused, ...p.itsRows])
    refuse(h, h.ipad, mine[0])
    await replaceWith(h, 1, async () => {
      await add(h.tablet, [p.accepted, ...p.rows])
      await ok(h.tablet)
    })
    expect(await h.ipad.kv(KV_KEYS.syncReplaceLeft)).toContain(mine[0])
    if (ends) appUpdate(h, h.ipad)
    await expectTheirs(h)
  })

  it('the phone\'s had won before it was refused, and a Replace runs when that is found: the other stays', async () => {
    const h = await threeDevices(p.seed)
    await add(h.tablet, [p.accepted, ...p.rows])
    await ok(h.tablet)
    await ok(h.ipad)
    await add(h.phone, [p.refused, ...p.itsRows])
    await noNetwork(h, h.phone)
    refuse(h, h.phone, mine[0])
    await turnOffSync(h.ipad.db)
    h.ipad.remake({ batchSize: 1 })
    await replaceWith(h, 1, async () => undefined, [h.phone])
    await expectTheirs(h)
  })
})

describe('a new dinner that waits for a refused change of another (8.1 step 3)', () => {
  const MON = dinner('mon', { date: '2026-12-07' })
  async function waiting(): Promise<House> {
    const h = await threeDevices([MON])
    refuse(h, h.ipad, 'meals:mon')
    await h.ipad.update('meals', 'mon', { title: 'soup' })
    await add(h.ipad, [dinner('pizza', LATER)])
    return h
  }
  const onAll = async (h: House, name: string) => {
    expect(h.ck.rowNames(h.zone)).toContain(name)
    for (const d of h.all) expect(await has(d, name), d.name).toBe(true)
  }

  it('found by a push before the other arrives: the other stays, before and after the refusal ends', async () => {
    const h = await waiting()
    await ok(h.ipad)
    expect(JSON.parse((await h.ipad.kv(KV_KEYS.syncWaitingRows))!)).toEqual(['meals:pizza'])
    await add(h.phone, [dinner('tacos')])
    await syncUntilQuiet(h.all, 4)
    await onAll(h, 'meals:tacos')
    appUpdate(h, h.ipad)
    await expectRows(h, ['meals:mon', 'meals:tacos'], ['meals:pizza'])
    expect(await h.ipad.kv(KV_KEYS.syncWaitingRows)).toBeNull()
  })

  it('the other is there first: it is not deleted', async () => {
    const h = await waiting()
    await add(h.phone, [dinner('tacos')])
    await ok(h.phone)
    await syncUntilQuiet(h.all, 4)
    await onAll(h, 'meals:tacos')
    appUpdate(h, h.ipad)
    await expectRows(h, ['meals:mon', 'meals:tacos'], ['meals:pizza'])
  })
})

it('a new dinner that waits only for a Replace: the rule of 8.5 decides, since it can go afterwards', async () => {
  const old = [dinner('M'), event('E', { meal_id: 'M' }), eventMember('x', 'E')]
  const h = await threeDevices(old)
  await turnOffSync(h.ipad.db)
  // Deleted by a device that did not know its member. The tablet then deletes the dinner, whose deletion waits for the
  // Replace with the member's (8.4, #407), and so does a new dinner.
  h.ck.remove(h.zone, 'events:E')
  await h.tablet.remove('meals', 'M')
  await noNetwork(h, h.tablet)
  expect((await h.ipad.engine.replace(h.zone)).kind).toBe('uploading')
  await add(h.tablet, [dinner('pizza', LATER)])
  await ok(h.tablet)
  expect(h.ck.rowNames(h.zone)).not.toContain('meals:pizza')
  expect(await h.tablet.kv(KV_KEYS.syncWaitingRows)).toBeNull()
  expect((await h.ipad.upload()).kind).toBe('uploaded')
  const tacos = { ...(await h.phone.fullRow(...dinner('tacos', { date: '2026-12-09' }))), date: '2026-12-02' }
  putRow(h.ck, h.zone, 'meals', tacos, '2026-12-03T10:00:00.000Z|elsewhere')
  await expectRows(h, ['meals:pizza'], ['meals:tacos', ...old.map(nameOf)])
})

it('the other row is deleted in iCloud before the refusal is found, and only a full fetch shows it: the push ends, and the refused row stays here', async () => {
  const h = await threeDevices([])
  await add(h.phone, [dinner('tacos')])
  await ok(h.phone)
  await add(h.ipad, [dinner('pizza', LATER)])
  await noNetwork(h, h.ipad)
  refuse(h, h.ipad, 'meals:pizza')
  await h.phone.remove('meals', 'tacos')
  await ok(h.phone)
  h.ck.expireTokens(h.zone)
  const from = h.ck.calls.length
  await ok(h.ipad)
  await ok(h.ipad)
  expect(h.ck.calls.length - from).toBeLessThan(20)
  expect(await has(h.ipad, 'meals:pizza')).toBe(true)
  expect((await h.ipad.changeLog()).filter((e) => e.op === 'D')).toEqual([])
  appUpdate(h, h.ipad)
  await expectRows(h, ['meals:pizza'], ['meals:tacos'])
})

it('a damaged list of waiting rows is ignored', async () => {
  const h = await threeDevices([])
  await h.ipad.db.run('INSERT INTO kv (key, value) VALUES (?, ?)', [KV_KEYS.syncWaitingRows, '{"a":1}'])
  await add(h.phone, [dinner('tacos')])
  await expectRows(h, ['meals:tacos'], [])
})

describe('a refused row that is in iCloud after all', () => {
  /** iCloud has the row under a version made elsewhere, and another device's row for the same place. */
  const plant = async (h: House, rows: readonly Row[]) => {
    for (const row of rows) putRow(h.ck, h.zone, row[0], await h.phone.fullRow(...row), '2026-12-03T10:00:00.000Z|elsewhere')
  }

  it('an earlier save of it went, and only its answer was lost: the rule of 8.5 decides', async () => {
    const h = await threeDevices([])
    await add(h.ipad, [dinner('pizza', LATER)])
    h.ck.onAfter((call) => {
      if (call.user === h.ipad.user && call.method === 'modifyAtomic') throw new Error('simulated crash before the acknowledgement')
    })
    await h.ipad.sync().catch(() => undefined)
    h.ck.onAfter(null)
    expect(h.ck.rowNames(h.zone)).toContain('meals:pizza')
    await plant(h, [dinner('tacos')])
    refuse(h, h.ipad, 'meals:pizza')
    await h.ipad.update('meals', 'pizza', { title: 'calzone' })
    await syncUntilQuiet(h.all, 4)
    for (const d of h.all) expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['pizza'])
    appUpdate(h, h.ipad)
    await expectRows(h, ['meals:pizza'], ['meals:tacos'])
  })

  it.each([
    ['is applied with the other row', false],
    ['waits in quarantine here', true],
  ])('its version in iCloud %s: the rule of 8.5 decides, as on the other devices', async (_how, stricter) => {
    const h = await threeDevices([chore])
    refuse(h, h.ipad, 'task_completions:a')
    await add(h.ipad, [done('a')])
    await ok(h.ipad)
    if (stricter) h.ipad.remake({ extraValidate: (table, row) => (table === 'task_completions' && row.id === 'a' ? 'stricter' : null) })
    await plant(h, [done('a'), done('b')])
    await ok(h.ipad)
    expect((await h.ipad.all('task_completions')).map((r) => r.id)).toEqual(['a'])
    h.ck.clearInjections()
    h.ipad.remake({ build: '2', extraValidate: undefined })
    await expectRows(h, ['task_completions:a'], ['task_completions:b'])
  })
})

/** The same with chance: rows for a few places on three devices, some refused, syncs that fail, app updates. */
describe('refusals at random', () => {
  const [from, to] = (process.env.SYNC_REFUSED_SEEDS ?? '1-40').split('-').map(Number)
  const seeds = Array.from({ length: to - from + 1 }, (_, i) => from + i)

  it.each(seeds)('seed %i: a place that a row in iCloud took is never empty, and all devices end the same', async (seed) => {
    let state = seed * 2654435761
    const next = () => {
      state = (state + 0x6d2b79f5) | 0
      let x = Math.imul(state ^ (state >>> 15), 1 | state)
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296
    }
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]
    const h = await threeDevices([event('P'), chore, dinner('M', { date: '2026-12-30' })])
    /** The places, with a row for each made by `id`. */
    const places: ((id: string) => Row)[] = [
      (id) => dinner(id),
      (id) => dinner(id, { date: '2026-12-03' }),
      (id) => event(id, { meal_id: 'M' }),
      (id) => eventMember(id, 'P'),
      (id) => ['task_members', { id, task_id: 'P', member_id: 'm2' }],
      (id) => done(id, next() < 0.5 ? 'done' : 'skipped'),
      (id) => flour(id, '1'),
    ]
    const made = places.map(() => new Map<SimDevice, string>())
    const refusedOn = new Map<SimDevice, Set<string>>(h.all.map((d) => [d, new Set()]))
    const everInCloud = new Set<string>()
    h.ck.onAfter((call) => {
      if (call.method === 'modifyAtomic') for (const n of h.ck.rowNames(h.zone)) everInCloud.add(n)
    })
    const injectAll = () => {
      h.ck.clearInjections()
      for (const [d, names] of refusedOn) for (const n of names) refuse(h, d, n)
    }
    const sync = async (d: SimDevice) => {
      const r = await d.sync()
      expect(['ok', 'error']).toContain(r.kind)
    }
    let n = 0
    for (let i = 0; i < 60; i++) {
      const d = pick(h.all)
      const roll = next()
      if (roll < 0.35) {
        const p = Math.floor(next() * places.length)
        // Two pantry items at most: three merged apart can count twice (8.5, accepted).
        if (made[p].has(d) || (p === 6 && made[p].size === 2)) continue
        const row = places[p](`${pick(['a', 'k', 'z'])}${n++}`)
        // Only where the person sees the place empty, as in the app.
        const cols = p < 2 ? ['date'] : p === 2 ? ['meal_id'] : p === 3 ? ['event_id'] : p === 6 ? ['name_key'] : ['task_id']
        if (await d.db.get(`SELECT 1 AS x FROM "${row[0]}" WHERE ${cols[0]} = ?`, [row[1][cols[0]] as string])) continue
        await d.insert(...row)
        made[p].set(d, nameOf(row))
        if (next() < 0.45) refusedOn.get(d)!.add(nameOf(row))
        injectAll()
      } else if (roll < 0.42) {
        // Not the pantry item: of two concurrent versions of one row the later wins whole, a merged amount included (8.3).
        const mine = made.slice(0, 6).flatMap((m) => m.get(d) ?? [])
        const name = mine.length > 0 ? pick(mine) : null
        if (name && (await has(d, name))) await d.update(name.split(':')[0], name.split(':')[1], {})
      } else if (roll < 0.47) {
        refusedOn.get(d)!.clear()
        injectAll()
        d.remake({ build: `${i + 2}` })
      } else if (roll < 0.52) h.ck.expireTokens(h.zone)
      else {
        if (next() < 0.2) h.ck.inject({ method: pick(['modifyAtomic', 'fetchChanges'] as const), code: 'networkUnavailable', user: d.user })
        await sync(d)
      }
      d.tick(Math.floor(next() * 4000))
    }
    injectAll()
    for (let round = 0; round < 8; round++) for (const d of h.all) await ok(d)

    /** The rows of a place that are left in the zone, and on each device. */
    const check = async (ended: boolean) => {
      for (const m of made) {
        const names = [...m.values()]
        const zone = names.filter((x) => h.ck.rowNames(h.zone).includes(x))
        if (names.some((x) => everInCloud.has(x)) || (ended && names.length > 0)) {
          expect(zone, `${names.join(', ')} in the zone`).toHaveLength(1)
          for (const d of h.all) {
            const here: string[] = []
            for (const x of names) if (await has(d, x)) here.push(x)
            expect(here, d.name).toEqual(zone)
          }
        } else for (const [d, x] of m) expect(await has(d, x), `${x} on ${d.name}`).toBe(true)
      }
    }
    await check(false)
    for (const names of refusedOn.values()) names.clear()
    injectAll()
    for (const d of h.all) d.remake({ build: 'last' })
    await syncUntilQuiet(h.all)
    await check(true)
    const pantryRows = made[6].size
    for (const d of h.all) {
      expect(await d.changeLog(), d.name).toEqual([])
      expect((await d.all('pantry_items')).map((r) => r.quantity), d.name).toEqual(pantryRows > 0 ? [String(pantryRows)] : [])
    }
  })
})
