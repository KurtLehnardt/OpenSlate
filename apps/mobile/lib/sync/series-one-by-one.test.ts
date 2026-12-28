/**
 * Repeating events that nobody changes at the same time as somebody else (docs/specs/household-sync.md 8.11).
 *
 * The rules of 8.11 settle changes that two people really made at the same time. Here one person acts at a time, and knows
 * all that was done before: then every device must show exactly what the same acts give on a device that does not sync at
 * all. First the stories in which the rules once took days or edits from such a household, then random ones.
 *
 *   SERIES_ALONE_SEEDS=1-3000 pnpm exec vitest run lib/sync/series-one-by-one.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import type { Repos } from '../db/repos/types'
import { deleteEvent, updateEvent, type EditMode, type EventFields } from '../event-series'
import { expandEventRows, shiftWallClock } from '../recurrence'
import { perfBudget } from '../testing/perf-budget'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { turnOffSync } from './state'
import { makeDevice, ownerZone, seedHousehold, setupHousehold, syncUntilQuiet, type SimDevice } from './testing/device'

const [FROM, TO] = ['2026-11-20T00:00:00', '2027-01-20T00:00:00']
const DAY = 86_400_000
const at = (day: number, time = '17:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}`

/** An events row as the app writes it, for the household of these tests. */
const row = (id: string, day: number, rule: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  household_id: 'h1',
  title: 'Piano',
  start_time: at(day),
  end_time: at(day, '18:00:00'),
  recurrence_rule: rule,
  member_id: 'm1',
  ...extra,
})
type Row = ReturnType<typeof row>

interface House {
  ck: FakeCloudKit
  ipad: SimDevice
  phone: SimDevice
  tablet: SimDevice
  all: SimDevice[]
  /** The device that does the same without sync. */
  alone: SimDevice
}

/** Three devices that share these events, each with Mom, and one that has them alone. */
async function house(rows: readonly Row[]): Promise<House> {
  const ck = new FakeCloudKit()
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.300Z' })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.600Z' })
  const alone = await makeDevice(new FakeCloudKit(), { name: 'alone', user: 'nobody', scope: 'private' })
  for (const d of [ipad, alone]) {
    await seedHousehold(d)
    for (const r of rows) {
      await d.insert('events', r)
      await d.insert('event_members', { id: `em-${r.id}`, event_id: r.id, member_id: 'm1' })
    }
  }
  await setupHousehold(ck, ipad, [phone, tablet])
  return { ck, ipad, phone, tablet, all: [ipad, phone, tablet], alone }
}

/** A person does something with the app's own functions, at `now`. */
async function does(d: SimDevice, now: string, fn: (r: Repos) => Promise<unknown>): Promise<void> {
  const from = (await d.db.get<{ seq: number | null }>('SELECT max(seq) AS seq FROM change_log'))?.seq ?? 0
  await fn(createRepos(d.db))
  for (const { table_name: table, row_id, op } of await d.db.all<{ table_name: string; row_id: string; op: string }>(
    `SELECT table_name, row_id, min(op) AS op FROM change_log WHERE seq > ? AND op <> 'D' GROUP BY table_name, row_id`,
    [from]
  )) {
    await d.db.run(`UPDATE "${table}" SET updated_at = ?${op === 'I' ? ', created_at = ?' : ''} WHERE id = ?`, op === 'I' ? [now, now, row_id] : [now, row_id])
  }
}

const entries = async (d: SimDevice) => expandEventRows(await createRepos(d.db).events.listRange('h1', FROM, TO), FROM, TO)
type Entry = Awaited<ReturnType<typeof entries>>[number]
const text = (e: Entry) => `${e.start_time.slice(0, 16)}-${e.end_time?.slice(11, 16)} ${e.title} (${[...e.memberIds].sort().join('+')})`
const calendar = async (d: SimDevice) => (await entries(d)).map(text).sort()

