/**
 * Other devices write while a Replace runs (docs/specs/household-sync.md 11.2, #436). A run of a Replace reads the zone
 * and then saves and deletes for as long as it takes. What reaches iCloud after that read stays, from any request on,
 * while everything nobody touched still becomes exactly what the replacing device has.
 */
import { describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

const HOUR = 60 * 60_000
const EARLY = '2026-12-01T09:00:00.000Z'
const zone = ownerZone('owner')

const nameOf = ([table, row]: Row) => `${table}:${String(row.id)}`
const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]
const person = (id: string, of: string, member = 'm2'): Row => ['event_members', { id, event_id: of, member_id: member }]
const list = (id: string): Row => ['lists', { id, household_id: 'h1', name: id }]
const item = (id: string, of: string): Row => ['list_items', { id, list_id: of, text: id }]
const chore = (id: string): Row => ['tasks', { id, household_id: 'h1', title: id }]
const recipe = (id: string): Row => ['recipes', { id, household_id: 'h1', title: id }]
const dinner = (id: string, date: string, extra: Record<string, unknown> = {}): Row => ['meals', { id, household_id: 'h1', date, meal_type: 'dinner', title: id, ...extra }]
const pantryItem = (id: string, name: string, quantity: string, extra: Record<string, unknown> = {}): Row => [
  'pantry_items',
  { id, household_id: 'h1', name, name_key: name.toLowerCase(), quantity, unit: 'cup', ...extra },
]

interface House {
  ck: FakeCloudKit
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
}
const all = (h: House) => [h.ipad, h.phone, h.tablet]
const ok = async (d: SimDevice) => expect((await d.sync()).kind, d.name).toBe('ok')
const has = async (d: SimDevice, name: string) => {
  const [table, id] = name.split(':')
  return (await d.get(table, id)) !== null
}
const pantry = async (d: SimDevice) => (await d.all('pantry_items')).map((r) => `${String(r.id)} ${String(r.name)} ${String(r.quantity)}`)

/** Rows every device has, then sync off on the iPad, then `theirs`, which the phone adds and the iPad never has. */
async function house(shared: readonly Row[], theirs: readonly Row[], batchSize = 1): Promise<House> {
  const ck = new FakeCloudKit()
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine: { batchSize } },
    seed: async (d) => {
      for (const row of shared) await d.insert(...row)
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  const h = { ck, ipad, phone, tablet }
  await syncUntilQuiet(all(h))
  await turnOffSync(ipad.db)
  for (const row of theirs) await phone.insert(...row)
  // The tablet does not hear of them before it syncs again.
  await ok(phone)
  for (const d of all(h)) d.tick(HOUR)
  return h
}

/**
 * Runs `then` once, right after the iPad's request number `n` that changes rows was answered; 0: after its run has read
 * the zone. False when the Replace needs fewer requests.
 */
function afterRequest(h: House, n: number, then: () => Promise<unknown>): { ran: () => boolean } {
  let requests = 0
  let ran = false
  let busy = false
  h.ck.onAfter(async (call) => {
    if (ran || busy || call.user !== h.ipad.user) return
    if (call.method === 'modifyAtomic') requests++
    else if (call.method !== 'fetchChanges' || n > 0) return
    if (requests !== n) return
    ran = busy = true
    // Every clock is right: what a person does now is later than what the Replace has sent.
    const at = Math.max(...all(h).map((d) => d.clock)) + 1000
    for (const d of all(h)) d.clock = at
    await then()
    busy = false
  })
  return { ran: () => ran }
}

const choose = async (h: House) => expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')

/** The iPad's upload loses its connection after `requests` that change rows. */
async function uploadPart(h: House, requests: number) {
  let done = 0
  h.ck.onBefore((call) => {
    if (call.method === 'modifyAtomic' && call.user === h.ipad.user && done++ === requests) h.ck.network = false
  })
  expect((await h.ipad.upload()).kind).toBe('error')
  h.ck.onBefore(null)
  h.ck.network = true
}

/**
 * The Replace with `then` after each of its requests in turn, each time in a new household. `resumed`: the Replace had
 * stopped before its first request, and `then` comes while it goes on.
 */
