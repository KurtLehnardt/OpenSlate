/**
 * Deletions that only followed from a parent's (docs/specs/household-sync.md 8.4, #407): the cascade
 * of a received deletion logs one for each child the deleting device did not know, which then waits
 * to be sent like one a person made. A Replace on another device that brings the parent back brings
 * the child back too, whatever that waiting deletion says; a child a person here removed stays removed.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FRESH_FETCH_MS } from './engine'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

interface Case {
  /** The parent chain, for the test's name. */
  name: string
  parent: Row
  /** What the phone has not heard of when it deletes the parent, each after what it references. */
  children: Row[]
}

const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]

const CASES: Case[] = [
  { name: 'a chore and its assignment', parent: ['tasks', { id: 'P', household_id: 'h1', title: 'Laundry' }], children: [['task_members', { id: 'x', task_id: 'P', member_id: 'm2' }]] },
  { name: 'an event and its member', parent: event('P'), children: [['event_members', { id: 'x', event_id: 'P', member_id: 'm2' }]] },
  { name: 'a list and its item', parent: ['lists', { id: 'P', household_id: 'h1', name: 'Hardware' }], children: [['list_items', { id: 'x', list_id: 'P', text: 'Nails' }]] },
  {
    name: "a meal, its event and that event's member",
    parent: ['meals', { id: 'P', household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: 'Soup' }],
    children: [event('E', { meal_id: 'P' }), ['event_members', { id: 'x', event_id: 'E', member_id: 'm2' }]],
  },
  {
    name: "a series, an occurrence of it and that occurrence's member",
    parent: event('P', { recurrence_rule: 'FREQ=WEEKLY' }),
    children: [
      event('O', { start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'P', original_start: '2026-12-09T17:00:00' }),
      ['event_members', { id: 'x', event_id: 'O', member_id: 'm2' }],
    ],
  },
]

const nameOf = ([table, row]: Row) => `${table}:${String(row.id)}`

/**
 * The phone deletes the parent. While its request is in flight, the tablet, which has not heard of that, adds
 * the children, and the iPad pulls them and turns sync off. So the zone has the children without their parent,
 * and the tablet has all of it until its next pull. `replace` is the iPad's Replace, whole. Without
 * `phoneDeletes`, the same with the parent still there. With `strict`, the tablet runs a build that refuses the
 * row x, so the iPad adds the children; `then` runs on the tablet after that, still before the deletion lands.
 */
async function household(c: Case, opts: { ipadBatch?: number; phoneDeletes?: boolean; strict?: boolean; then?: (h: { ck: FakeCloudKit; tablet: SimDevice }) => Promise<void> } = {}) {
  const ck = new FakeCloudKit()
  const zone = ownerZone('owner')
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine: opts.ipadBatch ? { batchSize: opts.ipadBatch } : {} },
    seed: async (d) => {
      await d.insert(...c.parent)
      if (c.parent[0] === 'tasks') await d.insert('task_completions', { id: 'done', task_id: 'P', member_id: 'm1', completed_at: '2026-11-30T17:00:00.000Z' })
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  if (opts.strict) tablet.remake({ build: '2', extraValidate: (_table, row) => (row.id === 'x' ? 'stricter' : null) })
  const addChildren = async () => {
    const [adder, other] = opts.strict ? [ipad, tablet] : [tablet, ipad]
    for (const row of c.children) await adder.insert(...row)
    expect((await adder.sync()).kind).toBe('ok')
    expect((await other.sync()).kind).toBe('ok')
    await turnOffSync(ipad.db)
    await opts.then?.({ ck, tablet })
  }
  if (opts.phoneDeletes === false) await addChildren()
  else {
    await phone.remove(c.parent[0], 'P')
    let added = false
    ck.onBefore(async (call) => {
      if (added || call.method !== 'modifyAtomic') return
      added = true
      await addChildren()
    })
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(c.children.map(nameOf)))
    expect(ck.rowNames(zone)).not.toContain(nameOf(c.parent))
  }
  const claim = async () => expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
  const upload = async () => expect((await ipad.upload()).kind).toBe('uploaded')
  return {
    ck,
    zone,
    ipad,
    phone,
    tablet,
    claim,
    upload,
    replace: async () => {
      await claim()
      await upload()
    },
    parent: nameOf(c.parent),
    children: c.children.map(nameOf),
    deleteParent: async (d: SimDevice) => {
      await d.remove(c.parent[0], 'P')
      expect((await d.sync()).kind).toBe('ok')
    },
    /** The next `times` requests of the owner's devices that change the zone fail: no network. */
    noPush: (times = 1) => ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner', times }),
  }
}