/** Who does what to the entry that the calendar shows with that text: on their device, and on the one alone. */
async function act(h: House, d: SimDevice, shown: string, what: { mode: EditMode; fields?: EventFields }): Promise<void> {
  const now = d.tick()
  for (const device of [d, h.alone]) {
    const found = (await entries(device)).filter((e) => text(e) === shown)
    expect(found.length, `${device.name} shows ${shown}`).toBe(1)
    const args = { id: found[0].id, editMode: found[0].series_id === null ? undefined : what.mode }
    await does(device, now, (r) => (what.fields ? updateEvent(r, { ...args, fields: what.fields }) : deleteEvent(r, args)))
  }
}

/** Every device shows what the one alone does. */
async function same(h: House, when: string): Promise<void> {
  const want = await calendar(h.alone)
  for (const d of h.all) expect((await calendar(d)).join('\n'), `${d.name}, ${when}`).toBe(want.join('\n'))
}

// --- stories -------------------------------------------------------------------------------

type Step = 'sync' | { syncs: 'phone' } | { uploads: 'ipad' } | { on: 'ipad' | 'phone' | 'tablet'; day: number; title?: string; mode?: EditMode; fields?: EventFields; time?: string }

/**
 * One person after the other. 'sync': everybody syncs. `uploads`: a device that had sync off merges its household, which is
 * the same, with the one in iCloud, and does not look at the zone after it. At the end everybody does, and all is as on the device alone. */
function story(title: string, rows: readonly Row[], steps: readonly Step[], opts: { before?: (h: House) => Promise<void>; shows?: string[] } = {}): void {
  it(title, async () => {
    const h = await house(rows)
    for (const s of steps) {
      if (s === 'sync') {
        await syncUntilQuiet(h.all)
        await same(h, 'on the way')
        continue
      }
      if ('syncs' in s) {
        expect((await h[s.syncs].sync()).kind).toBe('ok')
        continue
      }
      if ('uploads' in s) {
        await turnOffSync(h[s.uploads].db)
        expect((await h[s.uploads].engine.replace(ownerZone('owner'), { merge: true })).kind).toBe('uploading')
        expect(await h[s.uploads].upload()).toEqual({ kind: 'uploaded' })
        continue
      }
      const device = h[s.on]
      device.clock = Math.max(...h.all.map((d) => d.clock))
      const start = at(s.day, s.time ?? '17:00')
      const found = (await entries(device)).map(text).filter((x) => x.startsWith(start) && x.includes(` ${s.title ?? ''}`))
      expect(found.length, `${s.on} shows ${start} ${s.title ?? ''}`).toBe(1)
      await act(h, device, found[0], { mode: s.mode ?? 'all', fields: s.fields })
    }
    if (opts.before) await opts.before(h)
    if (opts.shows) expect((await calendar(h.alone)).map((x) => `${x.slice(5, 10)}${x.slice(22, -5)}`).slice(0, opts.shows.length)).toEqual(opts.shows)
    await syncUntilQuiet([h.phone, h.tablet, h.ipad])
    await same(h, 'at the end')
  })
}

const daily = [row('S', 2, 'FREQ=DAILY')]
const following = 'thisAndFollowing' as const
const hour = (day: number, time: string) => ({ start_time: at(day, `${time}:00`), end_time: at(day, `${String(Number(time.slice(0, 2)) + 1).padStart(2, '0')}${time.slice(2)}:00`) })
const move = (day: number) => hour(day, '17:00')

