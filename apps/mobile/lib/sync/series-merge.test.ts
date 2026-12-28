/**
 * Repeating events that two people change at the same time (docs/specs/household-sync.md 8.11, #453, #454, #455).
 *
 * Each story is told on three devices: the iPad and the phone change the same series without knowing of each other, and
 * the tablet only watches. It runs for every order in which the three can sync, with each of the two changes as the later
 * one, and every device must show the same calendar at the end: each day once, and no deleted day.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import type { Repos } from '../db/repos/types'
import { deleteEvent, updateEvent, type EditMode, type EventFields } from '../event-series'
import { expandEventRows } from '../recurrence'
import { FakeCloudKit } from './testing/fake-cloudkit'
import type { Fold } from './apply'
import { noSeriesChanges, settleSeries } from './series'
import { turnOffSync } from './state'
import { makeDevice, ownerZone, putRow, seedHousehold, setupHousehold, syncUntilQuiet, type SimDevice } from './testing/device'
import { SyncTransportError } from './types'

const [FROM, TO] = ['2026-12-02T00:00:00', '2026-12-10T00:00:00']
const at = (day: number, time = '17:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}`

interface House {
  ck: FakeCloudKit
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
  all: SimDevice[]
}

/** Piano, every day at five from December 2, with Mom; on three devices, synced. */
async function house(rule = 'FREQ=DAILY', engine: Parameters<typeof makeDevice>[1]['engine'] = {}): Promise<House> {
  const ck = new FakeCloudKit()
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', engine })
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.300Z', engine })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.600Z', engine })
  await seedHousehold(ipad)
  await ipad.insert('events', { id: 'S', household_id: 'h1', title: 'Piano', start_time: at(2), end_time: at(2, '18:00:00'), recurrence_rule: rule, member_id: 'm1' })
  await ipad.insert('event_members', { id: 'emS', event_id: 'S', member_id: 'm1' })
  await setupHousehold(ck, ipad, [phone, tablet])
  return { ck, ipad, phone, tablet, all: [ipad, phone, tablet] }
}

/** A person does something with the app's own functions; the rows get the time of the device's clock. */
async function does(d: SimDevice, fn: (r: Repos) => Promise<unknown>): Promise<void> {
  const from = (await d.db.get<{ seq: number | null }>('SELECT max(seq) AS seq FROM change_log'))?.seq ?? 0
  await fn(createRepos(d.db))
  const now = d.tick()
  for (const { table_name: table, row_id, op } of await d.db.all<{ table_name: string; row_id: string; op: string }>(
    `SELECT table_name, row_id, min(op) AS op FROM change_log WHERE seq > ? AND op <> 'D' GROUP BY table_name, row_id`,
    [from]
  )) {
    await d.db.run(`UPDATE "${table}" SET updated_at = ?${op === 'I' ? ', created_at = ?' : ''} WHERE id = ?`, op === 'I' ? [now, now, row_id] : [now, row_id])
  }
}