type Household = Awaited<ReturnType<typeof household>>

const pendingDeletions = async (d: SimDevice) => (await d.changeLog()).filter((e) => e.op === 'D').map((e) => `${e.table_name}:${e.row_id}`)

async function has(d: SimDevice, name: string): Promise<boolean> {
  const [table, id] = name.split(':')
  return (await d.get(table, id)) !== null
}

/** Every device and the zone have exactly those of the parent and children in `names`, and nothing waits. */
async function expectEverywhere(h: Household, names: readonly string[], devices: readonly SimDevice[] = [h.ipad, h.phone, h.tablet]) {
  await syncUntilQuiet(devices)
  const all = [h.parent, ...h.children]
  const want = all.filter((n) => names.includes(n))
  expect(all.filter((n) => h.ck.rowNames(h.zone).includes(n)), 'the zone').toEqual(want)
  for (const d of devices) {
    const here: string[] = []
    for (const n of all) if (await has(d, n)) here.push(n)
    expect(here, d.name).toEqual(want)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.kv(KV_KEYS.syncFollowedDeletions), d.name).toBeNull()
    expect(await d.kv(KV_KEYS.syncReplacing), d.name).toBeNull()
  }
}

describe.each(CASES.map((c) => [c.name, c] as const))('%s: the parent deleted on the phone, which has not heard of the rest', (_name, c) => {
  /** The tablet pulls the parent's deletion; the deletions of the children it logs are not sent. */
  async function waiting(h: Household) {
    h.noPush()
    expect((await h.tablet.sync()).kind).toBe('error')
    expect([...new Set(await pendingDeletions(h.tablet))].sort()).toEqual([...h.children].sort())
    expect(await has(h.tablet, h.parent)).toBe(false)
  }

  it('without a Replace, the tablet deletes the children from iCloud, as before (8.4)', async () => {
    const h = await household(c)
    await waiting(h)
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(await h.tablet.kv(KV_KEYS.syncReplacing)).toBeNull()
    for (const n of [h.parent, ...h.children]) expect(h.ck.rowNames(h.zone)).not.toContain(n)
    await expectEverywhere(h, [], [h.phone, h.tablet])
  })

  it("the tablet's push fails, then the iPad's Replace brings all of it back: all of it stays", async () => {
    const h = await household(c)
    await waiting(h)
    await h.replace()
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('the app is stopped between the pull and the push, and starts again after the Replace', async () => {
    const h = await household(c)
    h.ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic') throw new Error('stopped')
    })
    await h.tablet.sync().catch(() => undefined)
    h.ck.onBefore(null)
    h.tablet.remake()
    expect((await pendingDeletions(h.tablet)).sort()).toEqual([...h.children].sort())
    await h.replace()
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('several pulls, each with changes, before the push goes through', async () => {
    const h = await household(c)
    await waiting(h)
    for (let i = 0; i < 3; i++) {
      const list = (await h.tablet.get('lists', 'l1'))!
      const at = h.tablet.tick()
      putRow(h.ck, h.zone, 'lists', { ...list, name: `Groceries ${i}`, updated_at: at }, `${at}|elsewhere`)
      h.noPush()
      expect((await h.tablet.sync()).kind).toBe('error')
      expect((await h.tablet.get('lists', 'l1'))?.name).toBe(`Groceries ${i}`)
      expect((await pendingDeletions(h.tablet)).sort()).toEqual([...h.children].sort())
    }
    await h.replace()
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('a full fetch (an expired token) brings the restored rows', async () => {
    const h = await household(c)
    await waiting(h)
    await h.replace()
    h.ck.expireTokens(h.zone)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it("the Replace, claimed before the tablet's sync, saves the rows while the tablet's push is in flight", async () => {
    const h = await household(c)
    await waiting(h)
    await h.claim()
    // Something of the tablet's own to send, so that a request is in flight.
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    const from = h.ck.calls.length
    let landed = false
    h.ck.onBefore(async (call) => {
      if (landed || call.method !== 'modifyAtomic') return
      landed = true
      await h.upload()
    })
    await h.tablet.sync()
    h.ck.onBefore(null)
    expect(landed).toBe(true)
    // The tablet's request, and no other, was in flight; it carried its own edit and none of those deletions.
    const carried = h.ck.calls.slice(from).filter((call) => call.method === 'modifyAtomic').flatMap((call) => (call.names ?? []).filter((n) => !(call.saves ?? []).includes(n)))
    for (const n of h.children) expect(carried).not.toContain(n)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('the tablet syncs after each request of a Replace that saves one row at a time', async () => {
    const h = await household(c, { ipadBatch: 1 })
    await waiting(h)
    await h.claim()
    let nested = false
    let syncs = 0
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      syncs++
      h.tablet.tick()
      await h.tablet.sync()
      nested = false
    })
    await h.upload()
    h.ck.onAfter(null)
    expect(syncs).toBeGreaterThan(5)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('the parent is deleted again after the Replace, by the phone, which knows the children now: all of it goes', async () => {
    const h = await household(c)
    await waiting(h)
    await h.replace()
    expect((await h.phone.sync()).kind).toBe('ok')
    await h.deleteParent(h.phone)
    await expectEverywhere(h, [])
  })

  it('the parent is deleted again after the Replace, and the tablet hears of both in turn: all of it goes', async () => {
    const h = await household(c)
    await waiting(h)
    await h.replace()
    h.noPush()
    await h.tablet.sync()
    h.ck.clearInjections()
    expect(await has(h.tablet, h.parent)).toBe(true)
    expect((await h.phone.sync()).kind).toBe('ok')
    await h.deleteParent(h.phone)
    await expectEverywhere(h, [])
  })

  it('a device that joins after the Replace, before the tablet syncs again, keeps all of it', async () => {
    const h = await household(c)
    await waiting(h)
    await h.replace()
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    expect((await fresh.engine.join(h.zone)).kind).toBe('joined')
    await expectEverywhere(h, [h.parent, ...h.children], [h.tablet, fresh, h.ipad, h.phone])
  })

  it('a device that joins while the zone has the children without their parent logs their deletions too: the Replace still brings all of it back', async () => {
    const h = await household(c)
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    expect((await fresh.engine.join(h.zone)).kind).toBe('joined')
    expect((await pendingDeletions(fresh)).sort()).toEqual([...h.children].sort())
    await h.replace()
    await expectEverywhere(h, [h.parent, ...h.children], [fresh, h.tablet, h.ipad, h.phone])
  })

  it('the row CloudKit refuses from the Replace is left as it was in iCloud: the tablet reads the whole zone after it, and keeps the row', async () => {
    const h = await household(c)
    await waiting(h)
    const last = h.children[h.children.length - 1]
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: last, op: 'save', user: 'owner', times: 1_000_000 })
    await h.replace()
    h.ck.clearInjections()
    expect(h.ck.rowNames(h.zone)).toContain(last)
    await h.tablet.sync()
    await h.tablet.sync()
    expect(await has(h.tablet, last)).toBe(true)
    // The iPad sends what it held back again under a new build.
    h.ipad.remake({ build: '2' })
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  describe('a person on the tablet', () => {
    const last = nameOf(c.children[c.children.length - 1])
    const removeLast = (d: SimDevice) => d.remove(c.children[c.children.length - 1][0], 'x')

    it("removed the child before the parent's deletion arrived: the Replace brings the parent back, and the child stays removed", async () => {
      const h = await household(c)
      await removeLast(h.tablet)
      await waiting(h)
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children].filter((n) => n !== last))
    })

    it('removed the child, and nobody deleted the parent: the child stays removed after the Replace', async () => {
      const h = await household(c, { phoneDeletes: false })
      await removeLast(h.tablet)
      h.noPush()
      expect((await h.tablet.sync()).kind).toBe('error')
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children].filter((n) => n !== last))
    })

    it('deleted the parent as well, before the deletion on the phone arrived: the Replace brings all of it back', async () => {
      const h = await household(c)
      await h.tablet.remove(c.parent[0], 'P')
      await waiting(h)
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children])
    })

    it('deleted the parent, and nobody else did: their deletion stands after the Replace', async () => {
      const h = await household(c, { phoneDeletes: false })
      await h.tablet.remove(c.parent[0], 'P')
      h.noPush()
      expect((await h.tablet.sync()).kind).toBe('error')
      await h.replace()
      await expectEverywhere(h, [])
    })

    it('removed the child, did something else, then deleted the parent as well: the child stays removed', async () => {
      const h = await household(c)
      await removeLast(h.tablet)
      await h.tablet.update('lists', 'l1', { name: 'Shops' })
      await h.tablet.remove(c.parent[0], 'P')
      await waiting(h)
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children].filter((n) => n !== last))
    })

    it('removed a row of another parent, then deleted this parent as well: that row stays removed, and the rest comes back', async () => {
      const h = await household(c)
      await h.tablet.remove('list_items', 'li1')
      await h.tablet.remove(c.parent[0], 'P')
      h.noPush()
      expect((await h.tablet.sync()).kind).toBe('error')
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children])
      expect(h.ck.rowNames(h.zone)).not.toContain('list_items:li1')
      for (const d of [h.ipad, h.phone, h.tablet]) expect(await d.get('list_items', 'li1')).toBeNull()
    })

    it('removed the child and deleted its parent right after: the log cannot tell, so the child comes back with the parent', async () => {
      const h = await household(c)
      await removeLast(h.tablet)
      await h.tablet.remove(c.parent[0], 'P')
      await waiting(h)
      await h.replace()
      await expectEverywhere(h, [h.parent, ...h.children])
    })
  })

  it('the tablet holds the child in quarantine (a stricter build), and a person there deleted the parent too: the child keeps its record in iCloud', async () => {
    const last = nameOf(c.children[c.children.length - 1])
    const h = await household(c, {
      strict: true,
      then: async ({ ck, tablet }) => {
        expect((await tablet.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([[last, 'invalid']])
        await tablet.remove(c.parent[0], 'P')
        ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
        expect((await tablet.sync()).kind).toBe('error')
        expect(await pendingDeletions(tablet)).toEqual(expect.arrayContaining([last, nameOf(c.parent)]))
      },
    })
    await waiting(h)
    await h.replace()
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(h.ck.rowNames(h.zone)).toEqual(expect.arrayContaining([h.parent, ...h.children]))
    h.tablet.remake({ build: '3', extraValidate: undefined })
    await expectEverywhere(h, [h.parent, ...h.children])
  })
})