describe('one person at a time: everybody has what the person saw who made the change', () => {
  story('a new series is deleted, the old one goes on, and is split on the same day again before the next sync', daily, [
    { on: 'ipad', day: 4, mode: following, fields: { title: 'Violin' } },
    'sync',
    { on: 'ipad', day: 5 },
  ], {
    before: async (h) => {
      expect((await h.ipad.sync()).kind).toBe('ok')
      const now = h.ipad.tick()
      for (const d of [h.ipad, h.alone]) {
        const find = async (day: number) => (await entries(d)).find((e) => e.start_time === at(day))!.id
        await does(d, now, async (r) => updateEvent(r, { id: await find(2), editMode: 'all', fields: { recurrence_rule: 'FREQ=DAILY' } }))
        await does(d, now, async (r) => updateEvent(r, { id: await find(4), editMode: following, fields: { title: 'Drums' } }))
      }
    },
    shows: ['12-02 Piano', '12-03 Piano', '12-04 Drums', '12-05 Drums'],
  })

  const overlap: Step[] = [
    { on: 'ipad', day: 4, mode: following, fields: { title: 'Violin' } },
    'sync',
    { on: 'ipad', day: 7, mode: following, fields: { title: 'Drums' } },
    { on: 'ipad', day: 4, fields: { recurrence_rule: 'FREQ=DAILY' } },
  ]
  story('two new series overlap on purpose, and a device reads the whole zone', daily, overlap, {
    before: async (h) => {
      await syncUntilQuiet([h.ipad, h.phone])
      h.ck.expireTokens(ownerZone('owner'))
    },
    shows: ['12-02 Piano', '12-03 Piano', '12-04 Violin', '12-05 Violin', '12-06 Violin', '12-07 Drums', '12-07 Violin'],
  })
  story('two new series overlap on purpose, and a device was just updated', daily, overlap, {
    before: async (h) => {
      await syncUntilQuiet([h.ipad, h.phone])
      await h.tablet.db.run(`DELETE FROM kv WHERE key IN ('sync.overrideMasters', 'sync.seriesBase')`)
    },
  })

  story('a new series that goes on beside an earlier one, and the device that made the earlier one reads the whole zone', daily, [
    { on: 'ipad', day: 6, mode: following, fields: { title: 'Violin' } },
    'sync',
    { on: 'phone', day: 4, mode: following, fields: { title: 'Drums', recurrence_rule: 'FREQ=DAILY' } },
  ], { before: async (h) => h.ck.expireTokens(ownerZone('owner')) })

  /** The iPad lets the old series go on beside the new one. */
  const beside: Step[] = [
    { on: 'ipad', day: 4, mode: following, fields: { title: 'Violin' } },
    { on: 'ipad', day: 2, fields: { recurrence_rule: 'FREQ=DAILY' } },
    'sync',
  ]
  story('the old series goes on beside the new one, somebody splits it again, and the device that made both reads the whole zone', daily, [
    ...beside,
    { on: 'phone', day: 8, title: 'Piano', mode: following, fields: { title: 'Drums' } },
  ], { before: async (h) => h.ck.expireTokens(ownerZone('owner')) })
  for (const [act, what] of [[{ day: 8, title: 'Piano' }, 'the old one'], [{ day: 8, title: 'Violin' }, 'the new one']] as const) {
    story(`the old series goes on beside the new one on a device that has merged, and before its next sync somebody splits ${what}`, daily, [
      ...beside,
      { uploads: 'ipad' },
      { syncs: 'phone' },
      { on: 'phone', mode: following, fields: { title: 'Drums' }, ...act },
    ])
  }

  story('one day is split off, the old series goes on, and later that day repeats too', daily, [
    { on: 'ipad', day: 6, mode: following, fields: { title: 'Exam', recurrence_rule: null } },
    'sync',
    { on: 'ipad', day: 2, fields: { recurrence_rule: 'FREQ=DAILY' } },
    'sync',
    { on: 'ipad', day: 6, title: 'Exam', fields: { recurrence_rule: 'FREQ=WEEKLY' } },
  ])
  story('one day is split off a new series, which goes on, and later that day repeats too', daily, [
    { on: 'ipad', day: 4, mode: following, fields: { title: 'Violin' } },
    { on: 'ipad', day: 6, mode: following, fields: { title: 'Exam', recurrence_rule: null } },
    'sync',
    { on: 'ipad', day: 4, fields: { recurrence_rule: 'FREQ=DAILY' } },
    'sync',
    { on: 'ipad', day: 6, title: 'Exam', fields: { recurrence_rule: 'FREQ=WEEKLY' } },
  ])

  story('the old series repeats weekly without an end, and later the new series is split', daily, [
    { on: 'phone', day: 4, mode: following, fields: { title: 'Violin' } },
    'sync',
    { on: 'ipad', day: 2, fields: { recurrence_rule: 'FREQ=WEEKLY' } },
    'sync',
    { on: 'phone', day: 8, mode: following, fields: { title: 'Violin with Eva' } },
  ])
  story('the old series goes on every day, and later the new series is split', daily, [
    { on: 'phone', day: 4, mode: following, fields: { title: 'Violin' } },
    'sync',
    { on: 'phone', day: 2, fields: { recurrence_rule: 'FREQ=DAILY' } },
    'sync',
    { on: 'phone', day: 7, title: 'Violin', mode: following, fields: { title: 'Violin at school' } },
  ])

  const sixTimes = [row('S', 2, 'RRULE:FREQ=WEEKLY;COUNT=6')]
  const splitThenDelete: Step[] = [
    { on: 'phone', day: 16, mode: following, fields: { title: 'Violin' } },
    { on: 'phone', day: 9, mode: following },
  ]
  story('six times: split at the third, then "this and following" deleted from the second, both in one sync', sixTimes, splitThenDelete, {
    shows: ['12-02 Piano', '12-16 Violin', '12-23 Violin', '12-30 Violin', '01-06 Violin'],
  })
  story('the same, and only one device gets both in one sync', sixTimes, splitThenDelete.slice(0, 1), {
    before: async (h) => {
      await syncUntilQuiet([h.phone, h.tablet])
      await act(h, h.phone, '2026-12-09T17:00-18:00 Piano (m1)', { mode: following })
      await syncUntilQuiet([h.phone, h.tablet])
    },
  })

  story('"this and following" is deleted, the series moves a day earlier, and its last day is edited', daily, [
    { on: 'phone', day: 8, mode: following },
    'sync',
    { on: 'phone', day: 3, fields: move(2) },
    'sync',
    { on: 'phone', day: 7, mode: 'this', fields: { title: 'Recital' } },
  ])
  story('an edited day moves to another day, and the series is split there', daily, [
    { on: 'phone', day: 5, mode: 'this', fields: { title: 'Recital' } },
    'sync',
    { on: 'phone', day: 5, mode: following, fields: move(7) },
  ])
  story('a split series moves by a day, so that an edited day is on none of its days any more', [row('S', 2, 'FREQ=WEEKLY;BYDAY=MO,WE,FR')], [
    { on: 'phone', day: 9, mode: following, fields: { title: 'Violin' } },
    { on: 'phone', day: 4, mode: 'this', fields: { title: 'Recital' } },
    { on: 'phone', day: 11, mode: 'this', fields: { title: 'Concert' } },
    'sync',
    { on: 'ipad', day: 2, fields: move(3) },
    'sync',
    { on: 'ipad', day: 9, fields: move(10) },
  ])
})