/** What the calendar of a device shows: day (and time, when it is not five), title and people. */
async function calendar(d: SimDevice, to = TO): Promise<string[]> {
  const rows = await createRepos(d.db).events.listRange('h1', FROM, to)
  return expandEventRows(rows, FROM, to).map((e) => {
    const time = e.start_time.slice(11, 16)
    return `${Number(e.start_time.slice(8, 10))}${time === '17:00' ? '' : ` ${time}`} ${e.title}${e.memberIds.join() === 'm1' ? '' : ` (${[...e.memberIds].sort().join('+')})`}`
  }).sort()
}
/** Entries for days `from` to `to` with one title. */
const days = (title: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i} ${title}`)

/** What a person does to the series on one device. The day is one the calendar shows there. */
type Act = (d: SimDevice) => Promise<void>
/** The id of the entry that this device's calendar shows on a day. */
async function shown(d: SimDevice, day: number): Promise<string> {
  const rows = await createRepos(d.db).events.listRange('h1', at(day, '00:00:00'), at(day + 1, '00:00:00'))
  const found = expandEventRows(rows, at(day, '00:00:00'), at(day + 1, '00:00:00'))
  expect(found.length, `${d.name} shows day ${day} once`).toBe(1)
  return found[0].id
}
const edit =
  (day: number, fields: EventFields, editMode: EditMode): Act =>
  async (d) => {
    const id = await shown(d, day)
    await does(d, (r) => updateEvent(r, { id, editMode, fields }))
  }
const remove =
  (day: number, editMode: EditMode): Act =>
  async (d) => {
    const id = await shown(d, day)
    await does(d, (r) => deleteEvent(r, { id, editMode }))
  }
const one = (day: number, title: string, extra: EventFields = {}) => edit(day, { title, ...extra }, 'this')
const split = (day: number, title: string, extra: EventFields = {}) => edit(day, { title, ...extra }, 'thisAndFollowing')
const rename = (title: string, extra: EventFields = {}) => edit(2, { title, ...extra }, 'all')
const acts =
  (...list: Act[]): Act =>
  async (d) => {
    for (const act of list) await act(d)
  }

/** Every order in both ways, for a longer search (SERIES_FULL=1). */
const FULL = !!process.env.SERIES_FULL

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
]

/** Every device has the same rows, iCloud too, and nothing waits or is sent again. */
async function settled(h: House, what: string): Promise<void> {
  await syncUntilQuiet(h.all)
  const from = h.ck.calls.length
  for (const d of h.all) {
    const r = await d.sync()
    expect(r, `${what}: ${d.name}`).toMatchObject({ kind: 'ok', applied: 0, pushed: 0 })
    expect(await d.changeLog(), `${what}: ${d.name}`).toEqual([])
    expect(await d.quarantine(), `${what}: ${d.name}`).toEqual([])
    for (const table of ['events', 'event_members']) expect(await d.all(table), `${what}: ${table} on ${d.name}`).toEqual(await h.ipad.all(table))
    const series = await d.db.all<{ id: string; recurrence_rule: string; start_time: string; exdates: string }>('SELECT * FROM events WHERE recurrence_rule IS NOT NULL')
    expect(JSON.parse((await d.kv('sync.seriesBase')) ?? '{}'), `${what}: ${d.name}`).toEqual(
      Object.fromEntries(series.map((s) => [s.id, { rule: s.recurrence_rule, start: s.start_time, exdates: JSON.parse(s.exdates) as string[] }]))
    )
  }
  expect(h.ck.calls.slice(from).filter((c) => c.method === 'modifyAtomic'), what).toEqual([])
}

interface Story {
  /** Before the two are apart, on the iPad. */
  before?: Act
  rule?: string
  /** What the third device does, before it syncs. */
  third?: Act
  /** More to check once all is settled. */
  then?: (h: House, later: 'a' | 'b') => Promise<void>
}

/**
 * The iPad does `a` and the phone does `b`, neither knowing of the other. `expected` is the calendar at the end, or what
 * it is when `a` or `b` was the later one.
 */
function story(title: string, a: Act, b: Act, expected: string[] | ((later: 'a' | 'b') => string[]), opts: Story = {}): void {
  it(title, async () => {
    for (const later of ['a', 'b'] as const) {
      for (const [i, order] of ORDERS.entries()) {
        // One after the other, round after round; or the first two settle everything before the last one is back. Each
        // order is told in one of the two ways, the other way round for the other `later`.
        for (const lastIsAway of FULL ? [false, true] : [(i % 2 === 0) === (later === 'a')]) {
          const h = await house(opts.rule)
          if (opts.before) await opts.before(h.ipad)
          await syncUntilQuiet(h.all)
          h[later === 'a' ? 'ipad' : 'phone'].tick(60_000)
          await a(h.ipad)
          await b(h.phone)
          if (opts.third) await opts.third(h.tablet)
          const devices = order.map((i) => h.all[i])
          const what = `${devices.map((d) => d.name).join(', ')}${lastIsAway ? ' (away)' : ''}, ${later === 'a' ? 'ipad' : 'phone'} later`
          if (lastIsAway) await syncUntilQuiet(devices.slice(0, 2))
          await syncUntilQuiet(devices)
          for (const d of h.all) expect(await calendar(d), `${what}: ${d.name}`).toEqual(typeof expected === 'function' ? expected(later) : expected)
          await settled(h, what)
          if (opts.then) await opts.then(h, later)
        }
      }
    }
  })
}

describe('the deleted days of a series (8.11 rule 1, #453)', () => {
  story('each deletes another day: both stay deleted', remove(4, 'this'), remove(6, 'this'), [...days('Piano', 2, 3), '5 Piano', ...days('Piano', 7, 9)])

  // The title is that of the later version of the row, as ever (8.3).
  story('one deletes a day, the other renames the series', remove(4, 'this'), rename('Violin'), (later) => {
    const title = later === 'b' ? 'Violin' : 'Piano'
    return [...days(title, 2, 3), ...days(title, 5, 9)]
  })

  story(
    'one deletes a day, the other moves the series to another time: the day moves with it',
    remove(4, 'this'),
    edit(3, { start_time: at(3, '19:00:00') }, 'all'),
    (later) => [2, 3, 5, 6, 7, 8, 9].map((d) => (later === 'b' ? `${d} 19:00 Piano` : `${d} Piano`))
  )

  story(
    'one deletes a day, the other changes how it repeats, which brings back the days deleted before: only the new one is gone',
    remove(4, 'this'),
    rename('Piano', { recurrence_rule: 'FREQ=DAILY;INTERVAL=2' }),
    (later) => (later === 'b' ? ['2 Piano', '6 Piano', '8 Piano'] : ['2 Piano', '3 Piano', '5 Piano', '7 Piano', '9 Piano']),
    { before: acts(remove(6, 'this'), remove(8, 'this')) }
  )

  story(
    'one moves the series to another time, the other changes how it repeats: a day deleted before is back with that',
    edit(3, { start_time: at(3, '19:00:00') }, 'all'),
    rename('Piano', { recurrence_rule: 'FREQ=DAILY;INTERVAL=2' }),
    (later) => (later === 'b' ? ['2 Piano', '4 Piano', '6 Piano', '8 Piano'] : [2, 3, 4, 5, 6, 7, 9].map((d) => `${d} 19:00 Piano`)),
    { before: remove(8, 'this') }
  )

  story('both delete the same day', remove(4, 'this'), remove(4, 'this'), [...days('Piano', 2, 3), ...days('Piano', 5, 9)])

  story('three people each delete another day', remove(4, 'this'), remove(6, 'this'), [...days('Piano', 2, 3), '5 Piano', '7 Piano', '9 Piano'], { third: remove(8, 'this') })
})

describe('one deletes a day, the other edits it: the deletion wins, as for a single event (8.11 rule 6, #453)', () => {
  const nobody = async (h: House) => expect((await h.ipad.all('event_members')).map((m) => m.event_id)).toEqual(['S'])

  story('a first edit', remove(4, 'this'), one(4, 'Recital', { memberIds: ['m1', 'm2'] }), [...days('Piano', 2, 3), ...days('Piano', 5, 9)], { then: nobody })

  story('a day that was edited before', remove(4, 'this'), one(4, 'Recital in town'), [...days('Piano', 2, 3), ...days('Piano', 5, 9)], { before: one(4, 'Recital'), then: nobody })

  story('"this and following" deleted, and a later day edited for the first time', remove(4, 'thisAndFollowing'), one(5, 'Recital'), days('Piano', 2, 3), { then: nobody })

  story('the edited day before the deleted ones stays', remove(5, 'thisAndFollowing'), one(4, 'Recital'), ['2 Piano', '3 Piano', '4 Recital'])
})

describe('one edited day per series and day (8.11 rule 7, #455)', () => {
  story('both edit the same day: the edited day made last stays, with its people', one(4, 'Recital', { memberIds: ['m1', 'm2'] }), one(4, 'No piano', { memberIds: ['m2'] }), (later) => [
    ...days('Piano', 2, 3),
    later === 'a' ? '4 Recital (m1+m2)' : '4 No piano (m2)',
    ...days('Piano', 5, 9),
  ])

  story('all three edit the same day', one(4, 'Recital'), one(4, 'No piano'), (later) => [...days('Piano', 2, 3), later === 'a' ? '4 Recital' : '4 No piano', ...days('Piano', 5, 9)], {
    third: one(4, 'Practice'),
    then: async (h) => expect((await h.ipad.all('events')).length).toBe(2),
  })

  story('one of them moved the day to another time and date', one(4, 'Recital', { start_time: at(7, '10:00:00'), end_time: at(7, '11:00:00') }), one(4, 'No piano'), (later) =>
    later === 'a' ? [...days('Piano', 2, 3), ...days('Piano', 5, 6), '7 10:00 Recital', ...days('Piano', 7, 9)] : [...days('Piano', 2, 3), '4 No piano', ...days('Piano', 5, 9)]
  )

  story('different days: both stay', one(4, 'Recital'), one(5, 'No piano'), [...days('Piano', 2, 3), '4 Recital', '5 No piano', ...days('Piano', 6, 9)])
})

describe('one edits a day, the other moves the series to another time (8.11 rule 5)', () => {
  const evening = (...ds: number[]) => ds.map((d) => `${d} 19:00 Piano`)
  const moved = edit(3, { start_time: at(3, '19:00:00') }, 'all')

  story('a first edit: it is the only one on that day', one(4, 'Recital'), moved, [...evening(2, 3), '4 Recital', ...evening(5, 6, 7, 8, 9)])

  // The edited day is one row: the later of the two versions of it stays (8.3), and moving the series moved it too.
  story('a day edited before', one(4, 'Recital in town'), moved, (later) => [...evening(2, 3), later === 'a' ? '4 Recital in town' : '4 Recital', ...evening(5, 6, 7, 8, 9)], { before: one(4, 'Recital') })

  story('both, and the third edits the same day', one(4, 'Recital'), moved, [...evening(2, 3), '4 Practice', ...evening(5, 6, 7, 8, 9)], {
    third: async (d) => {
      d.tick(120_000)
      await one(4, 'Practice')(d)
    },
  })
})

describe('"this and following" while another changes the series (8.11 rules 1, 4 and 5, #454)', () => {
  const HEAD = (later: 'a' | 'b', b: string) => (later === 'b' ? b : 'Piano')

  story('the other renames it: the old series keeps its end', split(4, 'Violin'), rename('Piano with Eva'), (later) => [...days(HEAD(later, 'Piano with Eva'), 2, 3), ...days('Violin', 4, 9)])

  story(
    'the other changes how it repeats: the old series keeps its end all the same',
    split(5, 'Violin'),
    rename('Piano', { recurrence_rule: 'FREQ=DAILY;INTERVAL=2' }),
    (later) => [...(later === 'b' ? ['2 Piano', '4 Piano'] : days('Piano', 2, 4)), ...days('Violin', 5, 9)]
  )

  story('a series that counts its days', split(4, 'Violin'), rename('Piano with Eva'), (later) => [...days(HEAD(later, 'Piano with Eva'), 2, 3), ...days('Violin', 4, 7)], { rule: 'FREQ=DAILY;COUNT=6' })

  story('the other deletes a later day: it is deleted in the new series', split(4, 'Violin'), remove(6, 'this'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Violin', 7, 9)])

  story(
    'the same when the new series is at another time',
    split(4, 'Violin', { start_time: at(4, '19:00:00') }),
    remove(6, 'this'),
    [...days('Piano', 2, 3), '4 19:00 Violin', '5 19:00 Violin', '7 19:00 Violin', '8 19:00 Violin', '9 19:00 Violin']
  )

  story('the other edits a later day for the first time: it goes to the new series', split(4, 'Violin'), one(5, 'Recital', { memberIds: ['m1', 'm2'] }), [
    ...days('Piano', 2, 3),
    '4 Violin',
    '5 Recital (m1+m2)',
    ...days('Violin', 6, 9),
  ])

  story(
    'the same when the new series is at another time',
    split(4, 'Violin', { start_time: at(4, '19:00:00') }),
    one(5, 'Recital'),
    [...days('Piano', 2, 3), '4 19:00 Violin', '5 Recital', '6 19:00 Violin', '7 19:00 Violin', '8 19:00 Violin', '9 19:00 Violin']
  )

  story('the same when the new series was moved to other days', split(4, 'Violin', { start_time: at(5) }), one(6, 'Recital'), [...days('Piano', 2, 3), '5 Violin', '6 Recital', '6 Violin', '8 Violin', '9 Violin'])

  story('the new series has no such day: the edited day gives way', split(4, 'Violin', { recurrence_rule: 'FREQ=DAILY;INTERVAL=2' }), one(5, 'Recital'), [...days('Piano', 2, 3), '4 Violin', '6 Violin', '8 Violin'], {
    then: async (h) => expect((await h.ipad.all('events')).length).toBe(2),
  })

  story('the edited day before the split stays with the old series', split(5, 'Violin'), one(4, 'Recital'), [...days('Piano', 2, 3), '4 Recital', ...days('Violin', 5, 9)])

  story('the third device edited the day', split(4, 'Violin'), rename('Piano with Eva'), (later) => [...days(HEAD(later, 'Piano with Eva'), 2, 3), '4 Violin', '5 Recital', ...days('Violin', 6, 9)], { third: one(5, 'Recital') })

  story('the other deletes "this and following" later: the new series ends there', split(4, 'Violin'), remove(6, 'thisAndFollowing'), [...days('Piano', 2, 3), ...days('Violin', 4, 5)])

  story('the other deletes "this and following" from before it: the new series goes', split(6, 'Violin'), remove(4, 'thisAndFollowing'), days('Piano', 2, 3), {
    then: async (h) => expect((await h.ipad.all('events')).map((e) => e.id)).toEqual(['S']),
  })

  story('the other deletes from the same day on', split(4, 'Violin'), remove(4, 'thisAndFollowing'), days('Piano', 2, 3))

  story('split twice, and the other deletes a part of both', acts(split(4, 'Violin'), split(7, 'Drums')), remove(6, 'thisAndFollowing'), [...days('Piano', 2, 3), ...days('Violin', 4, 5)])

  story(
    'a series split off before stays when somebody deletes the days before it, while another splits those',
    split(5, 'Violin'),
    remove(4, 'thisAndFollowing'),
    [...days('Piano', 2, 3), ...days('Drums', 7, 9)],
    { before: split(7, 'Drums') }
  )

  story(
    'or renames the series meanwhile',
    rename('Piano with Eva'),
    remove(4, 'thisAndFollowing'),
    (later) => [...days(later === 'a' ? 'Piano with Eva' : 'Piano', 2, 3), ...days('Drums', 7, 9)],
    { before: split(7, 'Drums') }
  )

  story(
    'nor does it reach what was split off that one since',
    acts(split(8, 'Flute'), remove(7, 'this'), rename('Piano with Eva')),
    remove(4, 'thisAndFollowing'),
    (later) => [...days(later === 'a' ? 'Piano with Eva' : 'Piano', 2, 3), ...days('Flute', 8, 9)],
    { before: split(7, 'Drums') }
  )

  story(
    'also when that one is deleted',
    acts(split(8, 'Flute'), remove(7, 'all'), rename('Piano with Eva')),
    remove(4, 'thisAndFollowing'),
    (later) => [...days(later === 'a' ? 'Piano with Eva' : 'Piano', 2, 3), ...days('Flute', 8, 9)],
    { before: split(7, 'Drums') }
  )

  story('the split leaves one event, and the other deletes from before it', split(6, 'Drums', { recurrence_rule: null }), remove(4, 'thisAndFollowing'), days('Piano', 2, 3))

  story('the other takes the end of the series away: the new series goes on', split(4, 'Violin'), rename('Piano', { recurrence_rule: 'FREQ=DAILY' }), [...days('Piano', 2, 3), ...days('Violin', 4, 9)], {
    rule: 'FREQ=DAILY;UNTIL=20261207T235959Z',
  })

  story('the other gives the series an end: the new series ends there', split(4, 'Violin'), rename('Piano', { recurrence_rule: 'FREQ=DAILY;UNTIL=20261207T235959Z' }), [...days('Piano', 2, 3), ...days('Violin', 4, 7)])
})

describe('an end that a person took away on purpose stays away (8.11 rule 1)', () => {
  const ends = 'FREQ=DAILY;UNTIL=20261205T235959Z'
  const goesOn = rename('Piano', { recurrence_rule: 'FREQ=DAILY' })

  story('while the other renames the series', goesOn, rename('Violin'), (later) => days(later === 'b' ? 'Violin' : 'Piano', 2, 9), { rule: ends })

  story('while the other deletes a day', goesOn, remove(4, 'this'), [...days('Piano', 2, 3), ...days('Piano', 5, 9)], { rule: ends })

  story('while the other edits a day', goesOn, one(4, 'Recital'), [...days('Piano', 2, 3), '4 Recital', ...days('Piano', 5, 9)], { rule: ends })

  it('after a split, when the new series was deleted: a later rename elsewhere does not bring the end back', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await syncUntilQuiet(h.all)
    await remove(5, 'all')(h.ipad)
    await goesOn(h.ipad)
    h.phone.tick(60_000)
    await rename('Piano with Eva')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(days('Piano with Eva', 2, 9))
    await settled(h, 'the end')
  })
})

describe('one splits a series that repeats weekly, the other moves it by two days', () => {
  it.each([
    ['it repeats five times', 'FREQ=WEEKLY;COUNT=5'],
    ['it repeats until a day', 'FREQ=WEEKLY;UNTIL=20261231T235959Z'],
  ])('%s: the old series keeps every day before the split', async (_what, rule) => {
    for (const order of ORDERS) {
      const h = await house(rule)
      await split(16, 'Violin')(h.ipad)
      h.phone.tick(60_000)
      await edit(2, { start_time: at(4), end_time: at(4, '18:00:00') }, 'all')(h.phone)
      await syncUntilQuiet(order.map((i) => h.all[i]))
      for (const d of h.all) expect(await calendar(d, '2027-01-31T00:00:00'), `${order.join()}: ${d.name}`).toEqual(['11 Piano', '16 Violin', '23 Violin', '30 Violin', '4 Piano'])
      await settled(h, order.join())
    }
  })
})

describe('two splits of one series (8.11 rules 2 and 3, #454)', () => {
  const twoSeries = (later: number) => async (h: House) => expect((await h.ipad.all('events')).map((e) => e.id)).toEqual(['S', 'S.20261204', `S.202612${String(later).padStart(2, '0')}`])

  story('on different days: they share the days out', split(4, 'Violin'), split(6, 'Drums'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 9)], { then: twoSeries(6) })

  story('on the same day: one new series, with the people of both', split(4, 'Violin', { memberIds: ['m1', 'm2'] }), split(4, 'Drums'), (later) => [
    ...days('Piano', 2, 3),
    ...[4, 5, 6, 7, 8, 9].map((d) => `${d} ${later === 'a' ? 'Violin' : 'Drums'} (m1+m2)`),
  ])

  story(
    'with a deleted day and an edited day in the first new series: they go with their days',
    acts(split(4, 'Violin'), remove(8, 'this'), one(7, 'Recital')),
    split(6, 'Drums'),
    [...days('Piano', 2, 3), ...days('Violin', 4, 5), '6 Drums', '7 Recital', '9 Drums']
  )

  story(
    'also when the first new series repeats in another way',
    acts(split(4, 'Violin', { recurrence_rule: 'FREQ=DAILY;UNTIL=20261209T235959Z' }), remove(8, 'this')),
    split(6, 'Drums'),
    [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 7), '9 Drums']
  )

  story('one deletes the end of its new series, the other splits twice', acts(split(4, 'Violin'), remove(7, 'thisAndFollowing')), acts(split(5, 'Flute'), split(8, 'Drums')), [
    ...days('Piano', 2, 3),
    '4 Violin',
    ...days('Flute', 5, 6),
  ])

  story(
    'one deletes the end of its new series: what was split off before stays',
    acts(split(4, 'Violin'), remove(6, 'thisAndFollowing')),
    split(5, 'Flute'),
    [...days('Piano', 2, 3), '4 Violin', '5 Flute', ...days('Drums', 8, 9)],
    { before: split(8, 'Drums') }
  )

  story('one splits twice', acts(split(4, 'Violin'), split(7, 'Flute')), split(5, 'Drums'), [...days('Piano', 2, 3), '4 Violin', ...days('Drums', 5, 6), ...days('Flute', 7, 9)])

  story('a day edited before is in the new series that has its day', split(4, 'Violin'), split(5, 'Drums'), [...days('Piano', 2, 3), '4 Violin', ...days('Drums', 5, 7), '8 Recital', '9 Drums'], { before: one(8, 'Recital') })

  story('and the third edits a day for the first time', split(4, 'Violin'), split(6, 'Drums'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 7), '8 Recital', '9 Drums'], { third: one(8, 'Recital') })

  story('all three split', split(4, 'Violin'), split(6, 'Drums'), [...days('Piano', 2, 3), '4 Violin', '5 Flute', ...days('Drums', 6, 9)], { third: split(5, 'Flute') })

  story(
    'one of them does not repeat any more',
    split(4, 'Violin'),
    split(6, 'Drums', { recurrence_rule: null }),
    [...days('Piano', 2, 3), ...days('Violin', 4, 5), '6 Drums']
  )

  story('the one split off first was moved after the other: each has the days from its start', split(4, 'Violin', { start_time: at(8) }), split(6, 'Drums'), [
    ...days('Piano', 2, 3),
    ...days('Drums', 6, 7),
    ...days('Violin', 8, 9),
  ])

  story('one of them starts on the day of the other', split(4, 'Violin', { start_time: at(6) }), split(6, 'Drums'), [...days('Piano', 2, 3), ...days('Drums', 6, 9)], {
    then: async (h) => expect((await h.ipad.all('events')).map((e) => e.id)).toEqual(['S', 'S.20261206']),
  })
})

describe('the old series is deleted after a split (8.11 rule 4)', () => {
  const headGone = acts(split(4, 'Violin'), remove(2, 'all'))

  story('a day deleted elsewhere is deleted from the new series', headGone, remove(6, 'this'), [...days('Violin', 4, 5), ...days('Violin', 7, 9)])

  story('days deleted elsewhere with "this and following" too', headGone, remove(6, 'thisAndFollowing'), days('Violin', 4, 5))

  story('and an end set elsewhere is the end of the new series', headGone, rename('Piano', { recurrence_rule: 'FREQ=DAILY;UNTIL=20261207T235959Z' }), days('Violin', 4, 7))

  story('a day edited elsewhere for the first time goes with the old series (8.4)', headGone, one(6, 'Recital'), days('Violin', 4, 9))

  story(
    'a new series that is deleted takes no days from another one',
    remove(6, 'all'),
    acts(remove(8, 'this'), split(4, 'Drums', { recurrence_rule: 'FREQ=DAILY' })),
    [...days('Piano', 2, 3), ...days('Drums', 4, 9)],
    { before: split(6, 'Violin') }
  )

  story('without a split it is just gone', remove(2, 'all'), remove(6, 'this'), [])
})

describe('both delete "this and following", and one of them has split the series (8.11 rule 4)', () => {
  story('the new series goes, though its own side deleted only the days before it', acts(split(7, 'Violin'), remove(4, 'thisAndFollowing')), remove(4, 'thisAndFollowing'), days('Piano', 2, 3))

  story('the deletion counts also when its person splits the series before it afterwards', acts(remove(7, 'thisAndFollowing'), split(5, 'Violin')), split(7, 'Drums'), [
    ...days('Piano', 2, 4),
    ...days('Violin', 5, 6),
  ])

  story('who splits the series and then deletes the days before that means no later days', acts(split(7, 'Violin'), remove(5, 'thisAndFollowing')), split(9, 'Drums'), [
    ...days('Piano', 2, 4),
    ...days('Violin', 7, 8),
    '9 Drums',
  ])

  story('also when the other splits twice', acts(split(7, 'Violin'), remove(5, 'thisAndFollowing')), acts(split(4, 'Cello'), split(9, 'Drums')), [
    ...days('Piano', 2, 3),
    '4 Cello',
    ...days('Violin', 7, 8),
    '9 Drums',
  ])

  story('also when the series was split before both of them', acts(remove(5, 'thisAndFollowing'), split(4, 'Cello')), split(9, 'Drums'), [
    ...days('Piano', 2, 3),
    '4 Cello',
    ...days('Violin', 7, 8),
    '9 Drums',
  ], { before: split(7, 'Violin') })

  story('all that the other split off goes when only the other split', remove(5, 'thisAndFollowing'), acts(split(6, 'Cello'), split(8, 'Drums')), days('Piano', 2, 4))

  story('of two such deletions the sooner one counts', acts(split(7, 'Violin'), remove(5, 'thisAndFollowing')), remove(8, 'thisAndFollowing'), [...days('Piano', 2, 4), '7 Violin'])
})

describe('a split that is sent in two requests, and the same days are deleted meanwhile (8.11 rule 4)', () => {
  /** The iPad sends the new series, and `then` happens before it can send the end of the old one. */
  const sendsNew = (h: House, then: () => Promise<void> | void) => {
    h.ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner' || !(call.saves ?? []).includes('events:S.20261204')) return
      h.ck.onAfter(null)
      await then()
    })
  }
  const ended = async (h: House) => {
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(days('Piano', 2, 3))
    await settled(h, 'the end')
  }

  it('the other device has the new series when it sends the deletion', async () => {
    const h = await house()
    h.ipad.remake({ batchSize: 1 })
    await split(4, 'Violin')(h.ipad)
    await remove(4, 'thisAndFollowing')(h.phone)
    sendsNew(h, async () => void expect((await h.phone.sync()).kind).toBe('ok'))
    await h.ipad.sync()
    await ended(h)
  })

  it('the other device sends the deletion before it has the new series', async () => {
    const h = await house()
    h.ipad.remake({ batchSize: 1 })
    await split(4, 'Violin')(h.ipad)
    await remove(4, 'thisAndFollowing')(h.phone)
    // The phone has looked at the zone, and has not sent anything yet, when the iPad begins and loses the network half way.
    h.ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      h.ck.onBefore(null)
      sendsNew(h, () => h.ck.inject({ method: 'modifyAtomic', code: 'networkFailure', user: 'owner' }))
      expect((await h.ipad.sync()).kind).not.toBe('ok')
    })
    expect((await h.phone.sync()).kind).toBe('ok')
    await ended(h)
  })
})

describe('one sync is enough', () => {
  /** The iPad does `a` and syncs; the phone, which did `b`, shows all as it must be after its first sync. */
  const atOnce = (title: string, a: Act, b: Act, expected: string[], whilePushing = false) =>
    it(title, async () => {
      const h = await house('FREQ=DAILY;UNTIL=20261207T235959Z')
      await a(h.ipad)
      h.phone.tick(60_000)
      await b(h.phone)
      if (!whilePushing) await syncUntilQuiet([h.ipad])
      else {
        h.ck.onBefore(async (call) => {
          if (call.method !== 'modifyAtomic') return
          h.ck.onBefore(null)
          await syncUntilQuiet([h.ipad])
        })
      }
      expect((await h.phone.sync()).kind).toBe('ok')
      expect(await calendar(h.phone)).toEqual(expected)
      await syncUntilQuiet(h.all)
      for (const d of h.all) expect(await calendar(d), d.name).toEqual(expected)
      await settled(h, 'the end')
    })

  atOnce('a day edited for the first time goes to the new series', split(4, 'Violin'), one(5, 'Recital'), [...days('Piano', 2, 3), '4 Violin', '5 Recital', ...days('Violin', 6, 7)])
  atOnce('also when the old series was renamed there too', split(4, 'Violin'), acts(one(5, 'Recital'), rename('Cello')), [...days('Cello', 2, 3), '4 Violin', '5 Recital', ...days('Violin', 6, 7)])
  atOnce('when the split comes between the pull and the push: a deleted day', split(4, 'Violin'), remove(6, 'this'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), '7 Violin'], true)
  atOnce('when the split comes between the pull and the push: "this and following" deleted from the same day', split(4, 'Violin'), remove(4, 'thisAndFollowing'), days('Piano', 2, 3), true)
  atOnce('when the split comes between the pull and the push: the end taken away', split(4, 'Violin'), edit(2, { recurrence_rule: 'FREQ=DAILY' }, 'all'), [...days('Piano', 2, 3), ...days('Violin', 4, 9)], true)

  it('a merged series is sent, also when the version it was merged with is saved again before that', async () => {
    const h = await house()
    await remove(6, 'this')(h.phone)
    h.ipad.tick(60_000)
    await remove(4, 'this')(h.ipad)
    expect((await h.ipad.sync()).kind).toBe('ok')
    h.ck.inject({ method: 'modifyAtomic', code: 'networkFailure', user: 'parent2' })
    expect((await h.phone.sync()).kind).not.toBe('ok')
    // As a Replace saves it: the same row with a new stamp.
    const row = (await h.ipad.get('events', 'S'))!
    putRow(h.ck, ownerZone('owner'), 'events', row, `${new Date(Date.parse(String(row.updated_at)) + 1000).toISOString()}|dev-other`)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), '5 Piano', ...days('Piano', 7, 9)])
    await settled(h, 'the end')
  })

  it('of two edited days of one day, the one that lost is noted with the one it lost to (8.5)', async () => {
    const folds: Fold[] = []
    const h = await house('FREQ=DAILY', { onFold: (f) => void folds.push(f) })
    await one(4, 'Recital')(h.ipad)
    h.phone.tick(60_000)
    await one(4, 'Practice')(h.phone)
    const [first] = (await h.ipad.all('events')).filter((e) => e.title === 'Recital')
    const [last] = (await h.phone.all('events')).filter((e) => e.title === 'Practice')
    await syncUntilQuiet([h.ipad, h.phone])
    expect(folds).toEqual([{ table: 'events', loser: first.id, winner: last.id }])
  })
})

describe('what a person does after it was settled', () => {
  it('a day that was deleted, and that a changed repeat brings back, stays when the series is split again', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await remove(6, 'this')(h.phone)
    await syncUntilQuiet(h.all)
    h.phone.tick(60_000)
    await edit(5, { recurrence_rule: 'FREQ=DAILY;UNTIL=20261209T235959Z' }, 'all')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 9)])
    await split(8, 'Drums')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 7), ...days('Drums', 8, 9)])
    await settled(h, 'the end')
  })

  it('two splits that a person let overlap stay so on a device that gets both at once', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await split(6, 'Drums')(h.phone)
    await syncUntilQuiet(h.all)
    h.ipad.tick(60_000)
    await edit(4, { recurrence_rule: 'FREQ=DAILY' }, 'all')(h.ipad)
    await syncUntilQuiet([h.ipad, h.phone])
    await turnOffSync(h.tablet.db)
    expect((await h.tablet.engine.join(ownerZone('owner'))).kind).toBe('joined')
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 9), ...days('Drums', 6, 9)].sort())
    await settled(h, 'the end')
  })

  it('an old series that a person let go on after the split does so on a device that was away', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await syncUntilQuiet([h.ipad, h.phone])
    await rename('Piano', { recurrence_rule: 'FREQ=DAILY' })(h.phone)
    await syncUntilQuiet([h.phone, h.ipad])
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 9), ...days('Violin', 4, 9)].sort())
    await settled(h, 'the end')
  })

  it('days that a person let come back after "this and following" can be edited, also when the later change was another one', async () => {
    const h = await house()
    await remove(6, 'thisAndFollowing')(h.ipad)
    await syncUntilQuiet(h.all)
    await rename('Piano', { recurrence_rule: 'FREQ=DAILY' })(h.ipad)
    h.phone.tick(60_000)
    await rename('Piano with Eva')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(days('Piano with Eva', 2, 9))
    await one(8, 'Recital')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano with Eva', 2, 7), '8 Recital', '9 Piano with Eva'])
    await settled(h, 'the end')
  })

  it('a deleted day that a person let come back in the new series stays, also when the old one is settled again', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await remove(6, 'this')(h.phone)
    await syncUntilQuiet(h.all)
    await edit(4, { recurrence_rule: 'FREQ=DAILY;UNTIL=20261209T235959Z' }, 'all')(h.ipad)
    await syncUntilQuiet(h.all)
    await rename('Piano with Eva')(h.ipad)
    await remove(3, 'thisAndFollowing')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect((await calendar(d)).filter((x) => !x.startsWith('2')), d.name).toEqual(days('Violin', 4, 9))
    await settled(h, 'the end')
  })

  it('a day that was split off alone and repeats now is no new split: it keeps its days beside one', async () => {
    const h = await house()
    await split(6, 'Exam', { recurrence_rule: null })(h.ipad)
    await rename('Piano', { recurrence_rule: 'FREQ=DAILY' })(h.ipad)
    await syncUntilQuiet(h.all)
    await does(h.ipad, (r) => updateEvent(r, { id: 'S.20261206', fields: { recurrence_rule: 'FREQ=DAILY;INTERVAL=3' } }))
    await split(8, 'Drums')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 7), ...days('Drums', 8, 9), '6 Exam', '9 Exam'].sort())
    await settled(h, 'the end')
  })

  it('a person can let two new series overlap: no other device takes days away for that', async () => {
    const h = await house()
    await split(6, 'Violin')(h.ipad)
    await syncUntilQuiet(h.all)
    await split(4, 'Drums', { recurrence_rule: 'FREQ=DAILY' })(h.phone)
    for (const d of [h.phone, h.tablet, h.ipad]) expect((await d.sync()).kind).toBe('ok')
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Drums', 4, 9), ...days('Violin', 6, 9)].sort())
    await settled(h, 'the end')
  })

  it('an edit made meanwhile, later than the split, wins over what another device settled', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await syncUntilQuiet([h.ipad, h.tablet])
    await split(6, 'Drums')(h.phone)
    h.tablet.tick(600_000)
    await edit(5, { title: 'Cello' }, 'all')(h.tablet)
    await syncUntilQuiet([h.phone, h.ipad])
    expect(await calendar(h.ipad)).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 9)])
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Cello', 4, 5), ...days('Drums', 6, 9)])
    await settled(h, 'the end')
  })

  it('the own save whose answer was lost is not another person: a repeat changed after it brings the day back', async () => {
    const h = await house()
    await remove(4, 'this')(h.phone)
    h.ck.onAfter((call) => {
      if (call.method === 'modifyAtomic') throw new SyncTransportError('responseLost')
    })
    expect((await h.phone.sync()).kind).not.toBe('ok')
    h.ck.onAfter(null)
    await rename('Piano', { recurrence_rule: 'FREQ=DAILY;UNTIL=20261208T235959Z' })(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(days('Piano', 2, 8))
    await settled(h, 'the end')
  })
})

describe('what the merge has to work with', () => {
  const forget = async (h: House, value: string | null) => {
    for (const d of h.all) await (value === null ? d.db.run(`DELETE FROM kv WHERE key = 'sync.seriesBase'`) : d.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.seriesBase'`, [value]))
  }
  it('the common version is written only when it changed', async () => {
    const h = await house()
    await h.phone.db.exec('CREATE TEMP TABLE written (key TEXT)')
    for (const op of ['INSERT', 'UPDATE']) {
      await h.phone.db.exec(`CREATE TEMP TRIGGER on_${op} AFTER ${op} ON main.kv WHEN new.key = 'sync.seriesBase' BEGIN INSERT INTO written VALUES (new.key); END`)
    }
    const written = async () => (await h.phone.db.all('SELECT key FROM written')).length
    await h.ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Trip' })
    await rename('Violin')(h.ipad)
    await syncUntilQuiet(h.all)
    expect(await written()).toBe(0)
    await remove(4, 'this')(h.ipad)
    await syncUntilQuiet(h.all)
    expect(await written()).toBe(1)
  })

  // The app was updated while a change waited, or the key is damaged.
  for (const [what, value] of [
    ['no common version', null],
    ['a damaged one', '{"S":{"rule":7,"start":"2026-12-02T17:00:00","exdates":[]},"T":[]}'],
    ['one without its start', '{"S":{"rule":"FREQ=DAILY","exdates":["2026-12-08T17:00:00"]}}'],
    ['no JSON', '{'],
  ] as const) {
    it(`${what}: the deleted days of both and the sooner end stand`, async () => {
      for (const [a, b, expected] of [
        [remove(4, 'this'), remove(6, 'this'), [...days('Piano', 2, 3), '5 Piano', ...days('Piano', 7, 9)]],
        [split(4, 'Violin'), rename('Piano with Eva'), [...days('Piano with Eva', 2, 3), ...days('Violin', 4, 9)]],
      ] as const) {
        for (const order of ORDERS) {
          const h = await house()
          await a(h.ipad)
          h.phone.tick(60_000)
          await b(h.phone)
          await forget(h, value)
          await syncUntilQuiet(order.map((i) => h.all[i]))
          for (const d of h.all) expect(await calendar(d), `${order.join()}: ${d.name}`).toEqual(expected)
          await settled(h, order.join())
        }
      }
    })
  }

  it('what a device sent itself is the common version from then on, also before its next pull', async () => {
    const h = await house()
    await remove(4, 'this')(h.phone)
    // While the answer is on its way, the tablet deletes another day, and the phone changes the repeat, which brings the first one back.
    h.ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      h.ck.onAfter(null)
      await h.tablet.sync()
      await remove(6, 'this')(h.tablet)
      await h.tablet.sync()
    })
    expect((await h.phone.sync()).kind).toBe('ok')
    h.phone.tick(60_000)
    await edit(2, { recurrence_rule: 'FREQ=DAILY;UNTIL=20261208T235959Z' }, 'all')(h.phone)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 5), ...days('Piano', 7, 8)])
    await settled(h, 'the end')
  })

  it('a deletion that waits still has the version that both knew, also after a sync that could not send it', async () => {
    const h = await house()
    await split(4, 'Violin')(h.ipad)
    await remove(2, 'all')(h.ipad)
    await h.phone.insert('lists', { id: 'l2', household_id: 'h1', name: 'Trip' })
    expect((await h.phone.sync()).kind).toBe('ok')
    h.ck.inject({ method: 'modifyAtomic', code: 'networkFailure', user: 'owner' })
    expect((await h.ipad.sync()).kind).not.toBe('ok')
    await remove(6, 'this')(h.phone)
    expect((await h.phone.sync()).kind).toBe('ok')
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Violin', 4, 5), ...days('Violin', 7, 9)])
    await settled(h, 'the end')
  })
})