interface Both {
  name: string
  rows: Row[]
  /** What the person on the tablet deletes, one after the other. */
  deletes: Row[]
  /** The records the phone deletes, which knows no other row that goes with them, in the order they reach iCloud. */
  phone: string[]
}

const chore = (id: string): Row => ['tasks', { id, household_id: 'h1', title: id }]
const meal: Row = ['meals', { id: 'M', household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: 'Soup' }]
const series = event('S', { recurrence_rule: 'FREQ=WEEKLY' })
const occurrence = (id: string, day: string): Row => event(id, { start_time: `${day}T18:00:00`, recurrence_parent_id: 'S', original_start: `${day}T17:00:00` })
const eventMember = (id: string, of: string): Row => ['event_members', { id, event_id: of, member_id: 'm2' }]

const BOTH: Both[] = [
  { name: 'a dinner, whose event the phone knew and whose event member it did not', rows: [meal, event('E', { meal_id: 'M' }), eventMember('x', 'E')], deletes: [meal], phone: ['events:E', 'meals:M'] },
  {
    name: "a series, whose edited occurrences the phone knew and whose members it did not",
    rows: [series, occurrence('O1', '2026-12-09'), occurrence('O2', '2026-12-16'), eventMember('x0', 'S'), eventMember('x1', 'O1'), eventMember('x2', 'O2')],
    deletes: [series],
    phone: ['events:O1', 'events:O2', 'events:S'],
  },
  {
    name: 'two chores, one right after the other, whose assignments the phone did not know',
    rows: [chore('P1'), chore('P2'), ['task_members', { id: 'x1', task_id: 'P1', member_id: 'm2' }], ['task_members', { id: 'x2', task_id: 'P2', member_id: 'm2' }]],
    deletes: [chore('P1'), chore('P2')],
    phone: ['tasks:P1', 'tasks:P2'],
  },
  {
    name: 'an event, a chore and a list, one right after the other',
    rows: [event('E'), chore('P'), ['lists', { id: 'L', household_id: 'h1', name: 'Hardware' }], eventMember('x1', 'E'), ['task_members', { id: 'x2', task_id: 'P', member_id: 'm2' }], ['list_items', { id: 'x3', list_id: 'L', text: 'Nails' }]],
    deletes: [event('E'), chore('P'), ['lists', { id: 'L' }]],
    phone: ['events:E', 'tasks:P', 'lists:L'],
  },
]

