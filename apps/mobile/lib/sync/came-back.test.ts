/**
 * A row that lost its place, or went with its parent, and comes back before its deletion was sent brings back what
 * goes with it (docs/specs/household-sync.md 8.2 step 6, 8.4, #425): the change feed has the row, because someone
 * changed it, but not its children, whose deletions this device still holds. Every scenario ends with the same rows on
 * every device and in iCloud, and with nothing waiting.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, ownerZone, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const zone = ownerZone('owner')
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`
const meal = (id: string, n: number) => ({ id, household_id: 'h1', date: day(n), meal_type: 'dinner', title: id })
const event = (id: string, extra: Record<string, unknown> = {}) => ({ id, household_id: 'h1', title: id, start_time: '2026-12-01T18:00:00', ...extra })

/** Dinner A on the 1st with its calendar event E and a person on it, and dinner B, added later, on the 3rd. */
const seedDinners = async (d: SimDevice) => {
  await d.insert('meals', meal('A', 1))
  await d.insert('events', event('E', { meal_id: 'A' }))
  await d.insert('event_members', { id: 'EM', event_id: 'E', member_id: 'm2' })
  await d.insert('meals', meal('B', 3))
}
const household = (opts: { batch?: number; seed?: (d: SimDevice) => Promise<void> } = {}) =>
  makePair(new FakeCloudKit(), { phone: { engine: opts.batch ? { batchSize: opts.batch } : {} }, seed: opts.seed ?? seedDinners })

const shown = async (d: SimDevice) => ({
  meals: (await d.all('meals')).map((m) => `${String(m.id)} ${String(m.date)}`),
  events: (await d.all('events')).map((e) => String(e.id)),
  people: (await d.all('event_members')).map((e) => String(e.id)),
})
type Shown = Awaited<ReturnType<typeof shown>>

async function expectEverywhere(ck: FakeCloudKit, devices: readonly SimDevice[], want: Shown) {
  await syncUntilQuiet(devices)
  for (const d of devices) {
    expect(await shown(d), d.name).toEqual(want)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.kv(KV_KEYS.syncFollowedDeletions), d.name).toBeNull()
  }
  const names = ck.rowNames(zone)
  const of = (table: string) => names.filter((n) => n.startsWith(`${table}:`)).map((n) => n.slice(table.length + 1))
  expect({ meals: of('meals'), events: of('events'), people: of('event_members') }, 'iCloud').toEqual({ ...want, meals: want.meals.map((m) => m.split(' ')[0]) })
}

/** Counts the phone's fetches that read the whole zone from here on: those without a token. */
function countWholeFetches(ck: FakeCloudKit): () => number {
  const spy = vi.spyOn(ck, 'fetchChanges')
  return () => spy.mock.calls.filter(([user, , , token]) => user === 'parent2' && token === null).length
}

/** Another device changes a row in iCloud, or adds one. */
const elsewhere = (ck: FakeCloudKit, at: SimDevice, table: string, id: string, patch: Record<string, unknown>) => {
  at.tick(60_000)
  const row = { ...(ck.rows(zone)[`${table}:${id}`] as Record<string, unknown>), ...patch, updated_at: at.iso() }
  putRow(ck, zone, table, row, `${at.iso()}|elsewhere`)
}

const noPush = (ck: FakeCloudKit, times = 1) => ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2', times })

/** Dinner A has lost the 5th on the phone to dinner N, added there and in iCloud or not, and the phone could not send that. */
async function lostOnThePhone(opts: { batch?: number; sent?: boolean; before?: (phone: SimDevice) => Promise<void> } = {}) {
  const { ipad, phone } = await household({ batch: opts.batch })
  const ck = phone.ck
  await opts.before?.(phone)
  phone.clock = ipad.clock + 60_000
  await phone.insert('meals', meal('N', 5))
  if (opts.sent) expect((await phone.sync()).kind).toBe('ok')
  // Written past the iPad's engine: it would have seen N, and A would have lost there.
  elsewhere(ck, phone, 'meals', 'A', { date: day(5) })
  noPush(ck)
  expect((await phone.sync()).kind).toBe('error')
  expect(await shown(phone)).toEqual({ meals: [`B ${day(3)}`, `N ${day(5)}`], events: [], people: [] })
  return { ck, ipad, phone, whole: countWholeFetches(ck) }
}