describe('a new series that CloudKit refuses (#317, #342)', () => {
  const refused = (h: House, name: string) => h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `events:${name}`, op: 'save', user: 'parent2', times: 1_000_000 })

  it.each([
    ['renames the series', rename('Piano with Eva'), days('Piano with Eva', 2, 9), [...days('Piano with Eva', 2, 3), ...days('Violin', 4, 9)]],
    ['deletes a day of it', remove(6, 'this'), [...days('Piano', 2, 5), ...days('Piano', 7, 9)], [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Violin', 7, 9)]],
    ['deletes "this and following"', remove(6, 'thisAndFollowing'), days('Piano', 2, 5), [...days('Piano', 2, 3), ...days('Violin', 4, 5)]],
  ])('the other %s: the old series ends elsewhere only when the new one is there', async (_what, act, meanwhile, then) => {
    const h = await house()
    refused(h, 'S.20261204')
    await split(4, 'Violin')(h.phone)
    expect((await h.phone.sync()).kind).toBe('ok')
    h.ipad.tick(60_000)
    await act(h.ipad)
    await syncUntilQuiet(h.all)
    for (const d of [h.ipad, h.tablet]) expect(await calendar(d), d.name).toEqual(meanwhile)
    expect(await calendar(h.phone)).toEqual(then)
    h.ck.clearInjections()
    h.phone.remake({ build: '2' })
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(then)
    await settled(h, 'the end')
  })

  it('a refused edited day gives way to one of the same day that iCloud has (#422)', async () => {
    const h = await house()
    h.phone.tick(600_000)
    await one(4, 'Recital')(h.phone)
    const id = (await h.phone.all('events')).find((e) => e.title === 'Recital')!.id as string
    refused(h, id)
    expect((await h.phone.sync()).kind).toBe('ok')
    await one(4, 'No piano')(h.ipad)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), '4 No piano', ...days('Piano', 5, 9)])
    h.ck.clearInjections()
    await settled(h, 'the end')
  })

  it('of two new series on one day the one that iCloud has stays', async () => {
    const h = await house()
    refused(h, 'S.20261206')
    await split(6, 'Drums')(h.phone)
    expect((await h.phone.sync()).kind).toBe('ok')
    await split(4, 'Violin', { start_time: at(6) })(h.ipad)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 6, 9)])
    h.ck.clearInjections()
    await settled(h, 'the end')
  })
})