/**
 * Every device has all the rows. The iPad turns sync off, a person on the tablet deletes what `both` says, and the
 * phone's deletions reach iCloud in `pulls`: the tablet, whose pushes all fail, pulls after each.
 */
async function deletedOnBoth(both: Pick<Both, 'rows' | 'deletes'>, pulls: readonly (readonly string[])[], opts: { ipadBatch?: number; before?: (tablet: SimDevice, phone: SimDevice) => Promise<void> } = {}) {
  const ck = new FakeCloudKit()
  const zone = ownerZone('owner')
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine: opts.ipadBatch ? { batchSize: opts.ipadBatch } : {} },
    seed: async (d) => {
      for (const row of both.rows) await d.insert(...row)
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  await turnOffSync(ipad.db)
  await opts.before?.(tablet, phone)
  for (const [table, row] of both.deletes) await tablet.remove(table, String(row.id))
  for (const names of pulls) {
    for (const name of names) ck.remove(zone, name)
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
    expect((await tablet.sync()).kind).toBe('error')
  }
  const claim = async () => expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
  const upload = async () => expect((await ipad.upload()).kind).toBe('uploaded')
  return { ck, zone, ipad, phone, tablet, claim, upload }
}

/** Every device and the zone have `names` and none of `not`, and nothing waits. */
async function expectRows(h: { ck: FakeCloudKit; zone: Household['zone']; ipad: SimDevice; phone: SimDevice; tablet: SimDevice }, names: readonly string[], not: readonly string[] = []) {
  await syncUntilQuiet([h.ipad, h.phone, h.tablet])
  expect([...names, ...not].filter((n) => h.ck.rowNames(h.zone).includes(n)), 'the zone').toEqual(names)
  for (const d of [h.ipad, h.phone, h.tablet]) {
    const here: string[] = []
    for (const n of [...names, ...not]) if (await has(d, n)) here.push(n)
    expect(here, d.name).toEqual(names)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.kv(KV_KEYS.syncFollowedDeletions), d.name).toBeNull()
    expect(await d.kv(KV_KEYS.syncReplacing), d.name).toBeNull()
  }
}