async function everywhere(
  make: () => Promise<House>,
  resumed: boolean,
  then: (h: House) => Promise<unknown>,
  check: (h: House, at: string) => Promise<unknown>
): Promise<number> {
  let n = 0
  for (; ; n++) {
    const h = await make()
    await choose(h)
    if (resumed) {
      await uploadPart(h, 0)
      for (const d of all(h)) d.tick(HOUR)
    }
    const hook = afterRequest(h, n, () => then(h))
    expect(await h.ipad.upload(), `after request ${n}`).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    if (!hook.ran()) break
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, `after request ${n}`)
    await check(h, `after request ${n}`)
  }
  return n
}

/** Every device and the zone have the same rows, nothing waits, and nothing names a row that is not there. */
async function expectOne(h: House, at: string) {
  const rows = h.ck.rows(zone) as Record<string, Record<string, unknown>>
  for (const d of all(h)) {
    expect(await d.changeLog(), `${d.name}, ${at}`).toEqual([])
    expect(await d.quarantine(), `${d.name}, ${at}`).toEqual([])
    for (const table of ['lists', 'list_items', 'events', 'event_members', 'tasks', 'meals', 'recipes', 'pantry_items']) {
      const here = (await d.all(table)).map((r) => ({ ...r, updated_at: '' }))
      const there = Object.keys(rows)
        .filter((n) => n.startsWith(`${table}:`))
        .sort()
        .map((n) => ({ ...rows[n], updated_at: '' }))
      expect(here, `${table} on ${d.name}, ${at}`).toEqual(there)
    }
  }
  for (const [name, row] of Object.entries(rows)) {
    const parent = name.startsWith('event_members:') ? `events:${String(row.event_id)}` : name.startsWith('list_items:') ? `lists:${String(row.list_id)}` : null
    if (parent) expect(Object.keys(rows), `${name}, ${at}`).toContain(parent)
  }
}

const inZone = (h: House, name: string) => h.ck.record(zone, name) !== null
const titles = async (h: House, table: string, id: string) => Promise.all(all(h).map(async (d) => (await d.get(table, id))?.title))

