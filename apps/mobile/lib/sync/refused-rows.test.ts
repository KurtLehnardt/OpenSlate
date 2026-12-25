/**
 * A row that CloudKit refuses, and another device's row for the same place (docs/specs/household-sync.md 8.5, #422):
 * the refused one is on its own device only, so it must not take the place of a row that iCloud has.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'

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
const refuse = (h: House, d: SimDevice, name: string) => h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: name, op: 'save', user: d.user, times: 1_000_000 })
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
    for (const key of [KV_KEYS.syncFollowedDeletions, KV_KEYS.syncReplacing, KV_KEYS.syncReplaceLeft]) expect(await d.kv(key), `${d.name} ${key}`).toBeNull()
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

  it('without a refusal the rule of 8.5 decides as before', async () => {
    const h = await threeDevices(p.seed)
    await accept(h)
    await add(h.ipad, [p.refused, ...p.itsRows])
    await expectRows(h, mine, theirs)
  })
})