describe.each(BOTH.map((b) => [b.name, b] as const))('deleted on the phone and on the tablet: %s', (_name, both) => {
  const all = both.rows.map(nameOf)
  const orders: [string, string[][]][] = [
    ['in one pull', [both.phone]],
    ['in a pull each', both.phone.map((n) => [n])],
    ['in a pull each, the other way round', [...both.phone].reverse().map((n) => [n])],
  ]

  it.each(orders)("the phone's deletions arrive %s, and a Replace brings all of it back", async (_order, pulls) => {
    const h = await deletedOnBoth(both, pulls)
    await h.claim()
    await h.upload()
    await expectRows(h, all)
  })

  // A parent can come back in an earlier pull than its child, whose deletion must still be known to have followed.
  it.each(orders)("the phone's deletions arrive %s, and the tablet syncs after each request of a Replace that saves one row at a time", async (_order, pulls) => {
    const h = await deletedOnBoth(both, pulls, { ipadBatch: 1 })
    await h.claim()
    let nested = false
    let syncs = 0
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      syncs++
      h.tablet.tick()
      expect((await h.tablet.sync()).kind).toBe('ok')
      nested = false
    })
    await h.upload()
    h.ck.onAfter(null)
    expect(syncs).toBeGreaterThan(all.length)
    await expectRows(h, all)
  })

  it("the Replace saves the rows while the tablet's push is in flight: that push carries none of the deletions", async () => {
    const h = await deletedOnBoth(both, [both.phone])
    await h.claim()
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    let carried: string[] | null = null
    h.ck.onBefore(async (call) => {
      if (carried || call.method !== 'modifyAtomic') return
      carried = call.names ?? []
      await h.upload()
    })
    await h.tablet.sync()
    h.ck.onBefore(null)
    expect(carried).toEqual(['lists:l1'])
    await expectRows(h, all)
  })

  it('CloudKit refuses the last row from the Replace, which leaves it as it was: the tablet reads the whole zone, and keeps it', async () => {
    const h = await deletedOnBoth(both, [both.phone])
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: all[all.length - 1], op: 'save', user: 'owner', times: 1_000_000 })
    await h.claim()
    await h.upload()
    h.ck.clearInjections()
    await h.tablet.sync()
    await h.tablet.sync()
    expect(await has(h.tablet, all[all.length - 1])).toBe(true)
    h.ipad.remake({ build: '2' })
    await expectRows(h, all)
  })

  it('no Replace: the tablet deletes the rest from iCloud', async () => {
    const h = await deletedOnBoth(both, both.phone.map((n) => [n]))
    expect((await h.tablet.sync()).kind).toBe('ok')
    for (const n of all) expect(h.ck.rowNames(h.zone)).not.toContain(n)
    expect(await h.tablet.changeLog()).toEqual([])
  })
})