const ALL = { events: ['E'], people: ['EM'] }

describe('a dinner that lost its day for a moment keeps its calendar event and the person on it (#425)', () => {
  for (const edited of ['A', 'B']) {
    it(`the phone has an unsent edit of ${edited}; the iPad swaps A and B between the phone's pull and its push (fuzz seed 4100000)`, async () => {
      const { ipad, phone } = await household()
      const ck = phone.ck
      await phone.update('meals', edited, { title: 'edited' })
      ipad.clock = phone.clock + 60_000
      let done = false
      ck.onBefore(async (call) => {
        if (done || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
        done = true
        await ipad.update('meals', 'B', { date: day(2) })
        await ipad.update('meals', 'A', { date: day(3) })
        await ipad.update('meals', 'B', { date: day(1) })
        expect((await ipad.sync()).kind).toBe('ok')
      })
      await phone.sync()
      expect(done).toBe(true)
      ck.onBefore(null)
      await expectEverywhere(ck, [ipad, phone], { meals: [`A ${day(3)}`, `B ${day(1)}`], ...ALL })
    })
  }

  it("A loses its day to the phone's own new dinner, the push fails, and the iPad moves A on before the next one", async () => {
    const { ipad, phone } = await household()
    const ck = phone.ck
    phone.clock = ipad.clock + 60_000
    await phone.insert('meals', meal('N', 5))
    await ipad.update('meals', 'A', { date: day(5) })
    expect((await ipad.sync()).kind).toBe('ok')
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    await ipad.update('meals', 'A', { date: day(6) })
    expect((await ipad.sync()).kind).toBe('ok')
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], ...ALL })
  })

  it('the dinner that won moves on elsewhere, and A is edited', async () => {
    const { ck, ipad, phone } = await lostOnThePhone({ sent: true })
    elsewhere(ck, phone, 'meals', 'N', { date: day(7) })
    elsewhere(ck, phone, 'meals', 'A', { title: 'A, edited' })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(5)}`, `B ${day(3)}`, `N ${day(7)}`], ...ALL })
  })

  it('a person on the phone moves the dinner that won on, and A is edited elsewhere', async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    await phone.update('meals', 'N', { date: day(7) })
    elsewhere(ck, phone, 'meals', 'A', { title: 'A, edited' })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(5)}`, `B ${day(3)}`, `N ${day(7)}`], ...ALL })
  })

  it('the dinner that won is deleted elsewhere, and A is edited', async () => {
    const { ck, ipad, phone } = await lostOnThePhone({ sent: true })
    ck.remove(zone, 'meals:N')
    elsewhere(ck, phone, 'meals', 'A', { title: 'A, edited' })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(5)}`, `B ${day(3)}`], ...ALL })
  })

  it('only the dinner that won moves on, here or elsewhere, and nobody touches A: A stays away with all that goes with it, on every device', async () => {
    for (const here of [true, false]) {
      const { ck, ipad, phone, whole } = await lostOnThePhone({ sent: !here })
      if (here) await phone.update('meals', 'N', { date: day(7) })
      else elsewhere(ck, phone, 'meals', 'N', { date: day(7) })
      await expectEverywhere(ck, [phone, ipad], { meals: [`B ${day(3)}`, `N ${day(7)}`], events: [], people: [] })
      expect(whole()).toBe(0)
    }
  })

  it('the token expires before the whole zone is read', async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
    noPush(ck)
    await phone.sync()
    ck.clearInjections()
    ck.expireTokens(zone)
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], ...ALL })
  })

  it("the phone's build refuses the version of A that comes back: after the update all of it is there", async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    phone.remake({ extraValidate: (_table, row) => (String(row.title).endsWith('!') ? 'stricter' : null) })
    elsewhere(ck, phone, 'meals', 'A', { date: day(6), title: 'A!' })
    await syncUntilQuiet([phone])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['meals:A', 'events:E', 'event_members:EM']))
    phone.remake({ build: '2', extraValidate: undefined })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], ...ALL })
  })
})

describe('the other rows that can come back with children (#425)', () => {
  it('the calendar event of a dinner that lost to another event of that dinner, which is then deleted: the person on it comes back', async () => {
    const { ipad, phone } = await household()
    const ck = phone.ck
    phone.clock = ipad.clock + 60_000
    putRow(ck, zone, 'events', await phone.fullRow('events', event('E2', { meal_id: 'B', created_at: phone.tick() })), `${phone.iso()}|elsewhere`)
    putRow(ck, zone, 'events', { ...(ck.rows(zone)['events:E2'] as Record<string, unknown>), id: 'E2', meal_id: 'A' }, `${phone.tick()}|elsewhere`)
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    expect(await shown(phone)).toMatchObject({ events: ['E2'], people: [] })
    ck.remove(zone, 'events:E2')
    elsewhere(ck, phone, 'events', 'E', { title: 'E, edited' })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(1)}`, `B ${day(3)}`], ...ALL })
  })

  it('an edited occurrence whose series was deleted, moved to a new series by a split elsewhere: the person on it comes back', async () => {
    const { ipad, phone } = await household({
      seed: async (d) => {
        await d.insert('events', event('M', { recurrence_rule: 'FREQ=WEEKLY' }))
        await d.insert('events', event('O', { start_time: '2026-12-08T19:00:00', recurrence_parent_id: 'M', original_start: '2026-12-08T18:00:00' }))
        await d.insert('event_members', { id: 'EM', event_id: 'O', member_id: 'm2' })
      },
    })
    const ck = phone.ck
    // The device that deleted the series did not know the occurrence: only the series' own deletion is in iCloud.
    ck.remove(zone, 'events:M')
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    expect(await shown(phone)).toEqual({ meals: [], events: [], people: [] })
    putRow(ck, zone, 'events', await phone.fullRow('events', event('M2', { recurrence_rule: 'FREQ=WEEKLY' })), `${phone.tick()}|elsewhere`)
    elsewhere(ck, phone, 'events', 'O', { recurrence_parent_id: 'M2' })
    await expectEverywhere(ck, [phone, ipad], { meals: [], events: ['M2', 'O'], people: ['EM'] })
  })
})

