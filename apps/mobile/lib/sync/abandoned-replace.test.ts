/**
 * A Replace on another device that stops (docs/specs/household-sync.md 8.1 step 2, 8.4, 8.5, 11.2, #413): what waits
 * for it goes after about a day, a Replace that goes on after that loses nothing, and the smaller rules around the
 * wait: a row whose winner went with its parent, a pantry item iCloud never had, a renamed one, and the status.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { expandEventRows } from '../recurrence'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, syncUntilQuiet, type SimDevice } from './testing/device'
import { countLines, turnOffQuestion } from './sharing-copy'
import { readStatus, turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

type Row = [table: string, row: Record<string, unknown>]

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const EARLY = '2026-12-01T09:00:00.000Z'
const LATER = '2026-12-01T12:00:00.000Z'

const nameOf = ([table, row]: Row) => `${table}:${String(row.id)}`
const event = (id: string, extra: Record<string, unknown> = {}): Row => ['events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', ...extra }]
const eventMember = (id: string, of: string, member = 'm2'): Row => ['event_members', { id, event_id: of, member_id: member }]
const chore = (id: string): Row => ['tasks', { id, household_id: 'h1', title: id }]
const assigned = (id: string, to: string, member = 'm2'): Row => ['task_members', { id, task_id: to, member_id: member }]
const dinner = (id: string, date = '2026-12-02', extra: Record<string, unknown> = {}): Row => ['meals', { id, household_id: 'h1', date, meal_type: 'dinner', title: id, ...extra }]
const pantryItem = (id: string, name: string, quantity: string, extra: Record<string, unknown> = {}): Row => [
  'pantry_items',
  { id, household_id: 'h1', name, name_key: name.toLowerCase(), quantity, unit: 'cup', ...extra },
]

async function has(d: SimDevice, name: string): Promise<boolean> {
  const [table, id] = name.split(':')
  return (await d.get(table, id)) !== null
}
const pantry = async (d: SimDevice) => (await d.all('pantry_items')).map((r) => `${String(r.id)} ${String(r.name)} ${String(r.quantity)}`)
const log = async (d: SimDevice) => [...new Set((await d.changeLog()).map((e) => `${e.op} ${e.table_name}:${e.row_id}`))].sort()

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

const ok = async (d: SimDevice) => expect((await d.sync()).kind, d.name).toBe('ok')
const claim = async (h: House) => expect((await h.ipad.engine.replace(h.zone)).kind).toBe('uploading')
const upload = async (h: House) => expect((await h.ipad.upload()).kind).toBe('uploaded')

/** The iPad's upload loses its connection after `requests` that change the zone. False when it needed no more than that. */
async function uploadPart(h: House, requests: number): Promise<boolean> {
  let done = 0
  h.ck.onBefore(async (call) => {
    if (call.method === 'modifyAtomic' && done++ === requests) h.ck.network = false
  })
  const r = await h.ipad.upload()
  h.ck.onBefore(null)
  h.ck.network = true
  expect(['error', 'uploaded']).toContain(r.kind)
  return r.kind === 'error'
}

/** Time goes by on every device; `syncing` sync every hour. */
async function hours(h: House, n: number, syncing: readonly SimDevice[]) {
  for (let i = 0; i < n; i++) {
    for (const d of [h.ipad, h.phone, h.tablet]) d.tick(HOUR)
    for (const d of syncing) await ok(d)
  }
}

/** Sync until a push finds no network: at once, or after the full fetch such a deletion may have to wait for. */
async function failedPush(h: House, d: SimDevice) {
  h.ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: d.user })
  let r = await d.sync()
  if (r.kind === 'ok') r = await d.sync()
  expect(r.kind).toBe('error')
}

/** Every device that syncs and the zone have `names` and none of `not`, and nothing waits. */
async function expectRows(h: House, names: readonly string[], not: readonly string[] = [], devices: readonly SimDevice[] = [h.ipad, h.phone, h.tablet]) {
  await syncUntilQuiet(devices, 20)
  const all = [...names, ...not]
  expect(all.filter((n) => h.ck.rowNames(h.zone).includes(n)), 'the zone').toEqual(names)
  for (const d of devices) {
    const here: string[] = []
    for (const n of all) if (await has(d, n)) here.push(n)
    expect(here, d.name).toEqual(names)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.kv(KV_KEYS.syncFollowedDeletions), d.name).toBeNull()
  }
}

/**
 * The phone deletes a chore, and a dinner with its event, that the iPad and the tablet have someone on; the iPad turns
 * sync off, and the tablet's push of the deletions that follow fails. A person on the tablet deleted both too, so what
 * they do next in those tables waits as well.
 */
const GONE: Row[] = [chore('P'), assigned('xP', 'P'), dinner('M'), event('E', { meal_id: 'M' }), eventMember('y', 'E')]
async function deletedElsewhere(ipadBatch = 2): Promise<House> {
  const h = await threeDevices([...GONE, chore('Q'), assigned('xQ', 'Q'), dinner('M2', '2026-12-03'), event('F'), eventMember('f', 'F'), event('G')], ipadBatch)
  await turnOffSync(h.ipad.db)
  await h.tablet.remove('meals', 'M')
  await h.tablet.remove('tasks', 'P')
  for (const n of ['tasks:P', 'meals:M']) h.ck.remove(h.zone, n)
  await failedPush(h, h.tablet)
  return h
}
/** What a person does on the tablet meanwhile. */
const ADDED: Row[] = [dinner('New', '2026-12-10'), event('NewE', { meal_id: 'New' }), eventMember('NewA', 'NewE', 'm1'), chore('T9'), assigned('T9a', 'T9', 'm1'), event('Dentist'), eventMember('Da', 'Dentist', 'm1')]
async function life(d: SimDevice) {
  for (const row of ADDED) await d.insert(...row)
  await d.insert('list_items', { id: 'eggs', list_id: 'l1', text: 'Eggs' })
  await d.insert(...pantryItem('rice', 'Rice', '1'))
  await d.remove('events', 'G')
  await d.remove('tasks', 'Q')
}
const LIFE = [...ADDED.map(nameOf), 'list_items:eggs', 'pantry_items:rice']

interface FoldCase {
  name: string
  seed: Row[]
  winner: Row
  loser: Row
  under: Row[]
}
const FOLDS: FoldCase[] = [
  { name: 'two dinners on one day', seed: [], winner: dinner('pizza', undefined, { created_at: LATER }), loser: dinner('tacos'), under: [event('E', { meal_id: 'tacos' }), eventMember('x', 'E')] },
  { name: 'two events of one dinner', seed: [dinner('M')], winner: event('E1', { meal_id: 'M', created_at: LATER }), loser: event('E2', { meal_id: 'M' }), under: [eventMember('x', 'E2')] },
  { name: 'one person on an event twice', seed: [event('P')], winner: eventMember('a', 'P'), loser: eventMember('b', 'P'), under: [] },
  { name: 'one person on a chore twice', seed: [chore('P')], winner: assigned('a', 'P'), loser: assigned('b', 'P'), under: [] },
  { name: 'one pantry item twice', seed: [], winner: pantryItem('a', 'Flour', '1', { created_at: EARLY }), loser: pantryItem('b', 'Flour', '2'), under: [] },
  {
    name: 'one chore done twice on a day',
    seed: [chore('P')],
    winner: ['task_completions', { id: 'a', task_id: 'P', member_id: 'm2', completed_at: '2026-12-01T17:00:00.000Z', status: 'done' }],
    loser: ['task_completions', { id: 'b', task_id: 'P', member_id: 'm2', completed_at: '2026-12-01T18:00:00.000Z', status: 'done' }],
    under: [],
  },
]
const PANTRY = FOLDS[4]