describe('what an app version from before these rules left stays as it is', () => {
  const recital = row('O', 5, null, { title: 'Recital', recurrence_parent_id: 'S', original_start: at(5) })
  const note = { on: 'ipad', day: 3, fields: { description: 'bring the book' } } as const
  story('the series moved to another time, its edited day did not, and somebody changes the description of the series', [
    row('S', 2, 'FREQ=DAILY', { ...hour(2, '18:00'), exdates: JSON.stringify([at(5, '18:00:00')]) }),
    recital,
  ], ['sync', { ...note, time: '18:00' }])
  story('a day was deleted and edited, and somebody changes the description of the series', [row('S', 2, 'FREQ=DAILY', { exdates: JSON.stringify([at(5)]) }), recital], ['sync', note])
  story('a day has two edits, and somebody changes the description of the series', [row('S', 2, 'FREQ=DAILY'), recital, { ...recital, id: 'O2', title: 'Concert' }], ['sync', note])
  story('the two halves of a split overlap, and somebody splits the second', [row('S', 2, 'FREQ=DAILY'), row('6f2c0d4e-0000-4000-8000-000000000001', 5, 'FREQ=DAILY', { title: 'Violin' })], [
    'sync',
    { on: 'phone', day: 8, title: 'Violin', mode: following, fields: { title: 'Drums' } },
  ])
})