// A chore and a list have no place to lose and no parent to move to: only a Replace brings one back (#407).
describe('a chore, a list or an event that a Replace brings back (#425)', () => {
  const PARENTS: { table: string; title: string; row: Record<string, unknown>; children: [string, Record<string, unknown>][] }[] = [
    {
      table: 'tasks',
      title: 'title',
      row: { id: 'P', household_id: 'h1', title: 'Laundry' },
      children: [
        ['task_members', { id: 'x', task_id: 'P', member_id: 'm2' }],
        ['task_completions', { id: 'done', task_id: 'P', member_id: 'm1', completed_at: '2026-11-30T17:00:00.000Z' }],
      ],
    },
    { table: 'lists', title: 'name', row: { id: 'P', household_id: 'h1', name: 'Hardware' }, children: [['list_items', { id: 'x', list_id: 'P', text: 'Nails' }]] },
    { table: 'events', title: 'title', row: event('P'), children: [['event_members', { id: 'x', event_id: 'P', member_id: 'm2' }]] },
  ]
  for (const c of PARENTS) {
    for (const refused of [false, true]) {
      it(`${c.table}${refused ? ", with a version the phone's build refuses until its update" : ''}: what goes with it is there on both devices`, async () => {
        const { ipad, phone } = await household({
          seed: async (d) => {
            await d.insert(c.table, c.row)
            for (const [table, row] of c.children) await d.insert(table, row)
          },
        })
        const ck = phone.ck
        if (refused) phone.remake({ extraValidate: (_table, row) => (String(row[c.title]).endsWith('!') ? 'stricter' : null) })
        await turnOffSync(ipad.db)
        await ipad.update(c.table, 'P', { [c.title]: 'Back!' })
        ck.remove(zone, `${c.table}:P`)
        noPush(ck)
        expect((await phone.sync()).kind).toBe('error')
        expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
        expect((await ipad.upload()).kind).toBe('uploaded')
        await syncUntilQuiet([phone])
        phone.remake({ build: '2', extraValidate: undefined })
        await syncUntilQuiet([phone, ipad])
        for (const d of [ipad, phone]) {
          expect((await d.get(c.table, 'P'))?.[c.title], d.name).toBe('Back!')
          for (const [table, row] of c.children) expect(await d.get(table, String(row.id)), `${d.name} ${table}`).not.toBeNull()
          expect(await d.quarantine(), d.name).toEqual([])
          expect(await d.changeLog(), d.name).toEqual([])
        }
        expect(ck.rowNames(zone)).toEqual(expect.arrayContaining([`${c.table}:P`, ...c.children.map(([table, row]) => `${table}:${String(row.id)}`)]))
      })
    }
  }
})