/** The tablet found the two on one key, and its deletion of the one that lost is not sent. The iPad, now off, has that one only. */
async function folded(c: FoldCase, opts: { ipadBatch?: number } = {}) {
  const h = await threeDevices(c.seed, opts.ipadBatch)
  await h.phone.insert(...c.winner)
  let made = false
  h.ck.onBefore(async (call) => {
    if (made || call.method !== 'modifyAtomic') return
    made = true
    for (const row of [c.loser, ...c.under]) await h.tablet.insert(...row)
    await ok(h.tablet)
    await ok(h.ipad)
    await turnOffSync(h.ipad.db)
  })
  await ok(h.phone)
  h.ck.onBefore(null)
  await failedPush(h, h.tablet)
  return { ...h, lost: [c.loser, ...c.under].map(nameOf), winner: nameOf(c.winner) }
}

describe('a Replace that its device never finishes', () => {
  it('what waits on the tablet goes after about a day, and not before', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    await turnOffSync(h.ipad.db)
    await life(h.tablet)
    await ok(h.tablet)
    const waiting = await log(h.tablet)
    expect(waiting).toEqual(expect.arrayContaining(['D task_members:xP', 'D event_members:y', 'I task_members:T9a', 'D events:G', 'D tasks:Q']))
    await hours(h, 23, [h.tablet])
    expect(await log(h.tablet)).toEqual(waiting)
    await hours(h, 2, [h.tablet])
    await expectRows(h, [...LIFE, 'events:F', 'event_members:f'], [...GONE.map(nameOf), 'events:G', 'tasks:Q', 'task_members:xQ'], [h.tablet, h.phone])
    // Later changes do not wait again.
    await h.phone.remove('events', 'F')
    await h.tablet.insert(...eventMember('late', 'F', 'm1'))
    h.ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic') h.ck.onBefore(null)
    })
    await ok(h.phone)
    await expectRows(h, [], ['events:F', 'event_members:f', 'event_members:late'], [h.phone, h.tablet])
  })

  it.each(FOLDS.map((c) => [c.name, c] as const))('%s: the deletion of the one that lost goes too', async (_name, c) => {
    const h = await folded(c)
    await claim(h)
    await turnOffSync(h.ipad.db)
    await hours(h, 23, [h.tablet])
    expect(await log(h.tablet)).toEqual(expect.arrayContaining(h.lost.map((n) => `D ${n}`)))
    await hours(h, 2, [h.tablet])
    await expectRows(h, [h.winner], h.lost, [h.tablet, h.phone])
    if (c === PANTRY) expect(await pantry(h.phone)).toEqual(['a Flour 3'])
  })

  it('a pantry item changed again while its merge waits: the last amount reaches the other device', async () => {
    const h = await folded(PANTRY)
    await claim(h)
    await turnOffSync(h.ipad.db)
    await ok(h.tablet)
    await h.tablet.update('pantry_items', 'a', { quantity: '7' })
    await hours(h, 25, [h.tablet])
    await syncUntilQuiet([h.tablet, h.phone])
    expect(await pantry(h.phone)).toEqual(['a Flour 7'])
    expect(await log(h.tablet)).toEqual([])
  })

  it("stopped anywhere: a row the Replace had brought back keeps what goes with it, although iCloud's change feed does not show that again", async () => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await deletedElsewhere(1)
      await claim(h)
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 25, [h.tablet, h.phone])
      await syncUntilQuiet([h.tablet, h.phone])
      for (const d of [h.tablet, h.phone]) {
        expect(await d.changeLog(), `${d.name}, stopped after ${requests}`).toEqual([])
        for (const [parent, child] of [['tasks:P', 'task_members:xP'], ['events:E', 'event_members:y']]) {
          expect(await has(d, child), `${child} on ${d.name}, stopped after ${requests}`).toBe(await has(d, parent))
        }
      }
    }
    expect(stops).toBeGreaterThan(10)
  })

  it('a device that wrote sync.replacing before there was a limit starts counting now', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    await turnOffSync(h.ipad.db)
    await ok(h.tablet)
    await h.tablet.db.run('UPDATE kv SET value = ? WHERE key = ?', ['1', KV_KEYS.syncReplacing])
    await hours(h, 20, [h.tablet])
    expect(await log(h.tablet)).toContain('D task_members:xP')
    await hours(h, 5, [h.tablet])
    await expectRows(h, [], GONE.map(nameOf), [h.tablet, h.phone])
  })

  it('a device that joined during it waits as long', async () => {
    const h = await deletedElsewhere()
    // The household is checked, then the Replace is claimed, then the join reads the zone.
    let claimed = false
    h.ck.onBefore(async (call) => {
      if (claimed || call.method !== 'fetchChanges') return
      claimed = true
      await claim(h)
    })
    const late = await makeDevice(h.ck, { name: 'late', user: 'owner', scope: 'private', start: h.tablet.iso() })
    expect((await late.engine.join(h.zone)).kind).toBe('joined')
    h.ck.onBefore(null)
    await turnOffSync(h.ipad.db)
    expect(await log(late)).toContain('D task_members:xP')
    for (let i = 0; i < 23; i++) {
      late.tick(HOUR)
      await ok(late)
    }
    expect(await log(late)).toContain('D task_members:xP')
    for (let i = 0; i < 2; i++) {
      late.tick(HOUR)
      await ok(late)
    }
    expect(await log(late)).toEqual([])
  })
})

describe('how long a device waits', () => {
  it("the Replace shows it is still going, or is started again: the day starts again", async () => {
    const h = await deletedElsewhere(1)
    await claim(h)
    await hours(h, 20, [h.tablet])
    // The iPad sends one row and is suspended again.
    expect(await uploadPart(h, 1)).toBe(true)
    await hours(h, 20, [h.tablet])
    expect(await log(h.tablet)).toContain('D task_members:xP')
    await upload(h)
    await expectRows(h, GONE.map(nameOf))
  })

  it('a full fetch (an expired token) brings the same Meta again, which is no sign of life', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    await turnOffSync(h.ipad.db)
    await hours(h, 15, [h.tablet])
    h.ck.expireTokens(h.zone)
    await hours(h, 10, [h.tablet])
    await expectRows(h, [], GONE.map(nameOf), [h.tablet, h.phone])
  })

  it.each([[365 * DAY], [-365 * DAY], [2 * DAY]])("the replacing device's clock is wrong by %i ms: nothing changes", async (wrong) => {
    const h = await deletedElsewhere(1)
    h.ipad.clock += wrong
    await claim(h)
    await hours(h, 12, [h.tablet])
    expect(await log(h.tablet)).toContain('D task_members:xP')
    await uploadPart(h, 3)
    await hours(h, 12, [h.tablet])
    expect(await log(h.tablet)).toContain('D task_members:xP')
    await upload(h)
    await expectRows(h, GONE.map(nameOf))
  })

  it.each([[365 * DAY], [-365 * DAY]])("the waiting device's clock jumps by %i ms in the middle of a Replace: it still waits, and still ends", async (jump) => {
    for (const finished of [true, false]) {
      const h = await deletedElsewhere()
      await claim(h)
      await ok(h.tablet)
      h.tablet.clock += jump
      await ok(h.tablet)
      await ok(h.tablet)
      await hours(h, 10, [h.tablet])
      expect(await log(h.tablet), `finished ${finished}`).toContain('D task_members:xP')
      if (finished) {
        await upload(h)
        await expectRows(h, GONE.map(nameOf))
      } else {
        await turnOffSync(h.ipad.db)
        await hours(h, 15, [h.tablet])
        expect(await log(h.tablet)).toEqual([])
      }
    }
  })

  it.each([
    ['the replacing device', 365 * DAY],
    ['the replacing device', -365 * DAY],
    ['the waiting device', 365 * DAY],
    ['the waiting device', -365 * DAY],
  ])('the clock of %s is wrong by %i ms all the time: an abandoned Replace is waited for a day, and one with a sign of life longer', async (who, wrong) => {
    for (const alive of [false, true]) {
      const h = await deletedElsewhere(1)
      if (who === 'the replacing device') h.ipad.clock += wrong
      else h.tablet.clock += wrong
      await claim(h)
      await hours(h, 20, [h.tablet])
      if (alive) await uploadPart(h, 1)
      await hours(h, 3, [h.tablet])
      expect(await log(h.tablet), `alive ${alive}`).toContain('D task_members:xP')
      await hours(h, 3, [h.tablet])
      if (alive) expect(await log(h.tablet)).toContain('D task_members:xP')
      else expect(await log(h.tablet)).toEqual([])
      if (!alive) continue
      await hours(h, 20, [h.tablet])
      expect(await log(h.tablet)).toEqual([])
    }
  })

  it('after an update from a build before #413, the first Meta in the change feed is a sign of life too', async () => {
    const h = await deletedElsewhere(1)
    await claim(h)
    await ok(h.tablet)
    await h.tablet.db.run(`UPDATE kv SET value = '1' WHERE key = 'sync.replacing'`)
    await hours(h, 15, [h.tablet])
    await uploadPart(h, 1)
    await hours(h, 15, [h.tablet])
    expect(await log(h.tablet)).toContain('D task_members:xP')
    await hours(h, 11, [h.tablet])
    expect(await log(h.tablet)).toEqual([])
  })

  it('a phone opened once a day sends what waits after a few days, never at the first look', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    await turnOffSync(h.ipad.db)
    h.tablet.tick(30 * DAY)
    await ok(h.tablet)
    await ok(h.tablet)
    expect(await log(h.tablet)).toContain('D task_members:xP')
    let days = 0
    while ((await log(h.tablet)).length > 0) {
      expect(++days).toBeLessThan(5)
      h.tablet.tick(DAY)
      await ok(h.tablet)
    }
    expect(days).toBeGreaterThan(1)
  })
})