// --- random --------------------------------------------------------------------------------

function random(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(next() * n)
  return { int, chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]): T => xs[int(xs.length)] }
}
type Random = ReturnType<typeof random>

const RULES = ['FREQ=DAILY', 'FREQ=DAILY;INTERVAL=2', 'FREQ=DAILY;COUNT=20', 'FREQ=DAILY;UNTIL=20261222T235959Z', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;COUNT=6']
const ACTS = 14

/** What a household can have from an older app version: edited days that fit no day of their series, twice, or on a deleted one, and halves that overlap. */
function oldRows(r: Random, rule: string): Row[] {
  const rows = [row('S', 2, rule, { exdates: JSON.stringify(r.chance(0.5) ? [at(7), at(9)] : []) })]
  const half = '6f2c0d4e-0000-4000-8000-000000000001'
  if (r.chance(0.5)) rows.push(row(half, 8 + r.int(6), r.pick(RULES), { title: 'Violin' }))
  for (let i = r.int(4); i > 0; i--) {
    const day = 3 + r.int(12)
    rows.push(row(`O${i}`, day, null, { title: `Old ${i}`, recurrence_parent_id: rows.length > 1 && rows[1].id === half && r.chance(0.4) ? half : 'S', original_start: at(day, r.chance(0.6) ? '17:00:00' : '16:00:00') }))
  }
  return rows
}

function change(r: Random, e: Entry, n: number): EventFields {
  const fields: EventFields = {}
  if (r.chance(0.6)) fields.title = `T${n}`
  if (r.chance(0.2)) fields.memberIds = r.pick([['m1'], ['m2'], ['m1', 'm2']])
  if (r.chance(0.25)) {
    const by = r.pick([3_600_000, -3_600_000, DAY, 2 * DAY, -DAY])
    fields.start_time = shiftWallClock(e.start_time, by)
    if (e.end_time) fields.end_time = shiftWallClock(e.end_time, by)
  }
  if (r.chance(0.25)) fields.recurrence_rule = r.pick([...RULES, ...RULES, null])
  return Object.keys(fields).length > 0 ? fields : { title: `T${n}` }
}

/** The household of one seed. Its diary, when a device does not show at the end what the one alone does. */
async function live(seed: number): Promise<string | null> {
  const r = random(seed)
  const rule = r.pick(RULES)
  const old = r.chance(0.5)
  const h = await house(old ? oldRows(r, rule) : [row('S', 2, rule)])
  /**
   * 'turns': another person each time, once everybody has synced. 'one': always the same one, and the others sync now and
   * then. 'note': the same, but somebody else writes a note on one of the events just before, without knowing of it. That is
   * a change at the same time, but not one of any day.
   */
  const how = r.pick(['turns', 'one', 'note'] as const)
  const wholeZone = r.chance(0.5) ? 0.2 : 0
  const diary = [`${rule}, ${how}${old ? ', from an older version' : ''}`]
  if (old) {
    for (const d of h.all) if (r.chance(0.7)) await d.db.run(`DELETE FROM kv WHERE key IN ('sync.overrideMasters', 'sync.seriesBase')`)
    diary.push(...(await calendar(h.alone)).filter((x) => !x.includes('Piano')))
  }
  const wrong = async (): Promise<string | null> => {
    const want = await calendar(h.alone)
    for (const d of h.all) {
      const got = await calendar(d)
      if (got.join() === want.join()) continue
      const rows = (await d.all('events')).map((e) => `${e.id}: ${e.start_time} ${e.recurrence_rule ?? `${e.recurrence_parent_id} ${e.original_start}`} ${e.exdates}`)
      return [`${d.name} lacks ${want.filter((x) => !got.includes(x)).join(', ')}; has too many ${got.filter((x) => !want.includes(x)).join(', ')}`, ...diary, ...rows].join('\n  ')
    }
    return null
  }
  const mixed = () => h.all.map((d) => ({ d, by: r.int(1000) })).sort((a, b) => a.by - b.by).map((x) => x.d)
  let clock = Date.parse('2026-12-01T12:00:00.000Z')
  let actor = h.phone
  for (let i = 1; i <= ACTS; i++) {
    clock += 60_000 * (1 + r.int(600))
    for (const d of h.all) d.clock = clock
    if (how === 'turns') actor = r.pick(h.all)
    if (how === 'note' && i % 3 === 1) {
      await syncUntilQuiet(mixed())
      const other = r.pick(h.all.filter((d) => d !== actor))
      const e = r.pick((await entries(other)).filter((x) => x.series_id !== null))
      if (e) {
        diary.push(`${other.name}: ${text(e)}: a note`)
        const mode = e.id.includes('~') ? 'all' : 'this'
        await does(other, other.tick(), (repos) => updateEvent(repos, { id: e.id, editMode: mode, fields: { description: `Note ${i}` } }))
      }
    }
    for (const d of h.all) d.clock = clock + 10_000
    const list = await entries(actor)
    const shown = list.map(text)
    const e = r.pick(list.filter((x) => x.start_time < at(28) && shown.filter((y) => y === text(x)).length === 1))
    if (!e) break
    const mode = r.pick(['this', following, following, 'all'] as const)
    const fields = r.chance(0.3) ? undefined : change(r, e, i)
    if (mode === 'this' && e.series_id !== null) delete fields?.recurrence_rule
    if (fields && Object.keys(fields).length === 0) fields.title = `T${i}`
    diary.push(`${actor.name}: ${text(e)}: ${fields ? 'edit' : 'delete'} ${mode} ${fields ? JSON.stringify(fields) : ''}`)
    await act(h, actor, text(e), { mode, fields })
    if (r.chance(wholeZone)) {
      h.ck.expireTokens(ownerZone('owner'))
      diary.push('the tokens expire')
    }
    if (how === 'turns' || (how === 'note' && i % 3 === 0)) {
      await syncUntilQuiet(mixed())
      const bad = await wrong()
      if (bad) return bad
    } else if (how === 'one') {
      for (const d of h.all) {
        if (!r.chance(d === actor ? 0.6 : 0.35)) continue
        diary.push(`${d.name} syncs`)
        await d.sync()
      }
    }
  }
  await syncUntilQuiet(mixed())
  const bad = await wrong()
  for (const d of [...h.all, h.alone]) d.db.close()
  return bad
}

/** "1-20,40" to [1, ..., 20, 40]. */
const SEEDS = (process.env.SERIES_ALONE_SEEDS || '1-40').split(',').flatMap((part: string) => {
  const [from, to] = part.split('-').map(Number)
  return Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i)
})

describe('random acts, one person at a time', () => {
  const PER_TEST = 10
  for (let i = 0; i < SEEDS.length; i += PER_TEST) {
    const seeds = SEEDS.slice(i, i + PER_TEST)
    it(`seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
      const bad: string[] = []
      for (const seed of seeds) {
        const wrong = await live(seed)
        if (wrong) bad.push(`seed ${seed}: ${wrong}`)
      }
      if (bad.length > 0) throw new Error(`${bad.length} of ${seeds.length} seeds\n${bad.join('\n\n')}`)
    }, perfBudget(60_000))
  }
})