describe('what a person deleted stays deleted (#425)', () => {
  it('the person taken off the event here before A lost its day', async () => {
    const { ck, ipad, phone } = await lostOnThePhone({ before: (d) => d.remove('event_members', 'EM') })
    elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], events: ['E'], people: [] })
  })

  it('the person taken off the event elsewhere, before or after A came back', async () => {
    for (const after of [false, true]) {
      const { ck, ipad, phone } = await lostOnThePhone()
      if (!after) ck.remove(zone, 'event_members:EM')
      elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
      if (after) {
        await phone.sync()
        ck.remove(zone, 'event_members:EM')
      }
      await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], events: ['E'], people: [] })
    }
  })

  it('A itself, deleted on the phone when it came back, before its event did', async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
    await phone.sync()
    expect((await shown(phone)).meals).toContain(`A ${day(6)}`)
    await phone.remove('meals', 'A')
    await expectEverywhere(ck, [phone, ipad], { meals: [`B ${day(3)}`, `N ${day(5)}`], events: [], people: [] })
  })

  it('the dinner that won, deleted on the phone: A counts as deleted too (8.5), with all that goes with it', async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    await phone.remove('meals', 'N')
    elsewhere(ck, phone, 'meals', 'A', { title: 'A, edited' })
    await expectEverywhere(ck, [phone, ipad], { meals: [`B ${day(3)}`], events: [], people: [] })
  })
})