describe('a Replace that goes on after the others stopped waiting', () => {
  it.each([['the tablet'], ['the tablet, and the phone two days later'], ['both']])('stopped anywhere, %s sent what waited: every device ends with all of it', async (who) => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await deletedElsewhere(1)
      await claim(h)
      const stopped = await uploadPart(h, requests)
      if (!stopped) break
      stops++
      // Both hold deletions that followed: the phone adds someone to a chore the iPad does not know was deleted.
      await ok(h.tablet)
      await life(h.tablet)
      await hours(h, 26, who === 'both' ? [h.tablet, h.phone] : [h.tablet])
      if (who.includes('later')) {
        await h.phone.insert('list_items', { id: 'later', list_id: 'l1', text: 'Milk' })
        await hours(h, 48, [h.phone])
      }
      await upload(h)
      // The rows of the iPad, those people added since it began, and none lost: also those that had waited.
      await expectRows(h, [...GONE.map(nameOf), ...LIFE, 'events:F', 'event_members:f', 'meals:M2', ...(who.includes('later') ? ['list_items:later'] : [])])
    }
    expect(stops).toBeGreaterThan(10)
  })

  it.each(FOLDS.map((c) => [c.name, c] as const))('%s, stopped anywhere, and the deletion of the one that lost sent: the one the iPad has is there', async (_name, c) => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await folded(c, { ipadBatch: 1 })
      await claim(h)
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 26, [h.tablet])
      expect(await log(h.tablet)).toEqual([])
      await upload(h)
      if (c === PANTRY) {
        // Which of the two is left depends on what the tablet had sent. The amount is never less than the iPad's, nor counted twice.
        await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
        const left = await pantry(h.ipad)
        expect([['a Flour 3'], ['b Flour 2']], `stopped after ${requests}`).toContainEqual(left)
        for (const d of [h.phone, h.tablet]) expect(await pantry(d)).toEqual(left)
      } else if (c.seed.length > 0 && c.under.length === 0 && h.ck.rowNames(h.zone).includes(h.winner)) {
        // The Replace had saved the one that lost and not deleted the winner yet, and the tablet deleted the one that lost: the winner stays.
        await expectRows(h, [h.winner], h.lost)
      } else await expectRows(h, h.lost, [h.winner])
    }
    expect(stops).toBeGreaterThan(5)
  })

  it.each(FOLDS.map((c) => [c.name, c] as const))('%s: the winner made after the Replace had saved the other, whose deletion was sent: one of them is left', async (_name, c) => {
    const h = await threeDevices(c.seed)
    await turnOffSync(h.ipad.db)
    for (const row of [c.loser, ...c.under]) await h.ipad.insert(...row)
    await claim(h)
    // The Replace saves everything, and stops before it says so.
    h.ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && h.ck.rowNames(h.zone).includes(nameOf(c.under.at(-1) ?? c.loser))) h.ck.network = false
    })
    expect((await h.ipad.upload()).kind).toBe('error')
    h.ck.onAfter(null)
    h.ck.network = true
    await h.phone.insert(...c.winner)
    await hours(h, 26, [h.phone, h.tablet])
    expect(h.ck.rowNames(h.zone)).toContain(nameOf(c.winner))
    expect(h.ck.rowNames(h.zone)).not.toContain(nameOf(c.loser))
    await upload(h)
    await expectRows(h, [nameOf(c.winner)], [c.loser, ...c.under].map(nameOf))
    if (c === PANTRY) for (const d of [h.ipad, h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Flour 3'])
  })

  it('a pantry item added during it takes the amount of the one the iPad has not sent again: counted once', async () => {
    const h = await threeDevices([])
    // The iPad's flour is in iCloud before the phone hears of it.
    await h.ipad.insert(...pantryItem('b', 'Flour', '2'))
    await ok(h.ipad)
    await turnOffSync(h.ipad.db)
    await claim(h)
    await h.phone.insert(...pantryItem('a', 'Flour', '1', { created_at: EARLY }))
    await hours(h, 26, [h.phone, h.tablet])
    expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    for (const d of [h.ipad, h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Flour 3'])
  })

  it('a pantry item the iPad has, which took the amount of one added during it, or was changed: that stays', async () => {
    for (const name of ['Flour', 'Rye']) {
      const h = await threeDevices([pantryItem('a', 'Flour', '1', { created_at: EARLY }), pantryItem('o', 'Oats', '4')])
      await turnOffSync(h.ipad.db)
      await claim(h)
      // Changed on the iPad since: its own version goes.
      await h.ipad.update('pantry_items', 'o', { quantity: '3' })
      await h.phone.insert(...pantryItem('b', 'Flour', '2')).catch(() => undefined)
      putRow(h.ck, h.zone, 'pantry_items', { ...(await h.phone.get('pantry_items', 'a'))!, id: 'b', quantity: '2', created_at: LATER }, `${h.phone.iso()}|other`)
      await h.phone.update('pantry_items', 'o', { quantity: '9' })
      await hours(h, 26, [h.phone, h.tablet])
      expect(await pantry(h.tablet)).toEqual(['a Flour 3', 'o Oats 9'])
      if (name === 'Rye') await h.phone.update('pantry_items', 'a', { name, name_key: 'rye' })
      await ok(h.phone)
      await upload(h)
      await syncUntilQuiet([h.ipad, h.phone, h.tablet])
      for (const d of [h.ipad, h.phone, h.tablet]) expect(await pantry(d)).toEqual([`a ${name} 3`, 'o Oats 3'])
    }
  })

  it('a pantry item of the iPad that iCloud never took, and one of the same name added during the Replace: both amounts count', async () => {
    const h = await threeDevices([])
    await turnOffSync(h.ipad.db)
    await h.ipad.insert(...pantryItem('b', 'Flour', '2'))
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'pantry_items:b', op: 'save', user: 'owner', times: 1_000 })
    await claim(h)
    await upload(h)
    // Held back: its insert is no longer in the log. The person starts another Replace.
    expect(await log(h.ipad)).toEqual(['U pantry_items:b'])
    await turnOffSync(h.ipad.db)
    h.ck.clearInjections()
    await claim(h)
    await h.phone.insert(...pantryItem('a', 'Flour', '1', { created_at: EARLY }))
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    for (const d of [h.ipad, h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Flour 3'])
  })

  it('the iPad is suspended for two days between two requests of one run: the same', async () => {
    const h = await threeDevices([])
    await h.ipad.insert(...pantryItem('b', 'Flour', '2'))
    await ok(h.ipad)
    await turnOffSync(h.ipad.db)
    h.ipad.remake({ batchSize: 1 })
    await claim(h)
    let slept = false
    h.ck.onAfter(async (call) => {
      if (slept || call.method !== 'modifyAtomic') return
      slept = true
      await h.phone.insert(...pantryItem('a', 'Flour', '1', { created_at: EARLY }))
      await hours(h, 48, [h.phone, h.tablet])
      expect(await pantry(h.tablet)).toEqual(['a Flour 3'])
    })
    await upload(h)
    h.ck.onAfter(null)
    expect(slept).toBe(true)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    for (const d of [h.ipad, h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Flour 3'])
  })

  it('what the iPad does not have, and nobody touched since it began, is deleted, as the question said', async () => {
    const h = await threeDevices([event('F')], 1)
    await turnOffSync(h.ipad.db)
    await h.phone.insert(...event('Old'))
    await h.phone.insert(...eventMember('oldA', 'Old'))
    await ok(h.phone)
    await claim(h)
    await uploadPart(h, 4)
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await expectRows(h, ['events:F'], ['events:Old', 'event_members:oldA'])
  })

  it('what a person deletes on the iPad while its Replace is stopped stays deleted, also when another device changes it', async () => {
    const h = await threeDevices([event('F'), eventMember('f', 'F')], 1)
    await turnOffSync(h.ipad.db)
    await claim(h)
    const before = h.ck.calls.filter((c) => c.method === 'modifyAtomic').length
    await upload(h)
    const total = h.ck.calls.filter((c) => c.method === 'modifyAtomic').length - before
    const g = await threeDevices([event('F'), eventMember('f', 'F')], 1)
    await turnOffSync(g.ipad.db)
    await claim(g)
    // Everything is saved, except the last row.
    expect(await uploadPart(g, total - 1)).toBe(true)
    await g.ipad.remove('events', 'F')
    await g.phone.update('events', 'F', { title: 'Renamed' })
    await ok(g.phone)
    await upload(g)
    await expectRows(g, [], ['events:F', 'event_members:f'])
  })

  it('changes made meanwhile to rows the iPad has too stay, those that had waited and any other, from any request on', async () => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await deletedElsewhere(1)
      await claim(h)
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 1, [])
      await ok(h.tablet)
      // The dinner's save waits with the deletion of another; the others go at once.
      await h.tablet.update('meals', 'M2', { title: 'Tacos', date: '2026-12-04' })
      await h.tablet.update('events', 'G', { title: 'Moved', start_time: '2026-12-09T17:00:00' })
      await h.tablet.insert('recipes', { id: 'R', household_id: 'h1', title: 'Pie' })
      await h.phone.update('tasks', 'Q', { title: 'Dishes' })
      await h.phone.update('households', 'h1', { name: 'Casa' })
      await h.ipad.update('events', 'F', { title: 'Changed on the iPad' })
      await hours(h, 26, [h.tablet, h.phone])
      await h.tablet.update('meals', 'M2', { recipe_id: 'R' })
      await ok(h.tablet)
      await upload(h)
      await expectRows(h, ['meals:M2', 'events:G', 'tasks:Q', 'recipes:R', 'tasks:P', 'task_members:xP'])
      for (const d of [h.ipad, h.phone, h.tablet]) {
        const at = `${d.name}, stopped after ${requests}`
        expect(await d.get('meals', 'M2'), at).toMatchObject({ title: 'Tacos', date: '2026-12-04', recipe_id: 'R' })
        expect(await d.get('events', 'G'), at).toMatchObject({ title: 'Moved', start_time: '2026-12-09T17:00:00' })
        expect(await d.get('events', 'F'), at).toMatchObject({ title: 'Changed on the iPad' })
        expect(await d.get('tasks', 'Q'), at).toMatchObject({ title: 'Dishes' })
        expect(await d.get('households', 'h1'), at).toMatchObject({ name: 'Casa' })
      }
    }
    expect(stops).toBeGreaterThan(10)
  })

  it('a change made meanwhile to a row that a person changes here too, a member removed here, and a chore given to one the iPad deletes', async () => {
    const h = await threeDevices([chore('P'), chore('Q'), assigned('xQ', 'Q'), event('E'), eventMember('y', 'E')])
    await turnOffSync(h.ipad.db)
    await h.ipad.update('members', 'm2', { deleted_at: '2026-12-01T12:00:00.000Z' })
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('members', 'm2', { name: 'Robin' })
    await h.phone.update('tasks', 'P', { title: 'Phone' })
    await hours(h, 26, [h.phone, h.tablet])
    await h.ipad.update('tasks', 'P', { title: 'iPad' })
    // The row the phone's version now goes with was there before the Replace, and a person deletes it on the iPad.
    await h.phone.update('task_members', 'xQ', { task_id: 'P' })
    await ok(h.phone)
    await h.ipad.remove('tasks', 'P')
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('members', 'm2'))?.deleted_at, d.name).toBe('2026-12-01T12:00:00.000Z')
      expect(await d.get('tasks', 'P'), d.name).toBeNull()
      expect(await d.get('task_members', 'xQ'), d.name).toMatchObject({ task_id: 'Q' })
    }
  })

  it('a row others changed and later deleted while the Replace was stopped twice stays deleted, with what is under it, from any request on', async () => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await threeDevices([chore('P'), assigned('xP', 'P'), event('E'), eventMember('y', 'E'), dinner('M')], 1)
      await turnOffSync(h.ipad.db)
      await claim(h)
      await hours(h, 1, [])
      await h.phone.update('tasks', 'P', { title: 'Phone' })
      await h.phone.update('events', 'E', { title: 'Phone' })
      await hours(h, 26, [h.phone, h.tablet])
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 1, [h.phone])
      await h.phone.remove('tasks', 'P')
      await h.phone.remove('events', 'E')
      await ok(h.phone)
      await upload(h)
      if (requests > 0) await expectRows(h, ['meals:M'], ['tasks:P', 'task_members:xP', 'events:E', 'event_members:y'])
      else await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
    }
    expect(stops).toBeGreaterThan(3)
  })

  it.each([
    ['later than', 5, 0, 'iPad', '9'],
    ['earlier than', 0, 5, 'phone', '4'],
    ['later than, on a clock a year ahead,', 5, 365 * DAY, 'iPad', '9'],
    ['earlier than, on a clock a year ahead,', 0, 365 * DAY, 'iPad', '9'],
    ['later than, on a clock a year behind,', 5, -365 * DAY, 'phone', '4'],
  ] as const)('an edit made on the iPad while sync was off, %s one the phone sends only after the Replace was chosen: the later one by its stamp stays', async (what, wait, shift, title, quantity) => {
    for (const stopped of [false, true]) {
      const h = await threeDevices([chore('T'), event('E'), pantryItem('p', 'Flour', '5')], 1)
      await turnOffSync(h.ipad.db)
      if (what.includes('clock')) h.ipad.clock += shift
      await hours(h, 1, [])
      const edits = [
        async () => {
          await h.phone.update('events', 'E', { title: 'phone' })
          await h.phone.update('pantry_items', 'p', { quantity: '4' })
        },
        async () => {
          await h.ipad.update('events', 'E', { title: 'iPad' })
          await h.ipad.update('pantry_items', 'p', { quantity: '9' })
        },
      ]
      if (wait === 0) edits.reverse()
      for (const edit of edits) {
        await edit()
        await hours(h, 5, [])
      }
      await claim(h)
      if (stopped) await uploadPart(h, 2)
      await ok(h.phone)
      await upload(h)
      await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
      for (const d of [h.ipad, h.phone, h.tablet]) {
        expect((await d.get('events', 'E'))?.title, d.name).toBe(title)
        expect(await pantry(d), d.name).toEqual([`p Flour ${quantity}`])
      }
    }
  })

  it.each([['a-ipad', 'phone'], ['z-ipad', 'iPad']])('edits of one row at the same moment on the iPad and the phone: the larger device id wins, as in 8.3 (%s)', async (id, title) => {
    const h = await threeDevices([event('E')])
    await turnOffSync(h.ipad.db)
    await h.ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'device_id'`, [id])
    // The engine keeps the id it has read.
    h.ipad.remake({})
    await hours(h, 1, [])
    h.ipad.clock = h.phone.clock
    await h.ipad.update('events', 'E', { title: 'iPad' })
    await h.phone.update('events', 'E', { title: 'phone' })
    expect((await h.ipad.get('events', 'E'))?.updated_at).toBe((await h.phone.get('events', 'E'))?.updated_at)
    await claim(h)
    await ok(h.phone)
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('events', 'E'))?.title, d.name).toBe(title)
  })

  it('an item others moved to a list that a person then deletes on the iPad stays on the list it has there, stopped anywhere', async () => {
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await threeDevices([...['P', 'Q'].map((id): Row => ['lists', { id, household_id: 'h1', name: id }]), ['list_items', { id: 'x', list_id: 'Q', text: 'x' }], dinner('M'), event('E')], 1)
      await turnOffSync(h.ipad.db)
      await claim(h)
      await hours(h, 1, [])
      await h.phone.update('list_items', 'x', { list_id: 'P' })
      await ok(h.phone)
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 1, [h.phone])
      await h.ipad.remove('lists', 'P')
      await upload(h)
      await expectRows(h, ['lists:Q', 'list_items:x'], ['lists:P'])
      for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('list_items', 'x'))?.list_id, `${d.name}, stopped after ${requests}`).toBe('Q')
    }
    expect(stops).toBeGreaterThan(5)
  })

  it('a dinner an earlier run saved, moved on the iPad since, which plans another for its old day: both stay, with a sync after every request', async () => {
    const h = await threeDevices([dinner('M')], 1)
    await turnOffSync(h.ipad.db)
    await h.ipad.insert(...dinner('D', '2026-12-08', { created_at: EARLY }))
    await claim(h)
    h.ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && h.ck.rowNames(h.zone).includes('meals:D')) h.ck.network = false
    })
    expect((await h.ipad.upload()).kind).toBe('error')
    h.ck.onAfter(null)
    h.ck.network = true
    await hours(h, 1, [h.phone])
    await h.ipad.update('meals', 'D', { date: '2026-12-09' })
    await h.ipad.insert(...dinner('N', '2026-12-08', { created_at: LATER }))
    let nested = false
    h.ck.onAfter(async (call) => {
      if (nested || call.method !== 'modifyAtomic') return
      nested = true
      await h.phone.sync()
      nested = false
    })
    await upload(h)
    h.ck.onAfter(null)
    await expectRows(h, ['meals:M', 'meals:D', 'meals:N'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('meals', 'D'))?.date, d.name).toBe('2026-12-09')
  })

  it('what an earlier run saved is not saved again when a row it left to others is edited on the iPad: a deletion and an edit elsewhere stand', async () => {
    const h = await threeDevices([chore('A'), assigned('xA', 'A'), event('E'), dinner('M'), pantryItem('p', 'Flour', '5')], 1)
    await turnOffSync(h.ipad.db)
    // New to iCloud: the zone the Replace found does not have them.
    for (const row of [chore('N'), dinner('D', '2026-12-08'), pantryItem('q', 'Oats', '1')]) await h.ipad.insert(...row)
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('events', 'E', { title: 'phone' })
    await ok(h.phone)
    let stopped = false
    h.ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic' && h.ck.rowNames(h.zone).includes('pantry_items:q') && h.ck.rowNames(h.zone).includes('meals:D')) stopped = true
      if (stopped) h.ck.network = false
    })
    // Nothing after the pantry items is sent.
    for (const id of ['z1', 'z2', 'z3']) await h.ipad.insert('recipes', { id, household_id: 'h1', title: id })
    await h.ipad.upload()
    h.ck.onBefore(null)
    h.ck.network = true
    await hours(h, 2, [h.phone, h.tablet])
    await h.phone.remove('tasks', 'A')
    await h.phone.update('tasks', 'N', { title: 'phone' })
    await h.phone.update('meals', 'D', { date: '2026-12-09' })
    await h.phone.update('pantry_items', 'q', { name: 'Rye', name_key: 'rye' })
    await hours(h, 2, [h.phone, h.tablet])
    await h.ipad.update('events', 'E', { title: 'iPad' })
    await upload(h)
    await expectRows(h, ['events:E', 'tasks:N', 'meals:D', 'pantry_items:q'], ['tasks:A', 'task_members:xA'])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('events', 'E'))?.title, d.name).toBe('iPad')
      expect((await d.get('tasks', 'N'))?.title, d.name).toBe('phone')
      expect((await d.get('meals', 'D'))?.date, d.name).toBe('2026-12-09')
      expect((await d.get('pantry_items', 'q'))?.name, d.name).toBe('Rye')
    }
  })

  it.each([[true], [false]])('a series others changed meanwhile, split on the iPad before the Replace: %s', async (split) => {
    const daily = (until?: string) => `FREQ=DAILY${until ? `;UNTIL=${until}T235959Z` : ''}`
    const h = await threeDevices([event('S', { recurrence_rule: daily('20261210') })])
    await turnOffSync(h.ipad.db)
    if (split) {
      await h.ipad.update('events', 'S', { recurrence_rule: daily('20261205') })
      await h.ipad.insert(...event('N', { start_time: '2026-12-06T17:00:00', recurrence_rule: daily('20261210') }))
    }
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('events', 'S', split ? { title: 'Swimming' } : { title: 'Swimming', recurrence_rule: daily('20261220') })
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    // The two series never have the same day; a series only the others changed keeps what they made of it.
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe(daily(split ? '20261205' : '20261220'))
      expect(!!(await d.get('events', 'N')), d.name).toBe(split)
    }
  })

  it.each([['in one run'], ['stopped anywhere']])('an edited occurrence that a split on the iPad moved to the new series, and others changed meanwhile, %s: its day is there once', async (how) => {
    const days = (d: SimDevice) =>
      d.all('events').then((rows) =>
        expandEventRows(rows.map((e) => ({ ...e, exdates: [] })) as never, '2026-12-01T00:00:00', '2026-12-31T00:00:00').map((o) => `${o.start_time.slice(8, 10)} ${o.title}`)
      )
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await threeDevices([event('S', { recurrence_rule: 'FREQ=WEEKLY' })], how === 'in one run' ? undefined : 1)
      await h.phone.insert(...event('O', { start_time: '2026-12-16T17:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' }))
      await syncUntilQuiet([h.phone, h.tablet, h.ipad])
      await turnOffSync(h.ipad.db)
      h.ipad.tick(60_000)
      // This and following, from the edited occurrence on.
      await h.ipad.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY' }))
      await h.ipad.update('events', 'O', { recurrence_parent_id: 'S2' })
      await h.ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
      await claim(h)
      const stopped = how === 'stopped anywhere' && (await uploadPart(h, requests))
      if (how === 'stopped anywhere' && !stopped) break
      stops++
      h.phone.tick(5 * 60_000)
      await h.phone.update('events', 'O', { title: 'phone' })
      await ok(h.phone)
      await upload(h)
      await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
      for (const d of [h.ipad, h.phone, h.tablet]) {
        const where = `${d.name}, stopped after ${requests}`
        expect((await d.get('events', 'O'))?.recurrence_parent_id, where).toBe('S2')
        // The day of the occurrence is there once, whichever title it has.
        expect((await days(d)).map((x) => x.replace(/ (O|phone)$/, ' O')), where).toEqual(['02 S', '09 S', '16 O', '23 S2', '30 S2'])
        expect(await days(d), where).toEqual(await days(h.ipad))
      }
      // It does not go with the series it left.
      h.phone.tick(60_000)
      await h.phone.remove('events', 'S')
      await expectRows(h, ['events:S2', 'events:O'], ['events:S'])
      if (how === 'in one run') break
    }
    expect(stops).toBeGreaterThan(how === 'in one run' ? 0 : 5)
  })

  it('an edited occurrence that a split on another device moved to a new series meanwhile stays there', async () => {
    const h = await threeDevices([event('S', { recurrence_rule: 'FREQ=WEEKLY' })])
    await h.phone.insert(...event('O', { start_time: '2026-12-16T17:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' }))
    await syncUntilQuiet([h.phone, h.tablet, h.ipad])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await hours(h, 1, [])
    await h.phone.insert(...event('S2', { start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY' }))
    await h.phone.update('events', 'O', { recurrence_parent_id: 'S2' })
    await h.phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await expectRows(h, ['events:S', 'events:S2', 'events:O'])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('S2')
      expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('FREQ=WEEKLY;UNTIL=20261215T235959Z')
    }
  })

  it('a version with no valid stamp, written by another device meanwhile, does not count: the row the iPad has is saved', async () => {
    const h = await threeDevices([event('E')])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await hours(h, 1, [])
    putRow(h.ck, h.zone, 'events', { ...(await h.phone.get('events', 'E'))!, title: 'odd' }, 'yesterday')
    await upload(h)
    await expectRows(h, ['events:E'])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('events', 'E'))?.title, d.name).toBe('E')
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('a version that no device can apply stays, and a later edit on the iPad reaches the others', async () => {
    const h = await threeDevices([event('E')])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await hours(h, 1, [])
    putRow(h.ck, h.zone, 'events', { ...(await h.phone.get('events', 'E'))!, title: 'odd', start_time: 'never' }, `${h.phone.iso()}|other`)
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
    // The iPad knows that iCloud has the row, but has no system fields of it.
    expect((await h.ipad.quarantine()).map((q) => q.record_name)).toEqual(['events:E'])
    await hours(h, 1, [])
    await h.ipad.update('events', 'E', { title: 'iPad' })
    await expectRows(h, ['events:E'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('events', 'E'))?.title, d.name).toBe('iPad')
  })

  it('a dinner an earlier run saved, moved on the iPad since, which plans another for its old day, and the Replace stops again for two days, anywhere: both stay', async () => {
    const last: Row[] = [assigned('t1a', 't1'), ['rewards', { id: 'W', household_id: 'h1', title: 'W', star_cost: 1 }]]
    let stops = 0
    for (let requests = 0; ; requests++) {
      const h = await threeDevices([dinner('M'), dinner('D', '2026-12-08', { created_at: EARLY }), event('DE', { meal_id: 'D' }), eventMember('dm', 'DE'), ...last], 1)
      await turnOffSync(h.ipad.db)
      await claim(h)
      // The first run stops right after it saved the dinner.
      let saved = false
      h.ck.onBefore(async (call) => {
        if (call.method !== 'modifyAtomic') return
        if (saved) h.ck.network = false
        if ((call.names ?? []).includes('meals:D')) saved = true
      })
      expect((await h.ipad.upload()).kind).toBe('error')
      h.ck.onBefore(null)
      h.ck.network = true
      await hours(h, 1, [h.phone])
      await h.ipad.update('meals', 'D', { date: '2026-12-09' })
      await h.ipad.insert(...dinner('N', '2026-12-08', { created_at: LATER }))
      if (!(await uploadPart(h, requests))) break
      stops++
      await hours(h, 50, [h.phone, h.tablet])
      await upload(h)
      await expectRows(h, ['meals:M', 'meals:D', 'meals:N', 'events:DE', 'event_members:dm'])
      for (const d of [h.ipad, h.phone, h.tablet]) {
        expect((await d.get('meals', 'D'))?.date, `${d.name}, stopped after ${requests}`).toBe('2026-12-09')
        expect((await d.get('meals', 'N'))?.date, `${d.name}, stopped after ${requests}`).toBe('2026-12-08')
      }
    }
    expect(stops).toBeGreaterThan(2)
  })

  it('a dinner others changed meanwhile, then moved on the iPad, which plans another for its old day: both stay', async () => {
    const h = await threeDevices([dinner('M')])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('meals', 'M', { title: 'Tacos' })
    await hours(h, 26, [h.phone, h.tablet])
    await h.ipad.update('meals', 'M', { date: '2026-12-05' })
    await h.ipad.insert(...dinner('N'))
    await upload(h)
    await ok(h.phone)
    await expectRows(h, ['meals:M', 'meals:N'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('meals', 'M'))?.date, d.name).toBe('2026-12-05')
  })

  it('a Replace that stopped, with nothing changed meanwhile, goes on without reading the whole zone after it', async () => {
    const h = await threeDevices([event('E'), chore('P')], 1)
    await turnOffSync(h.ipad.db)
    await claim(h)
    expect(await uploadPart(h, 4)).toBe(true)
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    // The versions its first run saved are its own.
    expect(JSON.parse((await h.ipad.kv('sync.tokens'))!).zone).not.toBeNull()
  })

  it('rows the iPad never had: one that others changed or added to meanwhile stays, one they did not goes', async () => {
    const h = await threeDevices([])
    await turnOffSync(h.ipad.db)
    for (const row of [event('E'), event('F'), chore('T'), chore('U')]) await h.phone.insert(...row)
    await ok(h.phone)
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('events', 'E', { title: 'Later' })
    await h.phone.insert(...assigned('xU', 'U'))
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await expectRows(h, ['events:E', 'tasks:U', 'task_members:xU'], ['events:F', 'tasks:T'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('events', 'E'))?.title, d.name).toBe('Later')
  })

  it('a dinner moved meanwhile to a recipe the iPad never had keeps it, though the recipe is older than the Replace', async () => {
    const h = await threeDevices([dinner('M')])
    await turnOffSync(h.ipad.db)
    await h.phone.insert('recipes', { id: 'R', household_id: 'h1', title: 'Pie' })
    await h.phone.insert('recipes', { id: 'R2', household_id: 'h1', title: 'Soup' })
    await ok(h.phone)
    await claim(h)
    await hours(h, 1, [])
    await h.phone.update('meals', 'M', { recipe_id: 'R' })
    await hours(h, 26, [h.phone, h.tablet])
    await upload(h)
    await expectRows(h, ['recipes:R', 'meals:M'])
    for (const d of [h.ipad, h.phone, h.tablet]) {
      expect((await d.get('meals', 'M'))?.recipe_id, d.name).toBe('R')
      expect(await d.get('recipes', 'R2'), d.name).toBeNull()
    }
  })

  it('a reference that others cleared only because its row was deleted comes back with that row', async () => {
    const h = await threeDevices([['recipes', { id: 'R', household_id: 'h1', title: 'Pie' }], dinner('M', undefined, { recipe_id: 'R' })])
    await turnOffSync(h.ipad.db)
    await claim(h)
    await h.phone.remove('recipes', 'R')
    await hours(h, 26, [h.phone, h.tablet])
    expect((await h.tablet.get('meals', 'M'))?.recipe_id).toBeNull()
    await upload(h)
    await expectRows(h, ['recipes:R', 'meals:M'])
    for (const d of [h.ipad, h.phone, h.tablet]) expect((await d.get('meals', 'M'))?.recipe_id, d.name).toBe('R')
  })

  it("a Replace with another household's data keeps nothing of the old one", async () => {
    const h = await threeDevices([event('F')], 1)
    await turnOffSync(h.ipad.db)
    for (const t of ['task_completions', 'event_members', 'task_members', 'events', 'tasks', 'list_items', 'lists', 'members', 'households']) await h.ipad.db.run(`DELETE FROM ${t}`)
    // A restored backup leaves no deletions in the log.
    await h.ipad.db.run('DELETE FROM change_log')
    await h.ipad.insert('households', { id: 'h2', name: 'Cabin', timezone: 'America/New_York' })
    await claim(h)
    await uploadPart(h, 1)
    // Sent just before that device heard of the Replace.
    putRow(h.ck, h.zone, 'households', (await h.phone.get('households', 'h1'))!, `${h.phone.iso()}|${h.phone.deviceId}`)
    putRow(h.ck, h.zone, 'events', { ...(await h.phone.get('events', 'F'))!, title: 'x' }, `${h.phone.iso()}|${h.phone.deviceId}`)
    await upload(h)
    await syncUntilQuiet([h.ipad])
    expect(h.ck.rowNames(h.zone)).toEqual(['households:h2'])
  })
})

describe('two devices stop waiting at different times', () => {
  it.each(FOLDS.map((c) => [c.name, c] as const))('%s: both hold the deletion of the one that lost', async (_name, c) => {
    for (const finished of [false, true]) {
      const h = await folded(c)
      await failedPush({ ...h }, h.phone)
      expect((await log(h.phone)).filter((e) => e.startsWith('D'))).toEqual(h.lost.map((n) => `D ${n}`).sort())
      await claim(h)
      await ok(h.phone)
      await hours(h, 26, [h.tablet])
      expect(await log(h.tablet)).toEqual([])
      // The phone has waited for an hour only, by the time it hears of the tablet's.
      await ok(h.phone)
      if (finished) {
        await upload(h)
        await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
        if (c === PANTRY) expect(['a Flour 3', 'b Flour 2']).toContain((await pantry(h.phone)).join())
        else await expectRows(h, h.lost, [h.winner])
      } else {
        await turnOffSync(h.ipad.db)
        await hours(h, 26, [h.phone, h.tablet])
        await expectRows(h, [h.winner], h.lost, [h.phone, h.tablet])
        if (c === PANTRY) for (const d of [h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Flour 3'])
      }
    }
  })
})

describe('a row that lost its key to one that then went with its parent', () => {
  const PARENTS: [string, FoldCase, string][] = [
    ['an event', { ...FOLDS[2], seed: [event('P'), eventMember('z', 'P', 'm1')] }, 'events:P'],
    ['a chore', { ...FOLDS[3], seed: [chore('P'), assigned('z', 'P', 'm1')] }, 'tasks:P'],
    ['a chore that was done once', { ...FOLDS[3], seed: [chore('P'), assigned('z', 'P', 'm1'), ['task_completions', { id: 'done', task_id: 'P', member_id: 'm1', completed_at: '2026-12-01T09:00:00.000Z' }]] }, 'tasks:P'],
    ['a dinner', FOLDS[1], 'meals:M'],
    ['a dinner whose event has a person twice', { ...FOLDS[2], seed: [dinner('M'), event('P', { meal_id: 'M' }), eventMember('z', 'P', 'm1')] }, 'meals:M'],
    ['a series whose occurrence has a person twice', { ...FOLDS[2], seed: [event('S', { recurrence_rule: 'FREQ=WEEKLY' }), event('P', { recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' }), eventMember('z', 'P', 'm1')] }, 'events:S'],
  ]
  it.each(PARENTS)('%s, deleted by a person during a Replace, with 1 or 2 syncs before it brings it back: the row that lost comes with it', async (_name, c, parent) => {
    for (const syncs of [1, 2, 3]) for (const batchSize of [1, 200]) {
      const h = await folded(c, { ipadBatch: 1 })
      h.tablet.remake({ batchSize })
      await claim(h)
      await ok(h.tablet)
      const [table, id] = parent.split(':')
      await h.tablet.remove(table, id)
      for (let i = 0; i < syncs; i++) await ok(h.tablet)
      await upload(h)
      await expectRows(h, [...c.seed.map(nameOf), ...h.lost], [h.winner])
    }
  })

  it('the winner deleted by a person on its own, and another event right after: the row that lost stays gone', async () => {
    for (const syncs of [1, 2]) {
      const h = await folded({ ...FOLDS[2], seed: [event('P'), event('Q'), eventMember('q', 'Q')] }, { ipadBatch: 1 })
      await claim(h)
      await ok(h.tablet)
      await h.tablet.remove('event_members', 'a')
      await h.tablet.remove('events', 'Q')
      await ok(h.tablet)
      expect(await log(h.tablet)).toEqual(expect.arrayContaining(['D event_members:b']))
      for (let i = 1; i < syncs; i++) await ok(h.tablet)
      // Nothing of theirs came back: the Replace has the row that lost as it was in iCloud.
      await upload(h)
      await syncUntilQuiet([h.ipad, h.phone, h.tablet], 20)
      expect(await has(h.tablet, 'events:P')).toBe(true)
      expect(await has(h.tablet, 'event_members:b')).toBe(false)
    }
  })
})

describe('a pantry item that took the amount of one iCloud never had', () => {
  it('does not wait for a Replace: the merged amount goes at once', async () => {
    const h = await threeDevices([])
    await claim(h)
    await h.tablet.insert(...pantryItem('a', 'Rice', '1', { created_at: EARLY }))
    await ok(h.tablet)
    await h.phone.insert(...pantryItem('b', 'Rice', '10'))
    await ok(h.phone)
    await ok(h.tablet)
    expect(await pantry(h.tablet)).toEqual(['a Rice 11'])
    expect(await log(h.phone)).toEqual([])
  })

  it.each([['an earlier save of it may have reached iCloud'], ['such a save did, and another device deleted it since'], ['iCloud has it']])('%s: the merge waits', async (what) => {
    const h = await threeDevices([])
    await h.phone.insert(...pantryItem('b', 'Rice', '10'))
    if (what === 'iCloud has it') await ok(h.phone)
    else {
      // Saved, and the answer lost.
      h.ck.onAfter(async (call) => {
        if (call.method !== 'modifyAtomic') return
        h.ck.onAfter(null)
        const { SyncTransportError } = await import('./types')
        throw new SyncTransportError('responseLost')
      })
      expect((await h.phone.sync()).kind).toBe('error')
    }
    await h.tablet.insert(...pantryItem('a', 'Rice', '1', { created_at: EARLY }))
    putRow(h.ck, h.zone, 'pantry_items', (await h.tablet.get('pantry_items', 'a'))!, `${h.tablet.iso()}|${h.tablet.deviceId}`)
    if (what.startsWith('such')) h.ck.remove(h.zone, 'pantry_items:b')
    await claim(h)
    if (what !== 'iCloud has it') h.ck.expireTokens(h.zone)
    await ok(h.phone)
    expect(await pantry(h.phone)).toEqual(['a Rice 11'])
    expect(await log(h.phone)).toEqual(expect.arrayContaining(['D pantry_items:b', expect.stringMatching(/pantry_items:a$/)]))
  })
})

describe('a pantry item whose version in iCloud this device holds in quarantine (#410)', () => {
  const stricter = (_table: string, row: Readonly<Record<string, unknown>>) => (row.category === 'new' ? 'stricter' : null)
  it.each([
    ['the answer to its save was lost', false],
    ['the answer to its save was lost, and the change token expired', true],
  ])('%s: the item that took its amount is not sent before the Replace is over', async (_name, expired) => {
    for (const finished of [true, false]) {
      const h = await threeDevices([])
      h.tablet.remake({ extraValidate: stricter })
      await h.tablet.insert(...pantryItem('b', 'Rice', '10'))
      h.ck.onAfter(async (call) => {
        if (call.method !== 'modifyAtomic') return
        h.ck.onAfter(null)
        const { SyncTransportError } = await import('./types')
        throw new SyncTransportError('responseLost')
      })
      expect((await h.tablet.sync()).kind).toBe('error')
      // The phone gives it a category this build does not know. The iPad has it as the phone has.
      await ok(h.phone)
      h.phone.tick(HOUR)
      await h.phone.update('pantry_items', 'b', { category: 'new' })
      await ok(h.phone)
      await ok(h.ipad)
      await turnOffSync(h.ipad.db)
      await claim(h)
      putRow(h.ck, h.zone, 'pantry_items', { ...(await h.phone.get('pantry_items', 'b'))!, ...pantryItem('a', 'Rice', '1', { created_at: EARLY })[1], category: null }, `${h.phone.iso()}|${h.phone.deviceId}`)
      if (expired) h.ck.expireTokens(h.zone)
      for (let i = 0; i < 4; i++) {
        await ok(h.tablet)
        const inCloud = JSON.parse(String(h.ck.record(h.zone, 'pantry_items:a')!.fields.data)) as { quantity: string }
        expect(inCloud.quantity, `sync ${i}`).toBe('1')
      }
      if (finished) await upload(h)
      else await turnOffSync(h.ipad.db)
      await hours(h, 27, finished ? [h.phone, h.tablet, h.ipad] : [h.phone, h.tablet])
      h.tablet.remake({ build: '2', extraValidate: undefined })
      const on = finished ? [h.ipad, h.phone, h.tablet] : [h.phone, h.tablet]
      await syncUntilQuiet(on, 20)
      for (const d of on) expect(await pantry(d), `${d.name}, finished ${finished}`).toEqual(['a Rice 11'])
    }
  })
})

describe('a pantry item that took the amount of another, and that CloudKit refuses (#422)', () => {
  it.each([[true], [false]])('during a Replace that finishes: %s: the whole amount stays', async (finished) => {
    const h = await threeDevices([])
    await h.phone.insert(...pantryItem('b', 'Rice', '10'))
    await ok(h.phone)
    await turnOffSync(h.ipad.db)
    await claim(h)
    await h.tablet.insert(...pantryItem('a', 'Rice', '1', { created_at: EARLY }))
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'pantry_items:a', op: 'save', user: 'owner', times: 1_000 })
    await ok(h.tablet)
    expect(await pantry(h.tablet)).toEqual(['a Rice 11'])
    expect(await log(h.tablet)).toContain('D pantry_items:b')
    if (finished) await upload(h)
    else await turnOffSync(h.ipad.db)
    await hours(h, 27, [h.tablet, h.phone])
    await syncUntilQuiet([h.tablet, h.phone])
    // Without the Replace the item iCloud has takes the amount. The Replace deletes that item, which the iPad did not
    // have when it was chosen: then the tablet keeps its own, held back until CloudKit takes it.
    expect(await pantry(h.tablet)).toEqual([finished ? 'a Rice 11' : 'b Rice 11'])
    expect(await pantry(h.phone)).toEqual(finished ? [] : ['b Rice 11'])
    if (!finished) return
    h.ck.clearInjections()
    h.tablet.remake({ build: '2' })
    await syncUntilQuiet([h.tablet, h.phone])
    expect(await pantry(h.phone)).toEqual(['a Rice 11'])
  })
})

describe('a pantry item renamed while its merge waits for a Replace', () => {
  it('a new item under its old name waits too: both are there after it, with their own amounts', async () => {
    for (const finished of [true, false]) {
      const h = await folded(PANTRY)
      await claim(h)
      await ok(h.tablet)
      await h.tablet.update('pantry_items', 'a', { name: 'Rye', name_key: 'rye' })
      await h.tablet.insert(...pantryItem('c', 'Flour', '5'))
      await h.tablet.insert(...pantryItem('o', 'Oats', '4'))
      await ok(h.tablet)
      await ok(h.phone)
      expect((await pantry(h.phone)).filter((x) => x.startsWith('c'))).toEqual([])
      if (!finished) {
        await turnOffSync(h.ipad.db)
        await hours(h, 26, [h.tablet, h.phone])
        await syncUntilQuiet([h.tablet, h.phone])
        for (const d of [h.phone, h.tablet]) expect(await pantry(d)).toEqual(['a Rye 3', 'c Flour 5', 'o Oats 4'])
      }
    }
  })

  it('without a new item under its old name, other pantry items do not wait', async () => {
    const h = await folded(PANTRY)
    await claim(h)
    await ok(h.tablet)
    await h.tablet.update('pantry_items', 'a', { name: 'Rye', name_key: 'rye' })
    await h.tablet.insert(...pantryItem('o', 'Oats', '4'))
    await ok(h.tablet)
    expect(h.ck.rowNames(h.zone)).toContain('pantry_items:o')
  })
})

describe('what the screen says about changes that wait for a Replace', () => {
  it('counts them on their own: the deletions, and the saves and deletions that wait with them', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    await life(h.tablet)
    await ok(h.tablet)
    const status = await readStatus(h.tablet.db)
    const waiting = (await log(h.tablet)).length
    expect(waiting).toBeGreaterThan(5)
    expect(status).toMatchObject({ heldBack: 0, savesWaiting: 0, deletionsWaiting: 0, replaceWaiting: waiting })
    expect(countLines(status)).toEqual([
      `${waiting} changes on this device wait until another device has finished replacing the household in iCloud. If it does not finish, they are sent without waiting any longer after a while.`,
    ])
    await upload(h)
    await syncUntilQuiet([h.ipad, h.phone, h.tablet])
    expect(countLines(await readStatus(h.tablet.db))).toEqual([])
  })

  it('counts the merged pantry item and the deletion it waits with', async () => {
    const h = await folded(PANTRY)
    await claim(h)
    await ok(h.tablet)
    expect(await readStatus(h.tablet.db)).toMatchObject({ savesWaiting: 0, deletionsWaiting: 0, replaceWaiting: 2 })
    await turnOffSync(h.ipad.db)
    await hours(h, 26, [h.tablet])
    expect(countLines(await readStatus(h.tablet.db))).toEqual([])
  })

  it('beside a change that cannot be shared: each has its own sentence, and a change that waits for both counts there', async () => {
    const h = await deletedElsewhere()
    await claim(h)
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'lists:big', op: 'save', user: 'owner', times: 1_000 })
    await h.tablet.insert('lists', { id: 'big', household_id: 'h1', name: 'Big' })
    await h.tablet.insert('list_items', { id: 'on', list_id: 'big', text: 'x' })
    await ok(h.tablet)
    const status = await readStatus(h.tablet.db)
    expect(status).toMatchObject({ heldBack: 1, savesWaiting: 1, deletionsWaiting: 0 })
    const deletions = (await log(h.tablet)).filter((e) => e.startsWith('D')).length
    expect(status.replaceWaiting).toBe(deletions)
    expect(countLines(status)).toEqual([
      '1 change on this device cannot be shared. It is tried again after the next edit or an app update.',
      '1 more change waits for it.',
      `${deletions} changes on this device wait until another device has finished replacing the household in iCloud. If it does not finish, they are sent without waiting any longer after a while.`,
    ])
    expect(turnOffQuestion({ pending: 9, uploading: false, status }).message).toContain(
      `That includes 2 changes that iCloud refuses or that wait for one. ${deletions} changes wait for another device to finish replacing the household in iCloud.`
    )
  })
})

describe('rules that had no test (#409)', () => {
  it('a deletion this device logged itself makes no save of its table wait', async () => {
    const h = await threeDevices([chore('P'), assigned('xP', 'P'), chore('Q')])
    await turnOffSync(h.ipad.db)
    h.ck.remove(h.zone, 'tasks:P')
    await failedPush(h, h.tablet)
    await claim(h)
    await h.tablet.insert(...assigned('n', 'Q'))
    await ok(h.tablet)
    expect(h.ck.rowNames(h.zone)).toContain('task_members:n')
    expect(await log(h.tablet)).toEqual(['D task_members:xP'])
  })

  it.each([['not json'], ['[]'], ['{"rows":{"task_members:xP":1},"runs":{}}'], ['{"rows":{"task_members:xP":""}}'], ['{"rows":{"task_members:xP":""},"runs":{"r":"x"}}'], ['null']])(
    'a sync.followedDeletions of another shape (%s) counts as none: the deletion goes as a person’s, and nothing stops',
    async (value) => {
      const h = await threeDevices([chore('P'), assigned('xP', 'P')])
      h.ck.remove(h.zone, 'tasks:P')
      await failedPush(h, h.tablet)
      await h.tablet.db.run('UPDATE kv SET value = ? WHERE key = ?', [value, KV_KEYS.syncFollowedDeletions])
      await turnOffSync(h.ipad.db)
      await claim(h)
      await ok(h.tablet)
      expect(await log(h.tablet)).toEqual([])
      expect(h.ck.rowNames(h.zone)).not.toContain('task_members:xP')
    }
  )
})