// The person deleted the parent, and the phone only one row under it. Another row's deletion is noted, since it may have
// gone with the phone's as far as the log tells, and waits. The parent's waits with it: sent ahead, the Replace could
// bring the parent back without the row (seed 700268 of the fuzz).
describe('a parent deleted on the tablet, of which the phone deleted only one row', () => {
  const rows = [series, occurrence('O1', '2026-12-09'), occurrence('O2', '2026-12-16'), eventMember('x1', 'O1'), eventMember('x2', 'O2')]
  const names = rows.map(nameOf)

  it.each([['events:O1'], ['events:O2']])("%s of a series: the person's deletion of the series waits for the Replace and then stands, whole", async (one) => {
    const h = await deletedOnBoth({ rows, deletes: [series] }, [[one]])
    await h.claim()
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(h.ck.rowNames(h.zone)).toContain('events:S')
    expect(await pendingDeletions(h.tablet)).toContain('events:S')
    await h.upload()
    await expectRows(h, [], names)
  })

  it.each([['events:O1'], ['events:S']])('CloudKit refuses %s from the Replace, and takes it after the app update: no occurrence comes back without its member', async (refused) => {
    const h = await deletedOnBoth({ rows, deletes: [series] }, [['events:O2']])
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: refused, op: 'save', user: 'owner', times: 1_000_000 })
    await h.claim()
    expect((await h.tablet.sync()).kind).toBe('ok')
    await h.upload()
    h.ck.clearInjections()
    await syncUntilQuiet([h.tablet, h.phone])
    h.ipad.remake({ build: '2' })
    await expectRows(h, [], names)
  })

  it('no Replace: all of it stays deleted', async () => {
    const h = await deletedOnBoth({ rows, deletes: [series] }, [['events:O2']])
    expect((await h.tablet.sync()).kind).toBe('ok')
    await syncUntilQuiet([h.phone, h.tablet])
    for (const n of names) expect(h.ck.rowNames(h.zone)).not.toContain(n)
  })

  // The parent of a row held only in quarantine is noted by name, and its own parent is not (seed 7253 of a narrower fuzz).
  it("a dinner whose event has a member the tablet holds in quarantine: the dinner's deletion and the event's wait together, and stand", async () => {
    const dinner = [meal, event('E', { meal_id: 'M' })]
    const h = await deletedOnBoth({ rows: dinner, deletes: [meal] }, [], {
      before: async (tablet, phone) => {
        tablet.remake({ extraValidate: (table, row) => (table === 'event_members' && row.id === 'x' ? 'stricter' : null) })
        await phone.insert('event_members', { id: 'x', event_id: 'E', member_id: 'm2' })
        expect((await phone.sync()).kind).toBe('ok')
        expect((await tablet.sync()).kind).toBe('ok')
        expect((await tablet.quarantine()).map((q) => q.record_name)).toEqual(['event_members:x'])
      },
    })
    await h.claim()
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual([])
    expect((await pendingDeletions(h.tablet)).sort()).toEqual(['event_members:x', 'events:E', 'meals:M'])
    await h.upload()
    await expectRows(h, [], [...dinner.map(nameOf), 'event_members:x'])
  })

  it("the event of a dinner: another dinner planned for that day during the Replace waits for the first one's deletion", async () => {
    const dinner = [meal, event('E', { meal_id: 'M' }), eventMember('x', 'E')]
    const h = await deletedOnBoth({ rows: dinner, deletes: [meal] }, [['events:E']])
    await h.claim()
    await h.tablet.insert('meals', { id: 'A', household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: 'Pizza' })
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual([])
    await h.upload()
    await expectRows(h, ['meals:A'], dinner.map(nameOf))
  })
})

describe('several events deleted, one after the other', () => {
  // The tablet logged x1's deletion itself; x2's is the person's, right after it in the log.
  it('one by the phone, then another by both: a Replace brings back both, each with its member', async () => {
    const rows = [event('E1'), event('E2'), eventMember('x1', 'E1'), eventMember('x2', 'E2')]
    const h = await deletedOnBoth({ rows, deletes: [] }, [['events:E1']])
    expect(await pendingDeletions(h.tablet)).toEqual(['event_members:x1'])
    await h.tablet.remove('events', 'E2')
    h.ck.remove(h.zone, 'events:E2')
    h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
    expect((await h.tablet.sync()).kind).toBe('error')
    expect((await pendingDeletions(h.tablet)).sort()).toEqual(['event_members:x1', 'event_members:x2'])
    await h.claim()
    await h.upload()
    await expectRows(h, rows.map(nameOf))
  })
})