describe('Replace and Merge (7.2, 11.2)', () => {
  /** The phone goes on while sync is off on the iPad; then the iPad uploads its household. */
  const upload = async (h: House, choice: 'replace' | 'merge', here: Act, there: Act) => {
    await turnOffSync(h.ipad.db)
    await there(h.phone)
    expect((await h.phone.sync()).kind).toBe('ok')
    h.ipad.tick(60_000)
    await here(h.ipad)
    expect((await h.ipad.engine.replace(ownerZone('owner'), { merge: choice === 'merge' })).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
  }

  it.each(['replace', 'merge'] as const)('%s: a series that iCloud refused is merged against the version that stayed there', async (choice) => {
    const h = await house('FREQ=DAILY', { batchSize: 1 })
    h.ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'owner', times: 1_000_000 })
    // The iPad changes the repeat and never knew of the 4th; the 6th is deleted once the phone and the iPad are together again.
    await upload(h, choice, edit(2, { recurrence_rule: 'FREQ=DAILY;UNTIL=20261208T235959Z' }, 'all'), remove(4, 'this'))
    await remove(6, 'this')(h.phone)
    await syncUntilQuiet([h.phone, h.ipad])
    h.ck.clearInjections()
    h.ipad.remake({ build: '2' })
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 5), ...days('Piano', 7, 8)])
    await settled(h, 'the end')
  })

  it.each([
    ['as it is on both', acts(), 'Violin'],
    ['changed in iCloud', edit(7, { title: 'Cello' }, 'all'), 'Cello'],
  ])('Merge: a new series that iCloud has already stays, whatever was deleted from the one before it: %s', async (_what, change, title) => {
    const h = await house()
    await split(7, 'Violin')(h.ipad)
    await syncUntilQuiet(h.all)
    await upload(h, 'merge', remove(2, 'this'), acts(remove(5, 'thisAndFollowing'), split(4, 'Drums'), change))
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual(['3 Piano', '4 Drums', ...days(title, 7, 9)])
    await settled(h, 'the end')
  })

  it('a new series that iCloud has already stays on a device that was just updated', async () => {
    const h = await house()
    await split(7, 'Violin')(h.ipad)
    await syncUntilQuiet(h.all)
    await acts(remove(5, 'thisAndFollowing'), split(4, 'Drums'))(h.phone)
    expect((await h.phone.sync()).kind).toBe('ok')
    await h.ipad.db.run(`DELETE FROM kv WHERE key = 'sync.seriesBase'`)
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), '4 Drums', ...days('Violin', 7, 9)])
    await settled(h, 'the end')
  })

  it('Replace: two splits share the days out, also when the other one was sent while it uploads', async () => {
    const h = await house('FREQ=DAILY', { batchSize: 1 })
    await turnOffSync(h.ipad.db)
    await split(4, 'Violin')(h.ipad)
    h.ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner') return
      h.ck.onAfter(null)
      await split(6, 'Drums')(h.phone)
      expect((await h.phone.sync()).kind).toBe('ok')
    })
    expect((await h.ipad.engine.replace(ownerZone('owner'))).kind).toBe('uploading')
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 9)])
    await settled(h, 'the end')
  })

  it('Replace: a series that it did not know was split ends again before the new series, which somebody changed meanwhile', async () => {
    const h = await house('FREQ=DAILY', { batchSize: 1 })
    await turnOffSync(h.ipad.db)
    await split(4, 'Violin')(h.phone)
    await syncUntilQuiet([h.phone, h.tablet])
    h.ipad.tick(60_000)
    expect((await h.ipad.engine.replace(ownerZone('owner'))).kind).toBe('uploading')
    h.ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner') return
      h.ck.onAfter(null)
      h.phone.tick(120_000)
      await edit(5, { title: 'Cello' }, 'all')(h.phone)
      expect((await h.phone.sync()).kind).toBe('ok')
    })
    expect(await h.ipad.upload()).toEqual({ kind: 'uploaded' })
    await syncUntilQuiet(h.all)
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Cello', 4, 9)])
    await settled(h, 'the end')
  })
})