describe.each([
  ['in its first run', false],
  ['when it had stopped and goes on', true],
])('another device writes while a Replace runs, %s (#436)', (_when, resumed) => {
  it('a pantry item merged into one that the Replace is about to delete: both amounts stay', async () => {
    let merged = 0
    const n = await everywhere(
      () => house([chore('c1'), chore('c2')], [pantryItem('p', 'Flour', '2', { created_at: EARLY }), pantryItem('q', 'Oats', '1')]),
      resumed,
      async (h) => {
        if (inZone(h, 'pantry_items:p')) merged++
        await h.tablet.insert(...pantryItem('t', 'Flour', '3'))
        await ok(h.tablet)
      },
      async (h, at) => {
        const left = await pantry(h.phone)
        expect([['p Flour 5'], ['t Flour 3']], at).toContainEqual(left)
        if (at === 'after request 0') expect(left).toEqual(['p Flour 5'])
      }
    )
    expect(n).toBeGreaterThan(3)
    expect(merged).toBeGreaterThan(0)
  })

  it.each([
    ['into it', '2026-12-05T09:00:00.000Z', 'b'],
    ['and it into that one', EARLY, 'a'],
  ])('a pantry item of the replacing device, with one of the same name merged %s: the amount counts once', async (_how, created, winner) => {
    const n = await everywhere(
      async () => {
        const h = await house([chore('c1'), chore('c2')], [])
        // In iCloud before the tablet hears of it.
        expect((await h.ipad.engine.join(zone)).kind).toBe('joined')
        await h.ipad.insert(...pantryItem('b', 'Flour', '2', { created_at: '2026-12-02T09:00:00.000Z' }))
        await ok(h.ipad)
        await turnOffSync(h.ipad.db)
        return h
      },
      resumed,
      async (h) => {
        await h.tablet.insert(...pantryItem('a', 'Flour', '3', { created_at: created }))
        await ok(h.tablet)
      },
      async (h, at) => expect(await pantry(h.phone), at).toEqual([`${winner} Flour 5`])
    )
    expect(n).toBeGreaterThan(3)
  })

  it('an event edited on the phone stays edited, and one the phone had edited before becomes what the replacing device has', async () => {
    const n = await everywhere(
      async () => {
        const h = await house([event('E'), event('F'), person('f', 'F'), chore('c1')], [])
        await h.phone.update('events', 'F', { title: 'phone, before' })
        await ok(h.phone)
        return h
      },
      resumed,
      async (h) => {
        await h.phone.update('events', 'E', { title: 'phone' })
        await ok(h.phone)
      },
      async (h, at) => {
        expect(await titles(h, 'events', 'E'), at).toEqual(['phone', 'phone', 'phone'])
        expect(await titles(h, 'events', 'F'), at).toEqual(['F', 'F', 'F'])
      }
    )
    expect(n).toBeGreaterThan(3)
  })

  it('an edit made on the replacing device while sync was off, later than one the phone sends only now, stays', async () => {
    await everywhere(
      async () => {
        const h = await house([event('E'), chore('c1')], [])
        await h.phone.update('events', 'E', { title: 'phone' })
        for (const d of all(h)) d.tick(HOUR)
        await h.ipad.update('events', 'E', { title: 'ipad' })
        for (const d of all(h)) d.tick(HOUR)
        return h
      },
      resumed,
      async (h) => ok(h.phone),
      async (h, at) => expect(await titles(h, 'events', 'E'), at).toEqual(['ipad', 'ipad', 'ipad'])
    )
  })

  it('an event the replacing device does not have, edited before its deletion, stays; the others go', async () => {
    let edited = 0
    let late = 0
    await everywhere(
      () => house([event('E'), chore('c1')], [event('X'), event('Old1'), event('Old2'), chore('oldC'), recipe('oldR')]),
      resumed,
      async (h) => {
        if (!inZone(h, 'events:X')) {
          late++
          return
        }
        edited++
        await h.phone.update('events', 'X', { title: 'phone' })
        await ok(h.phone)
      },
      async (h, at) => {
        const left = await titles(h, 'events', 'X')
        expect([['phone', 'phone', 'phone'], [undefined, undefined, undefined]], at).toContainEqual(left)
        if (at === `after request ${edited - 1}`) expect(left, at).toEqual(['phone', 'phone', 'phone'])
        for (const name of ['events:Old1', 'events:Old2', 'tasks:oldC', 'recipes:oldR']) expect(inZone(h, name), `${name}, ${at}`).toBe(false)
      }
    )
    expect(edited).toBeGreaterThan(1)
    expect(late).toBeGreaterThan(0)
  })

  const series = event('S', { recurrence_rule: 'FREQ=DAILY' })
  const CHILDREN: [what: string, parent: Row, child: Row, dies: boolean][] = [
    ['a person on an event', event('X'), person('x', 'X'), true],
    ['an item in a list', list('L'), item('i', 'L'), true],
    ['an edited occurrence of a series', series, event('o', { recurrence_parent_id: 'S', original_start: '2026-12-05T17:00:00', start_time: '2026-12-05T19:00:00' }), true],
    ['a person on a chore', chore('C'), ['task_members', { id: 'cm', task_id: 'C', member_id: 'm2' }], true],
    ['a dinner of a recipe', recipe('R'), dinner('D', '2026-12-08', { recipe_id: 'R' }), false],
  ]
  it.each(CHILDREN)('%s, added before the deletion of the row it names: both stay', async (_what, parent, child, dies) => {
    let added = 0
    await everywhere(
      () => house([event('E'), chore('c1')], [parent, chore('oldC'), event('Old')]),
      resumed,
      async (h) => {
        if (!inZone(h, nameOf(parent))) return
        added++
        await h.phone.insert(...child)
        await ok(h.phone)
      },
      async (h, at) => {
        const there = [nameOf(parent), nameOf(child)].map((n) => inZone(h, n))
        if (at === `after request ${added - 1}`) expect(there, at).toEqual([true, true])
        else expect(there, at).toEqual([false, false])
        expect(inZone(h, 'events:Old'), at).toBe(false)
        expect(inZone(h, 'tasks:oldC'), at).toBe(false)
      }
    )
    expect(added).toBeGreaterThan(1)
    expect(dies).toBeDefined()
  })

  it.each([['that was in iCloud', false], ['that only the replacing device had', true]])('an item %s, moved to a list that the Replace is about to delete: the list stays with it', async (_what, own) => {
    let moved = 0
    await everywhere(
      async () => {
        const h = await house([list('Q'), ...(own ? [] : [item('i', 'Q')])], [list('L'), event('Old')])
        if (own) await h.ipad.insert(...item('i', 'Q'))
        return h
      },
      resumed,
      async (h) => {
        await ok(h.phone)
        if (!inZone(h, 'lists:L') || !(await has(h.phone, 'list_items:i')) || !(await has(h.phone, 'lists:L'))) return
        moved++
        await h.phone.update('list_items', 'i', { list_id: 'L' })
        await ok(h.phone)
      },
      async (h, at) => {
        for (const d of all(h)) expect((await d.get('list_items', 'i'))?.list_id, `${d.name}, ${at}`).toBe(inZone(h, 'lists:L') ? 'L' : 'Q')
        expect(inZone(h, 'events:Old'), at).toBe(false)
      }
    )
    expect(moved).toBeGreaterThan(0)
  })

  it('an event the Replace had saved and a person deletes on the phone stays deleted', async () => {
    let gone = 0
    await everywhere(
      () => house([event('A'), event('E'), person('e', 'E'), chore('c1')], [event('Old'), recipe('oldR')]),
      resumed,
      async (h) => {
        // The person on it may not have been saved yet.
        const saved = await h.ipad.db.get(`SELECT 1 AS x FROM sync_records WHERE table_name = 'events' AND row_id = 'E' AND deleted = 0`)
        if (!saved) return
        gone++
        await ok(h.phone)
        await h.phone.remove('events', 'E')
        await ok(h.phone)
      },
      async (h, at) => {
        if (gone > 0) expect([inZone(h, 'events:E'), inZone(h, 'event_members:e')], at).toEqual([false, false])
        else expect([inZone(h, 'events:E'), inZone(h, 'event_members:e')], at).toEqual([true, true])
      }
    )
    expect(gone).toBeGreaterThan(0)
  })
})