describe('deletions a person made right before and after one that the phone made too', () => {
  it('go out during a Replace, except those that may have followed from it, and those of the parents they may have gone with', async () => {
    const rows = [
      event('E'),
      event('F'),
      event('G'),
      eventMember('gone', 'F'),
      eventMember('y', 'E'),
      eventMember('z', 'G'),
      chore('Q'),
      chore('P'),
      ['task_members', { id: 'q', task_id: 'Q', member_id: 'm2' }] as Row,
      ['task_members', { id: 'x', task_id: 'P', member_id: 'm2' }] as Row,
    ]
    const h = await deletedOnBoth({ rows, deletes: [eventMember('gone', 'F'), event('G'), chore('Q'), chore('P'), event('E')] }, [['tasks:P']])
    await h.claim()
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    // q may have gone with P as far as the log tells, and went with Q. An event's member cannot have.
    expect(sentNames(h.ck, 'owner', from).flat().sort()).toEqual(['event_members:gone', 'event_members:y', 'event_members:z', 'events:E', 'events:G'])
    expect((await pendingDeletions(h.tablet)).sort()).toEqual(['task_members:q', 'task_members:x', 'tasks:Q'])
    await h.upload()
    // The Replace saved the rows after the deletions sent during it, and so brought those back. The person's own deletion of Q stands.
    await expectRows(h, rows.map(nameOf).filter((n) => !['tasks:Q', 'task_members:q'].includes(n)), ['tasks:Q', 'task_members:q'])
  })
})

describe('a person removes someone from one chore, then deletes another that the phone deleted too', () => {
  const two: Pick<Both, 'rows' | 'deletes'> = {
    rows: [chore('Q'), chore('P'), ['task_members', { id: 'm-old', task_id: 'Q', member_id: 'm2' }], ['task_members', { id: 'x', task_id: 'P', member_id: 'm2' }]],
    deletes: [['task_members', { id: 'm-old' }], chore('P')],
  }

  it('the removal waits while another device replaces the household, and stands after it', async () => {
    const h = await deletedOnBoth(two, [['tasks:P']])
    await h.claim()
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual([])
    expect((await pendingDeletions(h.tablet)).sort()).toEqual(['task_members:m-old', 'task_members:x'])
    await h.upload()
    await expectRows(h, ['tasks:Q', 'tasks:P', 'task_members:x'], ['task_members:m-old'])
  })

  // The old assignment has the smaller id, so a device that got the new one first would keep the old (8.5), and the
  // removal, sent later, would take that too.
  it('given the chore again during the Replace, they keep it: the new assignment waits for the removal', async () => {
    const h = await deletedOnBoth(two, [['tasks:P']])
    await h.claim()
    await h.tablet.insert('task_members', { id: 'n-new', task_id: 'Q', member_id: 'm2' })
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    const from = h.ck.calls.length
    expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual(['lists:l1'])
    await h.upload()
    // A device that pulls after each request of the tablet's.
    let nested = false
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      await h.phone.sync()
      nested = false
    })
    await syncUntilQuiet([h.tablet])
    h.ck.onAfter(null)
    await expectRows(h, ['tasks:Q', 'tasks:P', 'task_members:x', 'task_members:n-new'], ['task_members:m-old'])
  })
})