describe('when the whole zone is read (#425)', () => {
  it('once for each time such a row comes back, however many syncs follow', async () => {
    const { ck, phone, whole } = await lostOnThePhone()
    elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
    for (let i = 0; i < 5; i++) expect((await phone.sync()).kind).toBe('ok')
    expect(whole()).toBe(1)
    expect(await shown(phone)).toMatchObject(ALL)
    // It loses the day once more, and comes back once more.
    await phone.insert('meals', meal('N2', 8))
    elsewhere(ck, phone, 'meals', 'A', { date: day(8) })
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    elsewhere(ck, phone, 'meals', 'A', { date: day(9) })
    for (let i = 0; i < 5; i++) expect((await phone.sync()).kind).toBe('ok')
    expect(whole()).toBe(2)
    expect(await shown(phone)).toMatchObject(ALL)
  })

  it('not for ordinary changes, nor when A is edited elsewhere and loses its day again', async () => {
    const { ck, ipad, phone, whole } = await lostOnThePhone()
    elsewhere(ck, phone, 'meals', 'B', { title: 'B, edited' })
    elsewhere(ck, phone, 'meals', 'A', { title: 'A, edited' })
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    expect((await shown(phone)).meals).toEqual([`B ${day(3)}`, `N ${day(5)}`])
    await expectEverywhere(ck, [phone, ipad], { meals: [`B ${day(3)}`, `N ${day(5)}`], events: [], people: [] })
    await ipad.update('meals', 'B', { date: day(9) })
    await phone.remove('meals', 'N')
    await syncUntilQuiet([ipad, phone])
    expect(whole()).toBe(0)
  })

  it('not while another device replaces iCloud, which brings the event and the person itself', async () => {
    const { ck, ipad, phone, whole } = await lostOnThePhone()
    await turnOffSync(ipad.db)
    expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
    expect((await phone.sync()).kind).toBe('ok')
    for (const n of [6, 7, 8]) {
      elsewhere(ck, phone, 'meals', 'A', { date: day(n) })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await shown(phone)).meals).toContain(`A ${day(n)}`)
    }
    expect(whole()).toBe(0)
    expect((await ipad.upload()).kind).toBe('uploaded')
    for (let i = 0; i < 4; i++) expect((await phone.sync()).kind).toBe('ok')
    expect(whole()).toBe(0)
    expect(await shown(phone)).toMatchObject(ALL)
  })

  it('not when nothing that still waits can go with the row that came back', async () => {
    const { ipad, phone } = await household({
      seed: async (d) => {
        await d.insert('meals', meal('A', 1))
        await d.insert('tasks', { id: 'T', household_id: 'h1', title: 'Laundry' })
        await d.insert('task_members', { id: 'TM', task_id: 'T', member_id: 'm2' })
      },
    })
    const ck = phone.ck
    phone.clock = ipad.clock + 60_000
    await phone.insert('meals', meal('N', 5))
    elsewhere(ck, phone, 'meals', 'A', { date: day(5) })
    ck.remove(zone, 'tasks:T')
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    expect(Object.keys(JSON.parse((await phone.kv(KV_KEYS.syncFollowedDeletions))!).rows).sort()).toEqual(['meals:A', 'task_members:TM'])
    const whole = countWholeFetches(ck)
    elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `N ${day(5)}`], events: [], people: [] })
    expect(whole()).toBe(0)
  })
})

describe('the deletions of a dinner and of what goes with it go in one request (#425)', () => {
  for (const batch of [1, 2, 3, 200]) {
    it(`${batch} per batch, A moved before each of the phone's requests in turn: all of A is there, or none of it`, async () => {
      for (let at = 1; at < 12; at++) {
        const { ck, ipad, phone } = await lostOnThePhone({ batch })
        await phone.insert('lists', { id: 'l9', household_id: 'h1', name: 'Hardware' })
        let requests = 0
        ck.onBefore((call) => {
          if (call.user !== 'parent2' || call.method !== 'modifyAtomic' || ++requests !== at) return
          if (ck.record(zone, 'meals:A')) elsewhere(ck, phone, 'meals', 'A', { date: day(6) })
        })
        const from = ck.calls.length
        await phone.sync()
        ck.onBefore(null)
        const deletions = sentNames(ck, 'parent2', from).filter((names) => names.some((n) => ['meals:A', 'events:E', 'event_members:EM'].includes(n)))
        expect(deletions.length).toBeLessThanOrEqual(1)
        await syncUntilQuiet([phone, ipad])
        const { meals, events, people } = await shown(phone)
        const there = meals.includes(`A ${day(6)}`)
        await expectEverywhere(ck, [phone, ipad], { meals: [...(there ? [`A ${day(6)}`] : []), `B ${day(3)}`, `N ${day(5)}`], events: there ? ['E'] : [], people: there ? ['EM'] : [] })
        expect([events, people].flat().length).toBe(there ? 2 : 0)
        if (requests < at) break
      }
    })
  }

  for (const separate of [false, true]) {
    it(`two dinners lose their days and CloudKit refuses their deletions as too large for one request: they go without the group in the same push, ${separate ? 'each half as a call of its own' : 'halved within one call'}`, async () => {
      const { ipad, phone } = await household({
        seed: async (d) => {
          await seedDinners(d)
          await d.insert('meals', meal('A2', 2))
          await d.insert('events', event('E2', { meal_id: 'A2' }))
          await d.insert('event_members', { id: 'EM2', event_id: 'E2', member_id: 'm2' })
        },
      })
      const ck = phone.ck
      ck.itemLimit = 2
      ck.separateHalves = separate
      phone.clock = ipad.clock + 60_000
      await phone.insert('meals', meal('N', 5))
      await phone.insert('meals', meal('N2', 6))
      elsewhere(ck, phone, 'meals', 'A', { date: day(5) })
      elsewhere(ck, phone, 'meals', 'A2', { date: day(6) })
      const from = ck.calls.length
      expect((await phone.sync()).kind).toBe('ok')
      const lost = ['event_members:EM', 'event_members:EM2', 'events:E', 'events:E2', 'meals:A', 'meals:A2']
      expect(sentNames(ck, 'parent2', from).some((names) => lost.every((n) => names.includes(n)))).toBe(true)
      expect(ck.rowNames(zone).filter((n) => lost.includes(n))).toEqual([])
      await expectEverywhere(ck, [phone, ipad], { meals: [`B ${day(3)}`, `N ${day(5)}`, `N2 ${day(6)}`], events: [], people: [] })
    })
  }
})