describe('a Replace ends however much others write (#436)', () => {
  /** The phone does `write` before (or after) every request of the iPad that changes rows. */
  function always(h: House, write: (n: number) => Promise<unknown>, when: 'before' | 'after' = 'after') {
    let n = 0
    let busy = false
    const hook = async (call: { method: string; user: string }) => {
      if (busy || call.user !== h.ipad.user || call.method !== (when === 'before' ? 'modifyAtomic' : 'fetchChanges')) return
      busy = true
      const at = Math.max(...all(h).map((d) => d.clock)) + 1000
      for (const d of all(h)) d.clock = at
      await write(++n)
      busy = false
    }
    if (when === 'before') h.ck.onBefore(hook)
    else h.ck.onAfter(hook)
    return () => n
  }
  const OLD = Array.from({ length: 12 }, (_, i): Row => (i % 2 ? event(`old${i}`) : recipe(`old${i}`)))

  it('the phone adds an item after every look at iCloud: the Replace finishes in one run, and keeps every item', async () => {
    const h = await house([event('E'), chore('c1')], OLD)
    await choose(h)
    const looks = always(h, async (n) => {
      await h.phone.insert(...item(`new${n}`, 'l1'))
      await ok(h.phone)
    })
    expect(await h.ipad.engine.run()).toEqual({ kind: 'error', code: 'batchFailed' })
    // Each run ends, and gets further.
    let runs = 1
    while ((await h.ipad.engine.run()).kind !== 'uploaded') expect(++runs).toBeLessThan(6)
    h.ck.onAfter(null)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    const n = looks()
    expect(n).toBeLessThan(100)
    for (let i = 1; i <= n; i++) expect(inZone(h, `list_items:new${i}`), `new${i}`).toBe(true)
    for (const row of OLD) expect(inZone(h, nameOf(row)), nameOf(row)).toBe(false)
  })

  it('the phone edits a chore before every request, and nobody edited it here: its last edit stays', async () => {
    const h = await house([chore('a1'), chore('a2'), event('E')], OLD)
    await choose(h)
    let last = 0
    always(
      h,
      async (n) => {
        await h.phone.update('tasks', 'a1', { title: `phone ${(last = n)}` })
        await ok(h.phone)
      },
      'before'
    )
    let runs = 0
    while ((await h.ipad.engine.run()).kind !== 'uploaded') expect(++runs).toBeLessThan(6)
    h.ck.onBefore(null)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(await titles(h, 'tasks', 'a1')).toEqual(Array(3).fill(`phone ${last}`))
  })

  it('the phone edits, before every request, a chore that was edited here since: one run ends, and the edit here is saved once the phone rests', async () => {
    const h = await house([chore('a1')], [])
    await choose(h)
    await h.ipad.update('tasks', 'a1', { title: 'ipad' })
    const writes = always(
      h,
      async (n) => {
        await h.phone.update('tasks', 'a1', { title: `phone ${n}` })
        await ok(h.phone)
      },
      'before'
    )
    expect(await h.ipad.engine.run()).toEqual({ kind: 'error', code: 'batchFailed' })
    expect(writes()).toBeLessThan(12)
    h.ck.onBefore(null)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(await titles(h, 'tasks', 'a1')).toEqual(['ipad', 'ipad', 'ipad'])
  })

  it("iCloud forgets the change token between the run's reading and its look: it reads the whole zone again", async () => {
    const h = await house([event('E')], [event('X'), event('Old')])
    await choose(h)
    const hook = afterRequest(h, 1, async () => {
      await h.phone.insert(...person('x', 'X'))
      await ok(h.phone)
      h.ck.expireTokens(zone)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(hook.ran()).toBe(true)
    h.ck.onAfter(null)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect([inZone(h, 'events:X'), inZone(h, 'event_members:x'), inZone(h, 'events:Old')]).toEqual([true, true, false])
  })
})

describe('deletions that a Replace leaves to the ordinary push (#436)', () => {
  /** CloudKit refuses the iPad's dinner, so the recipes it lacks are deleted only once the dinner went (11.2 step 4). */
  const refusing = async () => {
    const h = await house([dinner('M', '2026-12-05'), chore('c1')], [recipe('R'), recipe('oldR'), list('old1'), list('old2')])
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:M', op: 'save', user: 'owner', times: 1_000 })
    return h
  }
  const accept = async (h: House) => {
    h.ck.clearInjections()
    await h.ipad.update('meals', 'M', { title: 'Shorter' })
  }

  it.each([[false], [true]])('a recipe edited before that, at any moment of the Replace but its end, stays (stopped before: %s)', async (resumed) => {
    const stays: boolean[] = []
    let edited = 0
    /** How often the Replace had left the deletion to the push already. */
    let logged = 0
    for (let n = 0; ; n++) {
      const h = await refusing()
      await choose(h)
      if (resumed) await uploadPart(h, 0)
      const hook = afterRequest(h, n, async () => {
        if ((await h.ipad.changeLog()).some((e) => e.op === 'D' && e.row_id === 'R')) logged++
        edited++
        await h.phone.update('recipes', 'R', { title: 'phone' })
        await ok(h.phone)
      })
      expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      h.ck.onAfter(null)
      if (!hook.ran()) break
      await accept(h)
      await syncUntilQuiet(all(h), 20)
      await expectOne(h, `after request ${n}`)
      stays.push(inZone(h, 'recipes:R'))
      expect(inZone(h, 'recipes:oldR')).toBe(false)
    }
    expect(edited).toBeGreaterThan(2)
    expect(logged).toBeGreaterThan(0)
    // Known limit: nothing looks after the last request, and the push sends the deletion as if it were a person's.
    expect(stays.pop()).toBe(false)
    expect(stays).not.toContain(false)
  })
})

describe('what is still lost: a change between the look and the deletion itself (#436)', () => {
  it.each([
    ['an edit of the row', (h: House) => h.phone.update('events', 'X', { title: 'phone' })],
    ['a new row that names it', (h: House) => h.phone.insert(...person('x', 'X'))],
  ])('%s: it goes with the row, and every device ends the same', async (_what, change) => {
    for (const others of [[], [event('Z1'), event('Z2')]]) {
      const h = await house([event('E')], [event('X'), ...others])
      await choose(h)
      let done = false
      h.ck.onBefore(async (call) => {
        if (done || call.user !== h.ipad.user || call.method !== 'modifyAtomic' || !call.names?.includes('events:X') || call.saves?.length) return
        done = true
        await change(h)
        await ok(h.phone)
      })
      expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      h.ck.onBefore(null)
      expect(done).toBe(true)
      await syncUntilQuiet(all(h), 20)
      await expectOne(h, 'at the end')
      expect([inZone(h, 'events:X'), inZone(h, 'event_members:x')]).toEqual([false, false])
    }
  })
})