describe('the push', () => {
  it('fetches again before it sends such a deletion when a batch went since the pull: a Replace that landed meanwhile keeps the row (#324)', async () => {
    const h = await household(CASES[0])
    h.noPush()
    expect((await h.tablet.sync()).kind).toBe('error')
    h.tablet.remake({ batchSize: 1 })
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    let landed = false
    h.ck.onAfter(async (call) => {
      if (landed || call.method !== 'modifyAtomic') return
      landed = true
      expect(call.saves).toEqual(['lists:l1'])
      await h.replace()
    })
    expect((await h.tablet.sync()).kind).toBe('ok')
    h.ck.onAfter(null)
    expect(landed).toBe(true)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  /** The iPad's whole Replace, right after the page of the zone's feed that the tablet is served next. */
  function replaceAfterFetch(h: Household, then: () => void) {
    let landed = false
    h.ck.onAfter(async (call) => {
      if (landed || call.method !== 'fetchChanges') return
      landed = true
      await h.replace()
      then()
    })
    return () => landed
  }

  it('fetches again when the last fetch is old: iOS suspended the app for hours between the pull and the push, and a Replace went by', async () => {
    const h = await household(CASES[0])
    const landed = replaceAfterFetch(h, () => void (h.tablet.clock += 3 * 3_600_000))
    expect((await h.tablet.sync()).kind).toBe('ok')
    h.ck.onAfter(null)
    expect(landed()).toBe(true)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('the same when the clock went back meanwhile', async () => {
    const h = await household(CASES[0])
    replaceAfterFetch(h, () => void (h.tablet.clock -= 3 * 3_600_000))
    expect((await h.tablet.sync()).kind).toBe('ok')
    h.ck.onAfter(null)
    await expectEverywhere(h, [h.parent, ...h.children])
  })

  it('fetches once when the last fetch is recent, and sends the deletion after three when every fetch takes too long', async () => {
    for (const [ms, fetches] of [[FRESH_FETCH_MS, 1], [FRESH_FETCH_MS + 1, 3]] as const) {
      const h = await household(CASES[0])
      h.ck.onAfter(async (call) => {
        if (call.method === 'fetchChanges') h.tablet.clock += ms
      })
      const from = h.ck.calls.length
      expect((await h.tablet.sync()).kind).toBe('ok')
      h.ck.onAfter(null)
      expect(h.ck.calls.slice(from).filter((call) => call.method === 'fetchChanges' || call.method === 'modifyAtomic').map((call) => call.method)).toEqual([
        ...Array.from({ length: fetches }, () => 'fetchChanges'),
        'modifyAtomic',
      ])
      expect(h.ck.rowNames(h.zone)).not.toContain('task_members:x')
    }
  })

  it('waits on a device that joined while a Replace was claimed between its check of the household and its fetch', async () => {
    const h = await household(CASES[0])
    const fresh = await makeDevice(h.ck, { name: 'fresh', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    let claimed = false
    h.ck.onBefore(async (call) => {
      if (claimed || call.method !== 'fetchChanges') return
      claimed = true
      await h.claim()
    })
    expect((await fresh.engine.join(h.zone)).kind).toBe('joined')
    h.ck.onBefore(null)
    expect(await pendingDeletions(fresh)).toEqual(h.children)
    const from = h.ck.calls.length
    expect((await fresh.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat()).toEqual([])
    await h.upload()
    await expectEverywhere(h, [h.parent, ...h.children], [fresh, h.tablet, h.ipad, h.phone])
  })

  it('leaves such deletions waiting while another device replaces the household, sends everything else, and sends them once the Replace is done without the parent', async () => {
    const h = await household(CASES[0])
    h.noPush()
    expect((await h.tablet.sync()).kind).toBe('error')
    // The iPad deleted the chore too, before its Replace: the assignment goes with it.
    await h.ipad.remove('tasks', 'P')
    await h.claim()
    await h.tablet.update('lists', 'l1', { name: 'Shops' })
    await h.tablet.remove('tasks', 't1')
    const from = h.ck.calls.length
    for (let i = 0; i < 2; i++) expect((await h.tablet.sync()).kind).toBe('ok')
    expect(sentNames(h.ck, 'owner', from).flat().sort()).toEqual(['lists:l1', 'tasks:t1'])
    expect(await h.tablet.changeLog()).toEqual([{ table_name: 'task_members', row_id: 'x', op: 'D' }])
    await h.upload()
    await expectEverywhere(h, [])
  })

  it('keeps the deletion of a dinner that lost its day for later too while another device replaces the household, with those of its event and member (#411)', async () => {
    const ck = new FakeCloudKit()
    const zone = ownerZone('owner')
    const { ipad, phone } = await makePair(ck)
    const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
    expect((await tablet.engine.join(zone)).kind).toBe('joined')
    // The phone and the tablet plan the same dinner at once; the phone's is newer, so the tablet's loses (8.5).
    phone.clock += 3_600_000
    await phone.insert('meals', { id: 'pizza', household_id: 'h1', date: '2026-12-05', meal_type: 'dinner', title: 'Pizza' })
    let planned = false
    ck.onBefore(async (call) => {
      if (planned || call.method !== 'modifyAtomic') return
      planned = true
      await tablet.insert('meals', { id: 'tacos', household_id: 'h1', date: '2026-12-05', meal_type: 'dinner', title: 'Tacos' })
      await tablet.insert('events', { id: 'E', household_id: 'h1', title: 'Tacos', start_time: '2026-12-05T18:00:00', meal_id: 'tacos' })
      await tablet.insert('event_members', { id: 'x', event_id: 'E', member_id: 'm2' })
      expect((await tablet.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      await turnOffSync(ipad.db)
    })
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
    expect((await tablet.sync()).kind).toBe('error')
    expect((await pendingDeletions(tablet)).sort()).toEqual(['event_members:x', 'events:E', 'meals:tacos'])
    // The iPad, which has the tacos and not the pizza, replaces the household.
    expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
    const from = ck.calls.length
    expect((await tablet.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'owner', from).flat()).toEqual([])
    expect((await pendingDeletions(tablet)).sort()).toEqual(['event_members:x', 'events:E', 'meals:tacos'])
    expect((await ipad.upload()).kind).toBe('uploaded')
    await syncUntilQuiet([ipad, phone, tablet])
    for (const d of [ipad, phone, tablet]) {
      expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['tacos'])
      expect((await d.all('events')).map((e) => e.id), d.name).toEqual(['E'])
      expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['x'])
      expect(await d.changeLog(), d.name).toEqual([])
    }
  })
})
