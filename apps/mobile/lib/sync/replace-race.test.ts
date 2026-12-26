/**
 * Other devices write while a Replace runs (docs/specs/household-sync.md 11.2, #436). A run of a Replace reads the zone
 * and then saves and deletes for as long as it takes. What reaches iCloud after that read stays, from any request on,
 * while everything nobody touched still becomes exactly what the replacing device has.
 */
import { describe, expect, it, vi } from 'vitest'
import { exportJson, importBackup } from '../db/backup'
import { compactChangeLog } from '../db/migrations'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, syncUntilQuiet, type SimDevice } from './testing/device'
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

  it('a pantry item of the replacing device, deleted on the phone and entered anew: the old amount does not come back', async () => {
    await everywhere(
      () => house([chore('c1'), pantryItem('b', 'Flour', '2')], []),
      resumed,
      async (h) => {
        await h.phone.remove('pantry_items', 'b')
        await h.phone.insert(...pantryItem('a', 'Flour', '3'))
        await ok(h.phone)
      },
      async (h, at) => expect(await pantry(h.phone), at).toEqual(['a Flour 3'])
    )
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

  it('the phone adds an item after every look at iCloud: the Replace finishes in a few runs, and keeps every item', async () => {
    const h = await house([event('E'), chore('c1')], OLD)
    await choose(h)
    const looks = always(h, async (n) => {
      await h.phone.insert(...item(`new${n}`, 'l1'))
      await ok(h.phone)
    })
    expect(await h.ipad.engine.run()).toEqual({ kind: 'error', code: 'batchFailed' })
    // Each run ends, and gets further.
    expect(OLD.filter((row) => inZone(h, nameOf(row))).length).toBeLessThan(5)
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

describe('a chore done twice on one day, once here and once in iCloud (8.5, #436)', () => {
  it('the one this device saved loses to that one on a device that does not wait for the Replace any more: that one stays', async () => {
    const done = (id: string, hour: string): Row => ['task_completions', { id, task_id: 't1', member_id: 'm2', completed_at: `2026-12-01T${hour}:00:00.000Z`, status: 'done' }]
    const h = await house([], [done('a', '17')])
    await h.ipad.insert(...done('b', '18'))
    await choose(h)
    let folded = false
    h.ck.onAfter((call) => {
      if (folded || call.user !== h.ipad.user || !call.saves?.includes('task_completions:b')) return
      folded = true
      h.ck.remove(zone, 'task_completions:b')
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    expect(folded).toBe(true)
    await syncUntilQuiet(all(h), 20)
    for (const d of all(h)) expect((await d.all('task_completions')).map((r) => r.id), d.name).toEqual(['a'])
    expect(h.ck.rowNames(zone).filter((n) => n.startsWith('task_completions:'))).toEqual(['task_completions:a'])
  })
})

describe('deletions that a Replace leaves to the ordinary push (#436)', () => {
  /** CloudKit refuses the iPad's dinner, so the recipes it lacks are deleted only once the dinner went (11.2 step 4). */
  const refusing = async (others: readonly Row[] = [list('old1'), list('old2')]) => {
    const h = await house([dinner('M', '2026-12-05'), chore('c1')], [recipe('R'), recipe('oldR'), ...others])
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'meals:M', op: 'save', user: 'owner', times: 1_000 })
    return h
  }
  const accept = async (h: House) => {
    h.ck.clearInjections()
    await h.ipad.update('meals', 'M', { title: 'Shorter' })
  }

  it('known limit: a recipe edited after the Replace has finished, and before that deletion is sent, goes', async () => {
    const h = await refusing()
    await choose(h)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await h.phone.update('recipes', 'R', { title: 'phone' })
    await ok(h.phone)
    await ok(h.ipad)
    expect(inZone(h, 'recipes:R')).toBe(true)
    await accept(h)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(inZone(h, 'recipes:R')).toBe(false)
  })

  it('when it deletes nothing itself, a recipe edited while it ran stays too', async () => {
    const h = await refusing([])
    await choose(h)
    const hook = afterRequest(h, 0, async () => {
      await h.phone.update('recipes', 'R', { title: 'phone' })
      await ok(h.phone)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    expect(hook.ran()).toBe(true)
    await accept(h)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect([inZone(h, 'recipes:R'), inZone(h, 'recipes:oldR')]).toEqual([true, false])
  })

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

describe('a run that starts over still knows the whole zone (#436)', () => {
  it("an edited occurrence that CloudKit refuses, after a split here deleted its series: the series stays in iCloud for it, whatever others write", async () => {
    const weekly = { recurrence_rule: 'FREQ=WEEKLY' }
    let ran = 0
    for (let n = 0; ; n++) {
      const h = await house([event('S', weekly), event('O', { start_time: '2026-12-23T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-23T17:00:00' }), chore('c1')], [event('X')])
      await h.ipad.insert(...event('N', { ...weekly, start_time: '2026-12-01T17:00:00' }))
      await h.ipad.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-22T17:00:00' })
      await h.ipad.remove('events', 'S')
      await choose(h)
      h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:O', op: 'save', user: 'owner', times: 1_000_000 })
      const hook = afterRequest(h, n, async () => {
        await h.tablet.insert(...chore('new'))
        await ok(h.tablet)
      })
      expect(await h.ipad.upload(), `after request ${n}`).toEqual({ kind: 'uploaded' })
      h.ck.onAfter(null)
      if (!hook.ran()) break
      ran++
      expect([inZone(h, 'events:S'), inZone(h, 'events:O'), inZone(h, 'events:X')], `after request ${n}`).toEqual([true, true, false])
      h.ck.clearInjections()
      await h.ipad.update('events', 'O', { title: 'Shorter' })
      await syncUntilQuiet(all(h), 20)
      await expectOne(h, `after request ${n}`)
      expect([inZone(h, 'events:S'), inZone(h, 'events:O'), inZone(h, 'tasks:new')], `after request ${n}`).toEqual([false, true, true])
    }
    expect(ran).toBeGreaterThan(3)
  })

  it.each([
    ['a Replace', false],
    ['a merge after a backup was restored here', true],
  ])('a series that ends, that CloudKit refuses, and that the phone makes longer while %s runs: it stays longer', async (_what, merge) => {
    const until = (day: string) => ({ recurrence_rule: `FREQ=WEEKLY;UNTIL=${day}T235959Z` })
    // Z starts after the end of S, as the new series of a split does.
    const h = await house([event('F'), event('S', until('20261231')), event('Z', { recurrence_rule: 'FREQ=WEEKLY', start_time: '2027-02-02T17:00:00' })], [], 4)
    if (merge) {
      // Later here than in iCloud, so that the merge sends them.
      await h.ipad.update('events', 'F', { title: 'ipad' })
      await h.ipad.update('events', 'S', { title: 'ipad' })
      await importBackup(h.ipad.db, await exportJson(h.ipad.db))
    }
    expect((await h.ipad.engine.replace(zone, { merge })).kind).toBe('uploading')
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'owner', times: 1_000_000 })
    let held = false
    const hook = afterRequest(h, 0, async () => {
      await h.phone.update('events', 'S', until('20270630'))
      await h.phone.update('events', 'F', { title: 'phone' })
      await ok(h.phone)
      h.ck.onBefore(async (call) => {
        if (call.user === 'owner' && call.method === 'fetchChanges') held ||= !!(await h.ipad.kv('sync.heldBack'))?.includes('events:S')
      })
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    h.ck.onBefore(null)
    expect([hook.ran(), held]).toEqual([true, true])
    h.ck.clearInjections()
    h.ipad.remake({ build: '2' })
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect((await h.ipad.get('events', 'S'))?.recurrence_rule).toBe(until('20270630').recurrence_rule)
  })

  it('a record of a newer version of the app that the look before a deletion finds: the Replace pauses and deletes nothing', async () => {
    const h = await house([event('E')], [event('X')])
    const row = (await h.phone.get('events', 'E'))!
    await choose(h)
    let reads = 0
    h.ck.onBefore(async (call) => {
      // The second read is the look before X goes.
      if (call.user === 'owner' && call.method === 'fetchChanges' && ++reads === 2) putRow(h.ck, zone, 'events', { ...row, id: 'newer' }, '2026-12-02T09:00:00.000Z|other', 99)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    h.ck.onBefore(null)
    expect(reads).toBeGreaterThan(1)
    expect([inZone(h, 'events:X'), inZone(h, 'events:newer')]).toEqual([true, true])
  })
})

describe('a row that CloudKit refuses from the Replace, and that another device changes meanwhile (#436)', () => {
  const weekly = { recurrence_rule: 'FREQ=WEEKLY' }
  /**
   * CloudKit refuses the iPad's save of `refused`, until the Replace is done. The phone makes `change` and edits F after
   * request number `n`. When F's save then meets that edit, in the request with the refused one, both are decided again.
   */
  const refusing = async (n: number, shared: readonly Row[], refused: string, change: (h: House) => Promise<unknown>, here?: (h: House) => Promise<unknown>) => {
    const h = await house([event('F'), ...shared, chore('c1')], [chore('old1')], 4)
    await choose(h)
    await here?.(h)
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: refused, op: 'save', user: 'owner', times: 1_000_000 })
    const hook = afterRequest(h, n, async () => {
      await change(h)
      await h.phone.update('events', 'F', { title: 'phone' })
      await ok(h.phone)
    })
    expect(await h.ipad.upload(), `after request ${n}`).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    h.ck.clearInjections()
    h.ipad.remake({ build: '2' })
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, `after request ${n}`)
    return { h, ran: hook.ran() }
  }

  it('an edit made there stays', async () => {
    let n = 0
    for (; ; n++) {
      const { h, ran } = await refusing(n, [event('E')], 'events:E', (x) => x.phone.update('events', 'E', { title: 'phone' }))
      if (!ran) break
      expect(await titles(h, 'events', 'E'), `after request ${n}`).toEqual(['phone', 'phone', 'phone'])
    }
    expect(n).toBeGreaterThan(2)
  })

  it('an edited occurrence that a split there moved to a new series stays, although its old series is deleted', async () => {
    let n = 0
    for (; ; n++) {
      const { h, ran } = await refusing(
        n,
        [event('S', weekly), event('O', { start_time: '2026-12-23T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-23T17:00:00' })],
        'events:O',
        async (x) => {
          await x.phone.insert(...event('P', { ...weekly, start_time: '2026-12-01T17:00:00' }))
          await x.phone.update('events', 'O', { recurrence_parent_id: 'P', original_start: '2026-12-22T17:00:00' })
          await x.phone.remove('events', 'S')
        }
      )
      if (!ran) break
      expect((await h.phone.get('events', 'O'))?.recurrence_parent_id, `after request ${n}`).toBe('P')
    }
    expect(n).toBeGreaterThan(2)
  })

  it.each([['before the refusal', 0], ['between two refusals', 1]])('an edit made here %s, since the Replace was chosen, still counts as one', async (_when, at) => {
    let refusals = 0
    const { h } = await refusing(
      0,
      [event('E')],
      'events:E',
      async (x) => {
        await x.phone.update('events', 'E', { title: 'phone' })
        x.ck.onBefore(async (call) => {
          if (call.user === 'owner' && call.saves?.includes('events:E') && refusals++ === 0 && at === 1) await x.ipad.update('events', 'E', { title: 'ipad' })
        })
      },
      async (x) => (at === 0 ? x.ipad.update('events', 'E', { title: 'ipad' }) : undefined)
    )
    expect(refusals).toBeGreaterThan(1)
    expect(await titles(h, 'events', 'E')).toEqual(['ipad', 'ipad', 'ipad'])
  })

  it('a row that waits for a refused one, edited there before the Replace goes through the rows again: that edit stays', async () => {
    const h = await house([event('G'), list('L'), item('i', 'L'), chore('c1')], [])
    await h.ipad.insert(...list('N'))
    await h.ipad.update('list_items', 'i', { list_id: 'N' })
    await choose(h)
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'lists:N', op: 'save', user: 'owner', times: 1_000_000 })
    for (const d of all(h)) d.tick(HOUR)
    await h.phone.update('events', 'G', { title: 'phone' })
    await ok(h.phone)
    // It leaves G as the phone has it, and stops after the item's turn.
    let entries = 0
    h.ck.onBefore(async (call) => {
      if (call.user !== 'owner' || call.method !== 'modifyAtomic' || !h.ck.network) return
      entries = (await h.ipad.changeLog()).filter((e) => e.row_id === 'i').length
      if (entries > 1) h.ck.network = false
    })
    expect((await h.ipad.upload()).kind).toBe('error')
    h.ck.onBefore(null)
    h.ck.network = true
    expect(entries).toBeGreaterThan(1)
    // An edit of G here: the Replace goes through the rows from the start.
    await h.ipad.update('events', 'G', { title: 'ipad' })
    for (const d of all(h)) d.tick(HOUR)
    await h.phone.update('list_items', 'i', { text: 'phone' })
    await ok(h.phone)
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.clearInjections()
    h.ipad.remake({ build: '2' })
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect((await h.ipad.get('list_items', 'i'))?.text).toBe('phone')
    expect(await titles(h, 'events', 'G')).toEqual(['ipad', 'ipad', 'ipad'])
  })
})

describe('the iPad is suspended while it waits for the answer to its look (#436)', () => {
  it('an event edited meanwhile stays', async () => {
    const h = await house([event('E')], [event('X'), event('Zold')])
    await choose(h)
    let reads = 0
    h.ck.onAfter(async (call) => {
      // The first is the reading of the zone, the second the look before X goes, the first of the two.
      if (call.user !== h.ipad.user || call.method !== 'fetchChanges' || ++reads !== 2) return
      for (const d of all(h)) d.tick(5 * 60_000)
      await h.phone.update('events', 'X', { title: 'phone' })
      await ok(h.phone)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(await titles(h, 'events', 'X')).toEqual(['phone', 'phone', 'phone'])
    expect(inZone(h, 'events:Zold')).toBe(false)
  })
})

describe('the heartbeat between the look and the deletion (#436)', () => {
  it('the look took two minutes, so a heartbeat goes first: a chore edited while that one is sent stays', async () => {
    const h = await house([event('E')], [chore('X'), chore('Zold')])
    await choose(h)
    let reads = 0
    let edited = false
    h.ck.onAfter(async (call) => {
      if (call.user !== h.ipad.user) return
      // The first is the reading of the zone, the second the look before X goes, and the third repeats that slow look.
      if (call.method === 'fetchChanges' && ++reads === 2) for (const d of all(h)) d.tick(2 * 60_000)
      if (call.method !== 'saveMeta' || reads < 3 || edited) return
      edited = true
      expect(inZone(h, 'tasks:X')).toBe(true)
      for (const d of all(h)) d.tick(1000)
      await h.phone.update('tasks', 'X', { title: 'phone' })
      await ok(h.phone)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    expect(edited).toBe(true)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(await titles(h, 'tasks', 'X')).toEqual(['phone', 'phone', 'phone'])
    expect(inZone(h, 'tasks:Zold')).toBe(false)
  })
})

describe('a deletion that CloudKit refuses, with nothing else left to delete (#436)', () => {
  it.each([
    ['is edited on the phone', (h: House) => h.phone.update('events', 'X', { title: 'phone' }), 'events:X'],
    ['gets an edited occurrence on the phone', (h: House) => h.phone.insert(...event('O', { recurrence_parent_id: 'X', original_start: '2026-12-09T17:00:00' })), 'events:O'],
  ])('a series that %s after any request of the Replace but its last: that stays', async (_what, change, name) => {
    const stays: boolean[] = []
    for (let n = 0; ; n++) {
      const h = await house([event('E'), chore('c1')], [event('X', { recurrence_rule: 'FREQ=WEEKLY' })])
      h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:X', op: 'delete', user: 'owner', times: 1_000 })
      await choose(h)
      const hook = afterRequest(h, n, async () => {
        await change(h)
        await ok(h.phone)
      })
      expect(await h.ipad.upload(), `after request ${n}`).toEqual({ kind: 'uploaded' })
      h.ck.onAfter(null)
      if (!hook.ran()) break
      h.ck.clearInjections()
      h.ipad.remake({ build: '2' })
      await syncUntilQuiet(all(h), 20)
      await expectOne(h, `after request ${n}`)
      stays.push(inZone(h, 'events:X') && inZone(h, name))
    }
    expect(stays.length).toBeGreaterThan(2)
    expect(stays).not.toContain(false)
  })

  it('and nothing left to save after it: a series edited on the phone right after the refusal stays', async () => {
    const h = await house([event('E')], [event('X', { recurrence_rule: 'FREQ=WEEKLY' })])
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:X', op: 'delete', user: 'owner', times: 1_000 })
    await choose(h)
    // So the Replace leaves E as the phone has it.
    await h.phone.update('events', 'E', { title: 'phone' })
    await ok(h.phone)
    let edited = false
    h.ck.onAfter(async (call) => {
      if (edited || call.user !== h.ipad.user || call.method !== 'modifyAtomic' || !call.names?.includes('events:X')) return
      edited = true
      for (const d of all(h)) d.tick(1000)
      await h.phone.update('events', 'X', { title: 'phone' })
      await ok(h.phone)
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ck.onAfter(null)
    expect(edited).toBe(true)
    h.ck.clearInjections()
    h.ipad.remake({ build: '2' })
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
    expect(await titles(h, 'events', 'X')).toEqual(['phone', 'phone', 'phone'])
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

describe('a dinner deleted elsewhere while a merge runs, whose day another dinner took there (#436, #439)', () => {
  it.each([['later', '2026-12-01T09:30:00.000Z'], ['earlier', EARLY]])('edited here and planned %s than that one, after any request of the merge: that one keeps the day', async (_when, created) => {
    let n = 0
    for (; ; n++) {
      const h = await house([dinner('M', '2026-12-05', { created_at: created }), chore('c1')], [dinner('X', '2026-12-09', { created_at: '2026-12-01T09:15:00.000Z' })])
      await h.ipad.update('meals', 'M', { title: 'ipad' })
      await h.ipad.update('tasks', 'c1', { title: 'ipad' })
      for (const d of all(h)) d.tick(HOUR)
      expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
      const hook = afterRequest(h, n, async () => {
        await h.phone.remove('meals', 'M')
        await h.phone.update('meals', 'X', { date: '2026-12-05' })
        await ok(h.phone)
      })
      expect(await h.ipad.upload(), `after request ${n}`).toEqual({ kind: 'uploaded' })
      h.ck.onAfter(null)
      if (!hook.ran()) break
      await syncUntilQuiet(all(h), 20)
      await expectOne(h, `after request ${n}`)
      for (const d of all(h)) expect((await d.all('meals')).map((m) => `${String(m.id)} ${String(m.date)}`), `${d.name}, after request ${n}`).toEqual(['X 2026-12-05'])
    }
    expect(n).toBeGreaterThan(1)
  })
})

describe('the app starts again during a Replace or a merge, and compacts the change log (#436)', () => {
  const weekly = { recurrence_rule: 'FREQ=WEEKLY' }
  const refuse = (h: House, record: string, op: 'save' | 'delete') => h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record, op, user: 'owner', times: 1_000_000 })
  /** The iPad's upload loses its connection at its first request after `last` was answered. */
  const stopAfter = async (h: House, last: (call: { method: string; names?: string[]; saves?: string[] }) => boolean) => {
    let reached = false
    h.ck.onAfter((call) => {
      if (call.user === h.ipad.user && last(call)) reached = true
    })
    h.ck.onBefore((call) => {
      if (reached && call.user === h.ipad.user) h.ck.network = false
    })
    expect((await h.ipad.engine.run()).kind).toBe('error')
    h.ck.onAfter(null)
    h.ck.onBefore(null)
    h.ck.network = true
    expect(reached).toBe(true)
  }
  /** The app starts again and the upload goes on, now that CloudKit refuses nothing. */
  const goOn = async (h: House, meanwhile?: () => Promise<unknown>) => {
    await compactChangeLog(h.ipad.db, { threshold: 0 })
    h.ipad.remake()
    for (const d of all(h)) d.tick(HOUR)
    await meanwhile?.()
    h.ck.clearInjections()
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    h.ipad.remake({ build: '2' })
    for (const d of all(h)) d.tick(HOUR)
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')
  }

  it('a series deleted here before the Replace was chosen, whose deletion CloudKit refused, stays deleted when the phone edits it', async () => {
    const h = await house([event('E'), event('X', weekly), chore('c1'), chore('c2')], [])
    await h.ipad.remove('events', 'X')
    await choose(h)
    refuse(h, 'events:X', 'delete')
    await stopAfter(h, (call) => call.method === 'modifyAtomic' && !!call.names?.includes('events:X'))
    await goOn(h, async () => {
      await h.phone.update('events', 'X', { title: 'phone' })
      await ok(h.phone)
    })
    expect(inZone(h, 'events:X')).toBe(false)
  })

  it('a split made here before the merge was chosen, whose old series CloudKit refused, still ends that series', async () => {
    const h = await house([event('F')], [], 4)
    // S was made here while sync was off. An upload saved it, stopped, and sync was turned off again.
    await h.ipad.insert(...event('S', weekly))
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    await stopAfter(h, (call) => !!call.saves?.includes('events:S'))
    await turnOffSync(h.ipad.db)
    await ok(h.phone)
    for (const d of all(h)) d.tick(HOUR)
    await h.ipad.insert(...event('N', { ...weekly, start_time: '2027-01-05T17:00:00' }))
    await h.ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20270101T235959Z' })
    await h.ipad.update('events', 'F', { title: 'ipad' })
    for (const d of all(h)) d.tick(HOUR)
    expect((await h.ipad.engine.replace(zone, { merge: true })).kind).toBe('uploading')
    refuse(h, 'events:S', 'save')
    // The phone's edit of F makes the run decide again after the refusal, and there it stops.
    const hook = afterRequest(h, 0, async () => {
      await h.phone.update('events', 'S', { title: 'phone' })
      await h.phone.update('events', 'F', { title: 'phone' })
      await ok(h.phone)
      h.ck.onBefore((call) => {
        if (call.user === h.ipad.user && call.method === 'fetchMeta') h.ck.network = false
      })
    })
    expect((await h.ipad.engine.run()).kind).toBe('error')
    expect(hook.ran()).toBe(true)
    h.ck.onAfter(null)
    h.ck.onBefore(null)
    h.ck.network = true
    await goOn(h)
    expect(inZone(h, 'events:N')).toBe(true)
    for (const d of all(h)) expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('FREQ=WEEKLY;UNTIL=20270101T235959Z')
  })

  it.each([['has finished', false], ['was given up by turning sync off', true]])('once the upload %s, the log is compacted again', async (_when, off) => {
    const h = await house([chore('c1')], [])
    await choose(h)
    await uploadPart(h, 0)
    for (const title of ['a', 'b', 'c', 'd']) await h.ipad.update('tasks', 'c1', { title })
    const entries = async () => (await h.ipad.changeLog()).filter((e) => e.row_id === 'c1').length
    const before = await entries()
    expect(before).toBeGreaterThanOrEqual(4)
    expect(await compactChangeLog(h.ipad.db, { threshold: 0 })).toBe(0)
    expect(await entries()).toBe(before)
    if (off) await turnOffSync(h.ipad.db)
    else {
      expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
      await syncUntilQuiet(all(h), 20)
      for (const title of ['e', 'f', 'g', 'h']) await h.ipad.update('tasks', 'c1', { title })
    }
    expect(await compactChangeLog(h.ipad.db, { threshold: 0 })).toBeGreaterThan(0)
    expect(await entries()).toBeLessThanOrEqual(2)
  })
})

describe('what the looks cost (#436)', () => {
  // Nothing when nothing is deleted. Otherwise a request per 200 deletions, and one per 400 rows saved since the last look,
  // which its own change feed shows it again (some 700 bytes each): 11 more requests and 2.2 MB here.
  it.each([
    [3_000, 0, 1],
    [3_000, 600, 2 + 11],
  ])('%i rows here, and %i in iCloud that this device lacks: it reads the change feed %i times', async (rows, lacked, fetches) => {
    const h = await house([], [], 200)
    await h.ipad.db.tx(async (t) => {
      for (let i = 0; i < rows; i++) await t.run(`INSERT INTO events (id, household_id, title, start_time) VALUES (?, 'h1', ?, '2026-12-02T17:00:00')`, [`mine${i}`, `Football practice ${i}`])
    })
    const full = await h.phone.fullRow('recipes', { id: 'x', household_id: 'h1', title: 'A recipe' })
    for (let i = 0; i < lacked; i++) putRow(h.ck, zone, i % 2 ? 'recipes' : 'events', i % 2 ? { ...full, id: `old${i}` } : { ...(await h.ipad.get('events', 'mine0')), id: `old${i}` }, `${EARLY}|other`)
    await choose(h)
    const from = h.ck.calls.length
    let bytes = 0
    const fetch = h.ck.fetchChanges.bind(h.ck)
    h.ck.fetchChanges = async (...args) => {
      const r = await fetch(...args)
      bytes += JSON.stringify(r.records).length + JSON.stringify(r.deleted).length
      return r
    }
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(h.ck.calls.slice(from).filter((c) => c.method === 'fetchChanges')).toHaveLength(fetches)
    expect(bytes).toBeLessThan(lacked === 0 ? 10_000 : (rows + lacked) * 800)
  })
})

/** A small repeatable random generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Another range: SYNC_REPLACE_SEEDS=436001-436300. */
const [FROM, TO] = (process.env.SYNC_REPLACE_SEEDS || '436001-436030').split('-').map(Number)

describe('random writes of other devices between the requests of a Replace (#436)', () => {
  it.each(Array.from({ length: TO - FROM + 1 }, (_, i) => FROM + i))('seed %d: none is lost, what nobody touched is as on the replacing device, and every device ends the same', async (seed) => {
    const next = random(seed)
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    const h = await house(
      [chore('t1b'), chore('t2'), chore('t3'), event('e1'), event('e2'), person('p1', 'e1'), list('L1'), item('i1', 'L1'), item('i2', 'l1'), recipe('r1'), dinner('d1', '2026-12-05'), pantryItem('rice', 'Rice', '1')],
      [chore('x1'), chore('x2'), event('x3'), event('x4'), person('x5', 'x3'), list('x6'), list('x7'), item('x8', 'x6'), recipe('x9'), recipe('x10'), dinner('x11', '2026-12-06', { recipe_id: 'x9' }), pantryItem('flour', 'Flour', '2')],
      1 + Math.floor(next() * 4)
    )
    // What the iPad did while sync was off.
    const deletedHere = new Set<string>()
    for (const name of ['tasks:t2', 'events:e2', 'lists:L1', 'recipes:r1']) {
      const [table, id] = name.split(':')
      if (next() < 0.3) {
        await h.ipad.remove(table, id)
        deletedHere.add(name)
      } else if (next() < 0.4) await h.ipad.update(table, id, table === 'lists' ? { name: 'ipad' } : { title: 'ipad' })
    }
    if (deletedHere.has('lists:L1')) deletedHere.add('list_items:i1')
    await h.ipad.insert(...chore('new1'))
    await h.ipad.insert(...item('new2', 'l1'))
    await h.ipad.insert(...pantryItem('salt', 'Salt', '2'))
    // For the day of a dinner in iCloud: one of the two stays (8.5).
    const sameDay = next() < 0.5
    if (sameDay) await h.ipad.insert(...dinner('new3', '2026-12-06'))
    await choose(h)
    const before = new Set(h.ck.rowNames(zone))
    const lacked = [...before].filter((n) => /:x\d+$/.test(n))

    /** What others did since, that must be there at the end: the title of a row, or the list of an item. */
    const expected = new Map<string, Record<string, unknown>>()
    /** Rows others touched, or that one they touched names. */
    const touched = new Set<string>()
    const deleted = new Set<string>()
    const cups = new Map<string, number>()
    const sum = async (d: SimDevice, name: string) => (await d.all('pantry_items')).filter((p) => p.name === name).reduce((n, p) => n + Number(p.quantity), 0)
    const PARENT: Record<string, [string, string]> = { list_items: ['lists', 'list_id'], event_members: ['events', 'event_id'], meals: ['recipes', 'recipe_id'] }
    const touch = (name: string, row: Record<string, unknown>) => {
      touched.add(name)
      const parent = PARENT[name.split(':')[0]]
      if (parent && row[parent[1]]) touched.add(`${parent[0]}:${String(row[parent[1]])}`)
    }
    // In some of the seeds CloudKit refuses the saves of one row from the iPad's Apple ID until the Replace is done.
    // The tablet is on the same one, so only the phone writes then.
    const chance = random(seed + 1_000_000)
    const refused = chance() < 0.4 ? ['tasks:t1b', 'events:e1', 'recipes:r1', 'lists:L1'][Math.floor(chance() * 4)] : null
    if (refused) h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: refused, op: 'save', user: 'owner', times: 1_000_000 })
    let n = 0
    const write = async () => {
      const either = pick([h.phone, h.tablet])
      const d = refused ? h.phone : either
      const id = `${d.name}${++n}`
      const kind = pick(['pantry', 'pantry', 'add', 'child', 'child', 'edit', 'edit', 'edit', 'move', 'move', 'delete'])
      if (kind === 'pantry') {
        // Before it hears of an item of that name elsewhere. Once for each name: with three items of one name the amount
        // can be wrong without a Replace too (8.5, the known limits).
        const name = pick(['Flour', 'Salt', 'Honey'])
        if (cups.has(name)) return
        if ((await d.all('pantry_items')).some((p) => p.name === name)) return
        await d.insert(...pantryItem(id, name, '3', next() < 0.5 ? { created_at: EARLY } : {}))
        await ok(d)
        // The iPad's own salt may not be in iCloud yet.
        cups.set(name, name === 'Salt' ? 2 + 3 : await sum(d, name))
        return
      }
      await ok(d)
      const there = async (table: string) => (await d.all(table)).filter((r) => inZone(h, `${table}:${String(r.id)}`) && !deletedHere.has(`${table}:${String(r.id)}`))
      const save = async (table: string, row: Record<string, unknown>, want: Record<string, unknown>) => {
        await ok(d)
        const name = `${table}:${String(row.id)}`
        touch(name, (await d.get(table, String(row.id))) ?? row)
        const now = h.ck.rows(zone)[name] as Record<string, unknown> | undefined
        // Some changes wait for the Replace (8.1 step 2).
        if (now && Object.keys(want).every((c) => now[c] === want[c])) expected.set(name, { ...expected.get(name), ...want })
      }
      if (kind === 'add') {
        const row = pick([chore(id), event(id), recipe(id)])
        await d.insert(...row)
        await save(row[0], row[1], { title: id })
      } else if (kind === 'child') {
        const what = pick(['list_items', 'event_members'])
        const of = pick(await there(PARENT[what][0]))
        if (!of) return
        if (what === 'event_members' && (await d.all(what)).some((r) => r.event_id === of.id && r.member_id === 'm1')) return
        const row = what === 'list_items' ? item(id, String(of.id)) : person(id, String(of.id), 'm1')
        await d.insert(...row)
        await save(what, row[1], { [PARENT[what][1]]: of.id })
      } else if (kind === 'edit') {
        const table = pick(['tasks', 'events', 'recipes', 'meals'])
        const row = pick(await there(table))
        if (!row) return
        await d.update(table, String(row.id), { title: id })
        await save(table, row, { title: id })
      } else if (kind === 'move') {
        const table = pick(['list_items', 'meals'])
        const row = pick(await there(table))
        const to = pick(await there(PARENT[table][0]))
        if (!row || !to) return
        await d.update(table, String(row.id), { [PARENT[table][1]]: to.id })
        await save(table, row, { [PARENT[table][1]]: to.id })
      } else {
        const table = pick(['tasks', 'events', 'lists', 'recipes'])
        const row = pick(await there(table))
        if (!row || row.id === 'l1') return
        await d.remove(table, String(row.id))
        await ok(d)
        deleted.add(`${table}:${String(row.id)}`)
      }
    }
    let busy = false
    const stopAt = next() < 0.4 ? Math.floor(next() * 12) : -1
    let requests = 0
    // Before any request of the iPad but one that deletes: what comes between its look and the deletion is a known limit.
    h.ck.onBefore(async (call) => {
      if (busy || call.user !== 'owner') return
      if (call.method === 'modifyAtomic' && requests++ === stopAt) h.ck.network = false
      if (!h.ck.network || (call.names?.length ?? 0) > (call.saves?.length ?? 0) || n > 14 || next() < 0.6) return
      busy = true
      const at = Math.max(...all(h).map((d) => d.clock)) + 1000
      for (const d of all(h)) d.clock = at
      await write()
      busy = false
    })
    let runs = 0
    while ((await h.ipad.engine.run()).kind !== 'uploaded') {
      h.ck.network = true
      expect(++runs).toBeLessThan(6)
    }
    h.ck.onBefore(null)
    if (refused) {
      h.ck.clearInjections()
      h.ipad.remake({ build: '2' })
    }
    await syncUntilQuiet(all(h), 20)
    await expectOne(h, 'at the end')

    const rows = h.ck.rows(zone) as Record<string, Record<string, unknown>>
    for (const [name, want] of expected) {
      const parent = PARENT[name.split(':')[0]]
      if (deleted.has(name) || (name === 'meals:x11' && sameDay) || (parent && [...deleted].some((x) => x.startsWith(`${parent[0]}:`)))) continue
      expect(rows[name], name).toMatchObject(want)
    }
    for (const [name, total] of cups) expect(await sum(h.phone, name), name).toBe(total)
    for (const name of deletedHere) expect(rows[name], `${name}, deleted on the iPad`).toBeUndefined()
    for (const name of lacked) if (!touched.has(name) && !/meals|pantry/.test(name)) expect(rows[name], `${name}, which nobody touched`).toBeUndefined()
    for (const name of ['tasks:t1b', 'tasks:new1', 'events:e1', 'lists:l1']) if (!deleted.has(name)) expect(rows[name], name).toBeDefined()
  })
})