describe('a version that a stricter build cannot take yet', () => {
  it('rows with a newer version in quarantine are left as they are', async () => {
    const { ipad } = await house('FREQ=DAILY;UNTIL=20261203T235959Z')
    const day = (id: string, d: number) => ipad.insert('events', { id, household_id: 'h1', title: id, start_time: at(d), recurrence_parent_id: 'S', original_start: at(d) })
    await ipad.insert('events', { id: 'S.20261204', household_id: 'h1', title: 'Violin', start_time: at(4), recurrence_rule: 'FREQ=DAILY' })
    await day('a', 5)
    await day('b', 6)
    const settle = async (...waiting: string[]) => {
      const removed: string[] = []
      await settleSeries(ipad.db, { ...noSeriesChanges(), before: new Map([['S', { rule: 'FREQ=DAILY', start: at(2), exdates: [] }]]), placed: new Set(['c']) }, {
        waiting: (id) => waiting.includes(id),
        contenders: async (rows) => rows,
        known: () => true,
        late: () => false,
        own: () => false,
        removed: (id) => void removed.push(id),
      })
      return [removed, (await ipad.all('events')).filter((e) => e.recurrence_parent_id !== null).map((e) => `${e.id} ${e.recurrence_parent_id}`)]
    }
    expect(await settle('S')).toEqual([[], ['a S', 'b S']])
    expect(await settle('S.20261204')).toEqual([[], ['a S', 'b S']])
    await day('c', 6)
    expect(await settle('a', 'c')).toEqual([[], ['a S', 'b S.20261204', 'c S']])
    await ipad.update('events', 'c', { recurrence_parent_id: 'S.20261204' })
    expect(await settle('a', 'c')).toEqual([[], ['a S', 'b S.20261204', 'c S.20261204']])
    expect(await settle()).toEqual([['b'], ['a S.20261204', 'c S.20261204']])
  })

  it('a change that is still to go when the app is updated is settled with what waited', async () => {
    const h = await house()
    h.phone.remake({ extraValidate: (_table, row) => (row.title === 'Violin' ? 'not yet' : null) })
    await split(4, 'Violin')(h.ipad)
    await remove(6, 'this')(h.phone)
    expect((await h.ipad.sync()).kind).toBe('ok')
    h.ck.inject({ method: 'modifyAtomic', code: 'networkFailure', user: 'parent2' })
    expect((await h.phone.sync()).kind).not.toBe('ok')
    h.phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([h.phone, h.ipad, h.tablet])
    for (const d of h.all) expect(await calendar(d), d.name).toEqual([...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Violin', 7, 9)])
    await settled(h, 'the end')
  })

  it.each([
    ['the new series', 'Violin', split(4, 'Violin'), remove(6, 'this'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Violin', 7, 9)]],
    ['one of two new series', 'Violin', split(4, 'Violin'), split(6, 'Drums'), [...days('Piano', 2, 3), ...days('Violin', 4, 5), ...days('Drums', 6, 9)]],
    ['the edited day', 'Recital', one(5, 'Recital'), split(4, 'Violin'), [...days('Piano', 2, 3), '4 Violin', '5 Recital', ...days('Violin', 6, 9)]],
    ['one of two edited days', 'Recital', one(5, 'Recital'), one(5, 'No piano'), [...days('Piano', 2, 4), '5 No piano', ...days('Piano', 6, 9)]],
  ])('%s: all is right once the app is updated', async (_what, title, a, b, expected) => {
    for (const order of ORDERS) {
      const h = await house()
      for (const d of [h.tablet, h.phone]) d.remake({ extraValidate: (_table, row) => (row.title === title ? 'not yet' : null) })
      await a(h.ipad)
      h.phone.tick(60_000)
      await b(h.phone)
      await syncUntilQuiet(order.map((i) => h.all[i]))
      for (const d of [h.tablet, h.phone]) d.remake({ build: '2', extraValidate: undefined })
      await syncUntilQuiet(order.map((i) => h.all[i]))
      for (const d of h.all) expect(await calendar(d), `${order.join()}: ${d.name}`).toEqual(expected)
      await settled(h, order.join())
    }
  })
})