describe('a row that comes back by a recheck of the version held in quarantine (#410, #425)', () => {
  type Held = { table: 'meals' | 'events'; id: string; move: Record<string, unknown>; edit: Record<string, unknown>; winner: Record<string, unknown> }
  const HELD: Held[] = [
    { table: 'meals', id: 'A', move: { date: day(6) }, edit: { title: 'mine' }, winner: meal('N', 1) },
    { table: 'events', id: 'E', move: { meal_id: 'B' }, edit: { title: 'mine' }, winner: event('N', { meal_id: 'A' }) },
  ]
  /** The phone holds a moved version of the row, which lost to its own unsent edit; then the row loses its place, and the winner is deleted. */
  async function held(c: Held) {
    const { ipad, phone } = await household()
    const ck = phone.ck
    const refuse = (build: string) => phone.remake({ build, extraValidate: (t, row) => (t === c.table && row.id === c.id ? 'stricter' : null) })
    refuse('1')
    elsewhere(ck, phone, c.table, c.id, c.move)
    phone.tick(60_000)
    await phone.update(c.table, c.id, c.edit)
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    phone.tick(60_000)
    putRow(ck, zone, c.table, await winnerRow(phone, c), `${phone.iso()}|elsewhere`)
    noPush(ck)
    expect((await phone.sync()).kind).toBe('error')
    expect(await phone.get(c.table, c.id)).toBeNull()
    expect(await phone.get('event_members', 'EM')).toBeNull()
    ck.remove(zone, `${c.table}:N`)
    return { ck, ipad, phone, refuse }
  }
  /** The winner as another device writes it: on a key this device has a row on, so not through fullRow. */
  async function winnerRow(d: SimDevice, c: Held) {
    const own = (await d.get(c.table, c.id))!
    const at = d.tick()
    return { ...own, ...c.winner, created_at: at, updated_at: at }
  }
  const WANT = { meals: { meals: [`A ${day(6)}`, `B ${day(3)}`], ...ALL }, events: { meals: [`A ${day(1)}`, `B ${day(3)}`], ...ALL } }

  for (const c of HELD) {
    it(`${c.table}: with the update that accepts it, all that goes with it comes back`, async () => {
      const { ck, ipad, phone } = await held(c)
      phone.remake({ build: '2', extraValidate: undefined })
      await expectEverywhere(ck, [phone, ipad], WANT[c.table])
    })

    it(`${c.table}: the same after an update that still refuses it`, async () => {
      const { ck, ipad, phone, refuse } = await held(c)
      refuse('1b')
      await phone.sync()
      await syncUntilQuiet([phone])
      phone.remake({ build: '2', extraValidate: undefined })
      await expectEverywhere(ck, [phone, ipad], WANT[c.table])
    })
  }
})
