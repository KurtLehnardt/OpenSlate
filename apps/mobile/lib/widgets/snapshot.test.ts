/**
 * The content of the widgets' file (docs/specs/widgets.md, sections 2, 4, 5 and 8). The household is invented.
 *
 * The shared fixtures (modules/openslate-widgets/fixtures) are built here from their inputs and compared. After a change
 * that is meant to change them: UPDATE_FIXTURES=1 npx vitest run lib/widgets, then read the difference.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SNAPSHOT_MAX_BYTES, SNAPSHOT_VERSION } from '../../modules/openslate-widgets'
import { routerCanRead } from '../incoming-link'
import { withTodayState } from '../task-progress'
import { addDaysTo, buildAgenda } from '../today/agenda'
import { choreColumns, choreRows } from '../today/chores'
import { toWallClock } from '../wallclock'
import {
  AFTER_EVENTS,
  buildSnapshot,
  CLOSEST_STATES_S,
  fitsLimits,
  MAX_EVENTS,
  MAX_STATES,
  snapshotRange,
  utf8Bytes,
  type Snapshot,
  type SnapshotInput,
  type SnapshotState,
} from './snapshot'
import { eventOf, inputOf, instant, PALETTE, type EventDescription, type HouseholdDescription, type MemberDescription } from './testing/household'
import { clip } from './words'

// providers.ts pulls in the hook's React, context and database imports; only the routes are used.
vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { routeForExternalEvent } = await import('../external-calendar/providers')

const NEW_YORK = 'America/New_York'
const FIXTURES = join(import.meta.dirname, '../../modules/openslate-widgets/fixtures')

const MEMBERS: MemberDescription[] = [
  { id: 'm1', name: 'Mia', color: '#EC4899' },
  { id: 'm2', name: 'Leo', color: '#10B981' },
  { id: 'm3', name: 'Ada', color: '#4F46E5' },
  { id: 'm4', name: 'Sam', color: '#F59E0B', avatar_url: 'emoji:🦊' },
]

const household = (over: Partial<HouseholdDescription> = {}): HouseholdDescription => ({
  now: '2027-05-13T15:40',
  timezone: NEW_YORK,
  members: MEMBERS,
  events: [],
  tasks: [],
  ...over,
})
const input = (over: Partial<HouseholdDescription> = {}) => inputOf(household(over), routeForExternalEvent)
const build = (over: Partial<HouseholdDescription> = {}) => buildSnapshot(input(over)).snapshot

const timed = (title: string, start: string, end?: string, more: Partial<EventDescription> = {}): EventDescription => ({
  id: title,
  title,
  start,
  end: end && (end.length === 5 ? `${start.slice(0, 11)}${end}` : end),
  ...more,
})

/** The state in force at `ms`. */
function stateAt(s: Snapshot, ms: number): SnapshotState {
  const state = [...s.states].reverse().find((x) => x.from <= ms / 1000)
  if (!state) throw new Error('before the first state')
  return state
}
const titles = (s: Snapshot, list: readonly number[]) => list.map((i) => s.events[i].title)
/** A state as the screen would be read. */
function read(s: Snapshot, state: SnapshotState) {
  const { card } = state
  return {
    day: state.day,
    card: `${card.kind}${card.event === null ? '' : `: ${s.events[card.event].title}`}`,
    text: card.text,
    allDay: titles(s, state.allDay),
    running: titles(s, state.running),
    later: titles(s, state.later),
    after: state.after && `${state.after.day}: ${titles(s, state.after.events).join(', ')}`,
  }
}

const soon = (minute: number) => toWallClock(new Date(instant('2027-05-13T16:00', NEW_YORK) + minute * 60_000), NEW_YORK).slice(0, 16)

describe('the states', () => {
  const day = () => [
    timed('Football', '2027-05-13T16:30', '17:30', { members: ['m1'] }),
    timed('Piano', '2027-05-13T15:00', '16:00'),
    timed('Dinner with Gran', '2027-05-13T18:00', '19:00'),
    timed('Dentist', '2027-05-14T09:00', '09:30', { members: ['m2'] }),
  ]

  it('follow the clock: what is on, what is next, what is over, and the next day that has something', () => {
    const s = build({ events: day() })
    expect(s.states.slice(0, 6).map((x) => [toWallClock(new Date(x.from * 1000), NEW_YORK).slice(11, 16), read(s, x).card])).toEqual([
      ['15:40', 'next: Football'],
      ['16:00', 'next: Football'],
      ['16:30', 'next: Dinner with Gran'],
      ['17:30', 'next: Dinner with Gran'],
      ['18:00', 'now: Dinner with Gran'],
      ['19:00', 'over'],
    ])
    expect(read(s, s.states[0])).toMatchObject({ running: ['Piano'], later: ['Dinner with Gran'], after: 'Tomorrow: Dentist' })
    expect(read(s, s.states[5])).toMatchObject({ text: 'Nothing more today', after: 'Tomorrow: Dentist' })
  })

  it('say each line as the Today screen does', () => {
    const s = build({ events: day() })
    const [first] = s.states
    expect(first.day).toBe('Thursday, May 13')
    expect(first.dayLink).toBe('skylite:///calendar?day=2027-05-13')
    expect(first.card).toEqual({ kind: 'next', label: 'Next', event: first.card.event, text: null })
    expect(s.events[first.card.event!]).toEqual({
      title: 'Football',
      lead: '4:30 PM',
      time: '4:30 to 5:30 PM',
      color: '#EC4899',
      say: 'Football, 4:30 to 5:30 PM, Mia',
      link: 'skylite:///event/Football',
    })
    expect(s.events[first.running[0]]).toMatchObject({ lead: 'Now', time: 'until 4:00 PM', color: null, say: 'Now, until 4:00 PM: Piano' })
    expect(build({ events: day(), clock: '24h' }).events[0].time).toMatch(/^\d\d:\d\d/)
  })

  it('give a repeating meal the colour of its category in the theme that was given', () => {
    const events = [timed('Pizza', '2027-05-13T18:00', '18:45', { source: 'meal_series', swatch: 'basil' })]
    expect(build({ events }).events[0].color).toBe(PALETTE.mealBasil)
    const other = { ...PALETTE, mealBasil: '#000000' }
    expect(buildSnapshot({ ...input({ events }), palette: other }).snapshot.events[0].color).toBe('#000000')
  })

  it('a day with only all-day events shows the first of them on the card', () => {
    const events = [timed('Grandma', '2027-05-12', '2027-05-14'), timed('Library books', '2027-05-13')]
    const s = build({ events })
    const [first] = s.states
    expect(read(s, first)).toMatchObject({ card: 'empty: Grandma', text: 'Nothing else today', allDay: ['Grandma', 'Library books'] })
    expect(first.card.label).toBe('Today')
    expect(s.events[first.card.event!]).toMatchObject({ lead: 'All day', time: 'Day 2 of 3', say: 'Grandma, All day, day 2 of 3' })
    expect(s.events[first.allDay[1]]).toMatchObject({ time: 'All day' })
  })

  it('with nothing planned there is one state for each day', () => {
    const s = build()
    expect(s.states.map((x) => [x.day, read(s, x).card, x.card.text, x.after])).toEqual(
      ['Thursday, May 13', 'Friday, May 14', 'Saturday, May 15', 'Sunday, May 16', 'Monday, May 17', 'Tuesday, May 18', 'Wednesday, May 19'].map((d) => [d, 'empty', 'Nothing planned today', null])
    )
    expect(s.events).toEqual([])
    expect(s).toMatchObject({ version: SNAPSHOT_VERSION, builtAt: instant('2027-05-13T15:40', NEW_YORK) / 1000, until: instant('2027-05-20T00:00', NEW_YORK) / 1000 })
  })

  it('say "As of" from the day after the one the file was written on', () => {
    const s = build()
    expect(s.states.map((x) => x.note)).toEqual([null, ...Array(6).fill('As of Thursday')])
  })

  it('never say that nothing is planned while a calendar is unread', () => {
    const s = build({ partial: true, events: [timed('Old', '2027-05-13T08:00', '09:00'), timed('Trip', '2027-05-14')] })
    for (const state of s.states) {
      expect(state.unread).toBe('Some calendars could not be loaded')
      expect(state.card.text).toBeNull()
    }
    expect(s.states[0].card.kind).toBe('over')
    expect(build().states[0].unread).toBeNull()
  })

  it('list the first events of the next day, and count the rest', () => {
    const events = Array.from({ length: AFTER_EVENTS + 3 }, (_, i) => timed(`T${i}`, `2027-05-16T${10 + i}:00`))
    const s = build({ events })
    expect(s.states[0].after).toMatchObject({ day: 'Sunday, May 16', dayLink: 'skylite:///calendar?day=2027-05-16', more: 3 })
    expect(s.states[0].after!.events).toHaveLength(AFTER_EVENTS)
  })

  it('join changes that are closer than five minutes: the last of them, at the time of the first', () => {
    const events = [timed('A', soon(0), soon(2)), timed('B', soon(4), soon(60)), timed('C', soon(5), soon(60))]
    const s = build({ events })
    const froms = s.states.map((x) => toWallClock(new Date(x.from * 1000), NEW_YORK).slice(11, 16))
    expect(froms.slice(0, 4)).toEqual(['15:40', '16:00', '16:05', '17:00'])
    // At 16:00 the file already says what is true at 16:04.
    expect(read(s, stateAt(s, instant(soon(1), NEW_YORK)))).toMatchObject({ running: ['B'], card: 'next: C', later: [] })
  })

  it('join nothing to the first state, which says what is true when the file is written', () => {
    const s = build({ now: '2027-05-13T15:56', events: [timed('Lesson', '2027-05-13T16:00', '17:00')] })
    expect(s.states.slice(0, 2).map((x) => [x.from, read(s, x).card])).toEqual([
      [instant('2027-05-13T15:56', NEW_YORK) / 1000, 'next: Lesson'],
      [instant('2027-05-13T16:00', NEW_YORK) / 1000, 'now: Lesson'],
    ])
    // Neither is a minute of medicine swallowed with what comes before it.
    const short = build({ now: '2027-05-13T15:57', events: [timed('Medicine', '2027-05-13T16:00', '16:01')] })
    expect(read(short, short.states[0]).card).toBe('next: Medicine')
    expect(short.states[1].from).toBe(instant('2027-05-13T16:00', NEW_YORK) / 1000)
  })

  it('see an event without an end until midnight, and a next day that is a week away', () => {
    const late = build({ now: '2027-05-13T23:00', events: [timed('Night train', '2027-05-13T23:30')] })
    expect(read(late, stateAt(late, instant('2027-05-13T23:40', NEW_YORK)))).toMatchObject({ day: 'Thursday, May 13', card: 'now: Night train' })
    expect(read(late, stateAt(late, instant('2027-05-14T00:10', NEW_YORK)))).toMatchObject({ day: 'Friday, May 14', card: 'empty' })
    const far = build({ events: [timed('Recital', '2027-05-20T18:00', '19:00'), timed('Too far', '2027-05-21T18:00', '19:00')] })
    expect(titles(far, far.states[0].after!.events)).toEqual(['Recital'])
  })

  it('never move a midnight, and join what follows it closely', () => {
    const s = build({ events: [timed('Late', '2027-05-13T23:00', '23:58'), timed('Early', '2027-05-14T00:02', '00:30')] })
    const midnight = instant('2027-05-14T00:00', NEW_YORK) / 1000
    expect(s.states.map((x) => x.from)).toContain(midnight - 120)
    expect(read(s, s.states.find((x) => x.from === midnight)!)).toMatchObject({ day: 'Friday, May 14', card: 'now: Early' })
  })

  it.each([
    ['2027-03-13T12:00', NEW_YORK, 23],
    ['2027-11-06T12:00', NEW_YORK, 25],
    ['2027-03-13T12:00', 'America/Havana', 23],
  ])('begin each day at the household midnight across a clock change (%s, %s)', (now, timezone, hours) => {
    const s = build({ now, timezone })
    const second = s.states[1].from
    const third = s.states[2].from
    expect(toWallClock(new Date(second * 1000), timezone).slice(0, 10)).toBe(addDaysTo(now.slice(0, 10), 1))
    expect((third - second) / 3600).toBe(hours)
  })

  describe('on a device in another zone', () => {
    const device = process.env.TZ
    afterEach(() => {
      process.env.TZ = device
    })
    it('are those of the household', () => {
      const of = () => build({ events: day(), tasks: [{ id: 't', members: ['m1'], repeat: 'daily' }] })
      const home = of()
      for (const zone of ['Asia/Tokyo', 'Pacific/Honolulu', 'UTC']) {
        process.env.TZ = zone
        expect(of()).toEqual(home)
      }
    })
  })

  it('asks for the events of today and thirteen days more', () => {
    expect(snapshotRange(instant('2027-05-13T23:59', NEW_YORK), NEW_YORK)).toEqual({ start: '2027-05-13T00:00:00', end: '2027-05-27T00:00:00' })
  })
})

// --- the states against the agenda, at any instant ----------------------------------------------------------------

/** A small seeded generator (mulberry32), so that a failure can be repeated. */
function random(seed: number): (n: number) => number {
  let a = seed
  return (n) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
  }
}

/** Events around `first`: short and long, over midnight, over several days, all day, some without an end, some touching. */
function invented(rand: (n: number) => number, first: string, zone: string): EventDescription[] {
  const origin = instant(`${first}T00:00`, zone)
  const wall = (ms: number) => toWallClock(new Date(ms), zone).slice(0, 16)
  const events: EventDescription[] = []
  let lastEnd = origin
  for (let i = 0; i < 24; i++) {
    const title = `E${i}`
    const kind = rand(10)
    if (kind === 0) {
      const day = addDaysTo(first, rand(10) - 1)
      events.push({ id: title, title, start: day, end: addDaysTo(day, rand(3)) })
      continue
    }
    // Touching the one before, or anywhere in the first five days, on any minute.
    const start = kind === 1 ? lastEnd : origin + (rand(5 * 24 * 60) - 6 * 60) * 60_000
    const minutes = kind === 2 ? 0 : kind === 3 ? 24 * 60 + rand(48 * 60) : 1 + rand(kind === 4 ? 6 : 240)
    lastEnd = start + minutes * 60_000
    events.push({ id: title, title, start: wall(start), end: minutes === 0 ? undefined : wall(lastEnd) })
  }
  return events
}

/** What the agenda says at `at`, in the shape of `read`. */
function expected(events: SnapshotInput['events'], at: number, zone: string) {
  const a = buildAgenda(events, at, zone)
  const name = (e: { title: string }) => e.title
  const allDay = a.allDay.map((e) => e.event.title)
  const next = a.days[0]
  return {
    today: a.today,
    card: 'event' in a.card ? `${a.card.kind}: ${a.card.event.title}` : a.card.kind === 'empty' && allDay.length > 0 ? `empty: ${allDay[0]}` : a.card.kind,
    allDay,
    running: a.running.map(name),
    later: a.later.map(name),
    after: next ? `${next.key}: ${next.events.slice(0, AFTER_EVENTS).map((e) => e.event.title).join(', ')}` : null,
  }
}

function said(s: Snapshot, state: SnapshotState) {
  const { card, allDay, running, later } = read(s, state)
  return {
    today: state.dayLink.slice(-10),
    card,
    allDay,
    running,
    later,
    after: state.after && `${state.after.dayLink.slice(-10)}: ${titles(s, state.after.events).join(', ')}`,
  }
}

describe('the state in force is what the agenda says at that instant', () => {
  const around: [string, string, string][] = [
    ['an ordinary week', '2027-05-13', NEW_YORK],
    ['the hour that is missing', '2027-03-12', NEW_YORK],
    ['the hour that comes twice', '2027-11-05', NEW_YORK],
    ['midnight that does not exist', '2027-03-12', 'America/Havana'],
    ['midnight that comes twice', '2027-11-05', 'America/Havana'],
    ['the turn of the year', '2027-12-29', 'Europe/London'],
  ]
  const window = CLOSEST_STATES_S * 1000

  it.each(around)('%s', (_name, first, zone) => {
    for (let seed = 1; seed <= 4; seed++) {
      const rand = random(seed * 7919 + first.length + zone.length)
      const events = invented(rand, first, zone).map((e) => eventOf(e, [], zone))
      const now = instant(`${first}T00:00`, zone) + rand(36 * 60) * 60_000 + rand(60_000)
      const s = buildSnapshot({ ...input({ timezone: zone }), now, events }).snapshot
      expect(s.until * 1000).toBe(instant(`${addDaysTo(toWallClock(new Date(now), zone).slice(0, 10), 7)}T00:00`, zone))

      // The instants at which the agenda itself changes.
      const changes: number[] = []
      for (let at = now; at < s.until * 1000; at = buildAgenda(events, at, zone).changesAt) changes.push(at)

      // Random instants, and both sides of every change.
      const instants = [
        ...Array.from({ length: 150 }, () => now + rand(Math.floor((s.until * 1000 - now) / 1000)) * 1000),
        ...changes.flatMap((c) => [c, c + window, c - 1000].filter((x) => x >= now && x < s.until * 1000)),
      ]
      for (const x of instants) {
        const got = said(s, stateAt(s, x))
        // Never late: what the agenda says now, or after a change of the next five minutes. Never early before the
        // second state, which nothing is joined to.
        const soonest = s.states.length > 1 && x >= s.states[1].from * 1000 ? changes.filter((c) => c > x && c - x < window) : []
        const allowed = [x, ...soonest].map((y) => expected(events, y, zone))
        expect(allowed, `seed ${seed} at ${toWallClock(new Date(x), zone)}`).toContainEqual(got)
      }
      expect(said(s, s.states[0])).toEqual(expected(events, now, zone))

      // States are five minutes apart, except just before a midnight, and none says the same as the one before it.
      s.states.slice(1).forEach((state, i) => {
        const before = s.states[i]
        if (state.dayLink === before.dayLink) expect(state.from - before.from).toBeGreaterThanOrEqual(CLOSEST_STATES_S)
        expect(JSON.stringify({ ...state, from: 0 })).not.toBe(JSON.stringify({ ...before, from: 0 }))
      })
    }
  })
})

// --- limits -------------------------------------------------------------------------------------------------------

/** `perDay` events of half an hour on each of the file's days and the week after, at `times` times from 16:00 on. */
function crowd(perDay: number, title: (i: number) => string = (i) => `Event ${i}`, times = perDay): EventDescription[] {
  return Array.from({ length: perDay * 14 }, (_, i) => {
    const day = addDaysTo('2027-05-13', Math.floor(i / perDay))
    const start = instant(`${day}T16:00`, NEW_YORK) + Math.floor(((i % perDay) * times) / perDay) * Math.floor((7 * 60) / times) * 60_000
    const wall = (ms: number) => toWallClock(new Date(ms), NEW_YORK).slice(0, 16)
    return { id: `c${i}`, title: title(i), start: wall(start), end: wall(start + 30 * 60_000), members: ['m1', 'm2'] }
  })
}

const days = (s: Snapshot) => (s.until - instant('2027-05-13T00:00', NEW_YORK) / 1000) / 86_400

function withinLimits({ snapshot, text }: ReturnType<typeof buildSnapshot>) {
  expect(utf8Bytes(text)).toBe(Buffer.byteLength(text, 'utf8'))
  expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SNAPSHOT_MAX_BYTES)
  expect(snapshot.events.length).toBeLessThanOrEqual(MAX_EVENTS)
  expect(snapshot.states.length).toBeLessThanOrEqual(MAX_STATES)
  expect(JSON.parse(text)).toEqual(snapshot)
  expect(snapshot.states.every((x) => x.from < snapshot.until)).toBe(true)
  expect(snapshot.chores.every((x) => x.from < snapshot.until)).toBe(true)
  expect(longestChoreStretch(snapshot)).toBeLessThanOrEqual(LONGEST_DAY_S)
}

/** The widget refuses chore days with a longer stretch between them, or before the end (target/WidgetReader.swift). */
const LONGEST_DAY_S = 26 * 60 * 60
const longestChoreStretch = ({ chores, until }: Snapshot) => Math.max(...chores.map((c, i) => (chores[i + 1]?.from ?? until) - c.from))

describe('a household with more than fits', () => {
  it('is given fewer whole days, and nothing of those is left out', () => {
    const built = buildSnapshot(input({ events: crowd(12) }))
    withinLimits(built)
    expect(days(built.snapshot)).toBeGreaterThanOrEqual(2)
    expect(days(built.snapshot)).toBeLessThan(7)
    expect(Number.isInteger(days(built.snapshot))).toBe(true)
    expect(built.snapshot.chores).toHaveLength(days(built.snapshot))
    expect(built.snapshot.states.every((x) => x.more === 0)).toBe(true)
  })

  it('has its lists cut when two days are too much, and each says how many are left out', () => {
    const events = crowd(100, (i) => `Rehearsal of the school orchestra, group ${i}`, 5)
    const built = buildSnapshot(input({ events }))
    withinLimits(built)
    const s = built.snapshot
    expect(days(s)).toBe(2)
    const all = input({ events }).events
    const first = buildAgenda(all, instant('2027-05-13T15:40', NEW_YORK), NEW_YORK)
    expect(s.states[0].later.length + s.states[0].more).toBe(first.later.length)
    expect(s.states[0].more).toBeGreaterThan(0)
    expect(s.states[0].after!.events.length + s.states[0].after!.more).toBe(first.days[0].events.length)
  })

  /** What every state lists and what it counts add up to what the agenda has. */
  function countsEverything(events: EventDescription[], over: Partial<HouseholdDescription> = {}) {
    const given = input({ ...over, events })
    const built = buildSnapshot(given)
    withinLimits(built)
    const s = built.snapshot
    for (const state of s.states) {
      const a = buildAgenda(given.events, state.from * 1000, NEW_YORK)
      const onCard = a.card.kind === 'empty' && a.allDay.length > 0 && state.allDay.length === 0 ? 1 : 0
      const listed = state.allDay.length + state.running.length + state.later.length
      expect(listed + onCard + state.more, toWallClock(new Date(state.from * 1000), NEW_YORK)).toBe(a.allDay.length + a.running.length + a.later.length)
      if (a.days[0]) expect(state.after!.events.length + state.after!.more).toBe(a.days[0].events.length)
    }
    return s
  }

  it('counts among the left out what is on and what lasts all day', () => {
    const long = (i: number) => `Rehearsal of the school orchestra and the parents choir, group ${i}`
    // On the half hour, so that no states are joined.
    const events = [
      ...Array.from({ length: 80 }, (_, i) => timed(`${long(i)} on`, '2027-05-13T15:00', '17:00')),
      ...Array.from({ length: 60 }, (_, i) => timed(`${long(i)} all day`, '2027-05-13', '2027-05-14')),
      ...Array.from({ length: 80 }, (_, i) => timed(`${long(i)} later`, '2027-05-13T18:00', '19:00')),
    ]
    const s = countsEverything(events, { now: '2027-05-13T15:30' })
    const [first] = s.states
    expect([first.running.length < 79, first.allDay.length < 60, first.more > 0]).toEqual([true, true, true])
  })

  it('does not count the all-day event on the card when the lists are cut to nothing', () => {
    // Tomorrow has a card for every five minutes, which is more lines than a file holds.
    const tomorrow = Array.from({ length: 200 }, (_, i) => {
      const start = instant('2027-05-14T06:00', NEW_YORK) + i * 5 * 60_000
      const wall = (ms: number) => toWallClock(new Date(ms), NEW_YORK).slice(0, 16)
      return timed(`Turn ${i}`, wall(start), wall(start + 5 * 60_000))
    })
    for (const allDay of [1, 2]) {
      const today = Array.from({ length: allDay }, (_, i) => timed(`Holiday ${i}`, '2027-05-13'))
      const s = countsEverything([...today, ...tomorrow])
      expect(read(s, s.states[0])).toMatchObject({ card: 'empty: Holiday 0', allDay: [] })
      expect(s.states[0].more).toBe(allDay - 1)
    }
  })

  it('refuses one state, line or byte over a limit', () => {
    expect(fitsLimits(MAX_STATES, MAX_EVENTS, SNAPSHOT_MAX_BYTES)).toBe(true)
    // In a file the bytes run out before the states, which take about 230 each.
    expect(fitsLimits(MAX_STATES + 1, 0, 0)).toBe(false)
    expect(fitsLimits(0, MAX_EVENTS + 1, 0)).toBe(false)
    expect(fitsLimits(0, 0, SNAPSHOT_MAX_BYTES + 1)).toBe(false)
  })

  it('counts bytes, not characters', () => {
    const wide = crowd(8, (i) => `${i} ${'音楽の練習'.repeat(16)}`)
    const built = buildSnapshot(input({ events: wide }))
    withinLimits(built)
    expect(days(built.snapshot)).toBeLessThan(days(build({ events: crowd(8) })))
  })

  it('ends the file earlier when even the cards are too many, and never goes past a limit', () => {
    // An event every five minutes, all day and all night.
    const events = Array.from({ length: 3 * 288 }, (_, i) => {
      const at = instant('2027-05-13T16:00', NEW_YORK) + i * 5 * 60_000
      const wall = (ms: number) => toWallClock(new Date(ms), NEW_YORK).slice(0, 16)
      return { id: `f${i}`, title: `Turn ${i}`, start: wall(at), end: wall(at + 60 * 60_000) }
    })
    const built = buildSnapshot(input({ events }))
    withinLimits(built)
    const s = built.snapshot
    expect(days(s)).toBeLessThan(2)
    expect(s.states.length).toBeGreaterThan(50)
    expect(s.until).toBeGreaterThan(s.states[s.states.length - 1].from)
    expect(s.states[0].later).toEqual([])
    expect(s.states[0].more).toBeGreaterThan(0)
  })
})

describe('text', () => {
  const family = '👨‍👩‍👧‍👦'

  it('is one line of at most 80 code points', () => {
    expect(clip('  Swim\n\tclub  ')).toBe('Swim club')
    expect(clip('x'.repeat(80))).toBe('x'.repeat(80))
    expect(clip('x'.repeat(81))).toBe(`${'x'.repeat(79)}…`)
    expect(clip('y'.repeat(100_000))).toBe(`${'y'.repeat(79)}…`)
  })

  it.each([
    ['a joined emoji', family],
    ['a skin tone', '👍🏽'],
    ['a flag', '🇳🇿'],
    ['a letter with its mark', 'e\u0301'],
  ])('never splits %s', (_name, one) => {
    for (let lead = 70; lead < 82; lead++) {
      const cut = clip(`${'x'.repeat(lead)}${one.repeat(20)}`)
      expect(Array.from(cut).length).toBeLessThanOrEqual(80)
      const tail = cut.slice(Math.min(lead, cut.length - 1), -1)
      expect(tail, cut).toBe(one.repeat(tail.length / one.length))
    }
  })

  it('cuts the names of people too', () => {
    const name = 'N'.repeat(300)
    const s = build({
      members: [{ id: 'm1', name, color: '#EC4899' }],
      events: [timed('Football', '2027-05-13T16:30', '17:30', { members: ['m1'] })],
      tasks: [{ id: 't', members: ['m1'], repeat: 'daily' }],
    })
    expect(s.events[0].say).toBe(`Football, 4:30 to 5:30 PM, ${'N'.repeat(79)}…`)
    expect(s.chores[0].rows[0].name).toBe(`${'N'.repeat(79)}…`)
  })

  it('has no half of a surrogate pair, which the widget could not read', () => {
    expect(clip('a\uD83Db\uDC00')).toBe('a\uFFFDb\uFFFD')
    const s = build({ members: [{ id: 'm1', name: '🦊 Fox', color: '#EC4899' }], tasks: [{ id: 't', members: ['m1'], repeat: 'daily' }] })
    expect(s.chores[0].rows[0].mark).toBe('🦊')
  })
})

// --- what may be in the file --------------------------------------------------------------------------------------

const everything = (): Partial<HouseholdDescription> => ({
  partial: true,
  events: [
    timed('Football', '2027-05-13T16:30', '17:30', { members: ['m1'], place: 'SECRET-PLACE', notes: 'SECRET-NOTES' }),
    timed('Assembly', '2027-05-13T15:00', '16:00', { source: 'ics', calendar: 'SECRET-CALENDAR', place: 'SECRET-PLACE', notes: 'SECRET-NOTES' }),
    timed('Grandma', '2027-05-12', '2027-05-14'),
    timed('Supper', '2027-05-13T18:00', '19:00'),
    timed('Dentist', '2027-05-14T09:00', '09:30', { members: ['m4'] }),
  ],
  tasks: [{ id: 'SECRET-CHORE', members: ['m4'], repeat: 'daily' }],
})

/** Every field of the file, as paths; [] stands for each entry of a list. */
function paths(value: unknown, at = '', out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) paths(v, `${at}[]`, out)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) paths(v, at ? `${at}.${k}` : k, out)
  else out.add(at)
  return out
}

describe('what is in the file', () => {
  it('is these fields and no other: a new one needs a decision (section 6.2)', () => {
    const s = build(everything())
    const rich = paths(s)
    // A list that is empty everywhere would hide its fields.
    for (const list of ['events[]', 'states[].allDay[]', 'states[].running[]', 'states[].later[]', 'states[].after.events[]', 'chores[].rows[]']) {
      expect([...rich].some((p) => p.startsWith(list)), list).toBe(true)
    }
    expect([...rich].sort()).toEqual(
      [
        'builtAt',
        'chores[].from',
        'chores[].link',
        'chores[].more',
        'chores[].note',
        'chores[].rows[].color',
        'chores[].rows[].done',
        'chores[].rows[].link',
        'chores[].rows[].mark',
        'chores[].rows[].name',
        'chores[].rows[].say',
        'chores[].rows[].total',
        'chores[].text',
        'events[].color',
        'events[].lead',
        'events[].link',
        'events[].say',
        'events[].time',
        'events[].title',
        'states[].after',
        'states[].after.day',
        'states[].after.dayLink',
        'states[].after.events[]',
        'states[].after.more',
        'states[].allDay[]',
        'states[].card.event',
        'states[].card.kind',
        'states[].card.label',
        'states[].card.text',
        'states[].day',
        'states[].dayLink',
        'states[].from',
        'states[].later[]',
        'states[].more',
        'states[].note',
        'states[].running[]',
        'states[].unread',
        'until',
        'version',
      ].sort()
    )
  })

  it('has no place, notes, name of a calendar, picture or title of a chore', () => {
    const { text } = buildSnapshot(input(everything()))
    expect(text).not.toContain('SECRET')
    expect(text).not.toContain('🦊')
    expect(text).not.toContain('emoji:')
  })
})

describe('links', () => {
  const links = (s: Snapshot) => Object.fromEntries(s.events.map((e) => [e.title, e.link]))

  it('open the screen of each kind of event, and every one can be read by the router', () => {
    const at = (title: string, more: Partial<EventDescription> = {}) => timed(title, '2027-05-13T17:00', '18:00', more)
    const s = build({
      events: [
        at('Own', { id: 'a b~1' }),
        at('Device', { source: 'device', eventId: 'ev:1/x' }),
        at('Subscribed', { source: 'ics', eventId: 'uid@example' }),
        at('Meal', { source: 'meal_series', eventId: 's1:2027-05-13' }),
        // The router would decode this twice and fail.
        at('Percent', { source: 'ics', eventId: '50%' }),
      ],
      tasks: [{ id: 't', members: ['m1'], repeat: 'daily' }, { id: 'u', repeat: 'daily' }],
    })
    expect(links(s)).toEqual({
      Own: 'skylite:///event/a%20b~1',
      Device: expect.stringMatching(/^skylite:\/\/\/event\/ek%3A/),
      Subscribed: expect.stringMatching(/^skylite:\/\/\/event\/external\?key=ics%3Ac1%3Auid%40example/),
      Meal: 'skylite:///(tabs)/meals?week=2027-05-13',
      Percent: 'skylite:///calendar?day=2027-05-13',
    })
    const all = [
      ...s.events.map((e) => e.link),
      ...s.states.flatMap((x) => [x.dayLink, x.after?.dayLink ?? x.dayLink]),
      ...s.chores.flatMap((c) => [c.link, ...c.rows.map((r) => r.link)]),
    ]
    for (const link of all) {
      expect(link.startsWith('skylite:///'), link).toBe(true)
      expect(routerCanRead(link), link).toBe(true)
    }
    expect(s.chores[0].link).toBe('skylite:///(tabs)/tasks?wall=1&from=today')
    expect(s.chores[0].rows.map((r) => r.link)).toEqual(['skylite:///(tabs)/tasks?wall=1&member=m1&from=today', 'skylite:///(tabs)/tasks?wall=1&member=anyone&from=today'])
  })

  it('of an event that no screen opens, or whose route fails, is the day', () => {
    const events = [timed('Gone', '2027-05-14T17:00', '18:00', { source: 'ics' })]
    for (const routeFor of [() => null, () => { throw new Error('no') }]) {
      const s = buildSnapshot({ ...input({ events }), routeFor }).snapshot
      // The day of the event where it is listed as one of the next day's.
      expect(s.events[s.states[0].after!.events[0]].link).toBe('skylite:///calendar?day=2027-05-14')
    }
  })
})

describe('the chores', () => {
  const tasks: HouseholdDescription['tasks'] = [
    { id: 'bed', members: ['m1'], repeat: 'daily', due: '2027-05-01', done: [{ at: '2027-05-13T07:00', by: 'm1' }] },
    { id: 'table', members: ['m1', 'm2'], repeat: 'daily', due: '2027-05-01' },
    { id: 'bins', members: ['m2'], repeat: 'RRULE:FREQ=WEEKLY;BYDAY=FR', due: '2027-05-07' },
    { id: 'library', members: ['m3'], due: '2027-05-13', done: [{ at: '2027-05-13T12:00', by: 'm3' }] },
    { id: 'plants', repeat: 'daily' },
    // Its only member was removed: anybody's.
    { id: 'fish', members: ['gone'], repeat: 'daily' },
  ]
  const members = [...MEMBERS, { id: 'gone', name: 'Pat', color: '#000000', deleted_at: '2027-05-01T00:00:00.000Z' }]
  const counts = (s: Snapshot, day: number) => s.chores[day].rows.map((r) => `${r.name} ${r.done}/${r.total}`)

  it('are today what the Today tile counts', () => {
    const inputs = input({ tasks, members })
    const s = buildSnapshot(inputs).snapshot
    const tile = choreColumns(withTodayState(inputs.tasks, NEW_YORK, new Date(inputs.now)), members, NEW_YORK, '2027-05-13', new Date(inputs.now))
    expect(s.chores[0].rows.map((r) => [r.name, r.done, r.total])).toEqual(tile.map((c) => [c.name, c.done, c.total]))
    expect(counts(s, 0)).toEqual(['Mia 1/2', 'Leo 0/1', 'Ada 1/1', 'Anyone 0/2'])
    expect(s.chores[0].rows[0]).toEqual({
      name: 'Mia',
      mark: 'M',
      color: '#EC4899',
      done: 1,
      total: 2,
      say: 'Mia: 1 of 2 chores done',
      link: 'skylite:///(tabs)/tasks?wall=1&member=m1&from=today',
    })
    expect(s.chores[0].rows[3]).toMatchObject({ mark: null, color: null })
  })

  it('of a later day are those at its start, as if nobody ticked until then', () => {
    const s = build({ tasks, members })
    // Friday: the bins; the one-off of Thursday is gone.
    expect(counts(s, 1)).toEqual(['Mia 0/2', 'Leo 0/2', 'Anyone 0/2'])
    expect(counts(s, 2)).toEqual(['Mia 0/2', 'Leo 0/1', 'Anyone 0/2'])
    expect(s.chores.map((c) => c.note)).toEqual(['As of 3:40 PM', ...Array(6).fill('As of Thursday')])
    expect(s.chores[0].from).toBe(s.builtAt)
    expect(s.chores[1].from).toBe(instant('2027-05-14T00:00', NEW_YORK) / 1000)
    expect(build({ tasks, members, clock: '24h' }).chores[0].note).toBe('As of 15:40')
  })

  it('count one that comes back after it was done, and one that was skipped for today', () => {
    const more: HouseholdDescription['tasks'] = [
      // Done on Tuesday, back after three days: Friday.
      { id: 'sheets', members: ['m1'], everyDays: 3, done: [{ at: '2027-05-11T19:00', by: 'm1' }] },
      // Done this morning, back tomorrow.
      { id: 'dog', members: ['m2'], everyDays: 1, done: [{ at: '2027-05-13T07:00', by: 'm2' }] },
      { id: 'dishes', members: ['m3'], repeat: 'daily', due: '2027-05-01', skipped: [{ at: '2027-05-13T08:00', by: 'm3' }] },
      // Fridays.
      { id: 'car', members: ['m4'], repeat: 'weekly', due: '2027-05-07' },
    ]
    const inputs = input({ tasks: more })
    const s = buildSnapshot(inputs).snapshot
    const tile = choreColumns(withTodayState(inputs.tasks, NEW_YORK, new Date(inputs.now)), MEMBERS, NEW_YORK, '2027-05-13', new Date(inputs.now))
    expect(s.chores[0].rows.map((r) => [r.name, r.done, r.total])).toEqual(tile.map((c) => [c.name, c.done, c.total]))
    expect(counts(s, 0)).toEqual(['Leo 1/1', 'Ada 1/1'])
    expect(counts(s, 1)).toEqual(['Mia 0/1', 'Leo 0/1', 'Ada 0/1', 'Sam 0/1'])
  })

  it('say when there are none', () => {
    for (const c of build().chores) expect(c).toMatchObject({ rows: [], more: 0, text: 'No chores today' })
    expect(build({ tasks }).chores[0].text).toBeNull()
  })

  it('show at most the rows of the tile, and count the rest', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}`, color: '#EC4899' }))
    const s = build({ members: many, tasks: many.map((m) => ({ id: `t-${m.id}`, members: [m.id], repeat: 'daily' })) })
    expect(s.chores[0].rows).toHaveLength(7)
    expect(s.chores[0].more).toBe(3)
  })
})

// Midnight can be a time that the clock leaves out or shows twice, and Troll moves its clock by two hours.
it.each([
  ['America/Havana', '2027-03-14'],
  ['America/Havana', '2027-11-07'],
  ['America/Santiago', '2027-04-04'],
  ['America/Santiago', '2027-09-05'],
  [NEW_YORK, '2027-11-07'],
  ['Antarctica/Troll', '2027-10-31'],
])('no chore day of a file built around the clock change of %s on %s is further from the next than the widget allows', (timezone, change) => {
  for (let before = 0; before < 7; before++) {
    for (const time of ['00:00', '15:40', '23:59']) {
      const now = `${addDaysTo(change, -before)}T${time}`
      expect(longestChoreStretch(build({ timezone, now })), now).toBeLessThanOrEqual(LONGEST_DAY_S)
    }
  }
})

// The chore widget draws these files (modules/openslate-widgets/fixtures/chores*.shown.txt has what it says of them).
it.each(['chores', 'chores-many'])('the rows and counts of the fixture "%s" are those of the Today tile', (name) => {
  const description = JSON.parse(readFileSync(join(FIXTURES, `${name}.input.json`), 'utf8')) as HouseholdDescription
  const inputs = inputOf(description, routeForExternalEvent)
  const today = description.now.slice(0, 10)
  const tile = choreRows(choreColumns(inputs.tasks, inputs.members, description.timezone, today, new Date(inputs.now)))
  const [day] = buildSnapshot(inputs).snapshot.chores
  expect(day.rows.map((r) => [r.name, r.done, r.total])).toEqual(tile.shown.map((c) => [c.name, c.done, c.total]))
  expect(day.more).toBe(tile.hidden.length)
})

// --- the shared fixtures ------------------------------------------------------------------------------------------

describe('the fixtures that the widget reader also reads', () => {
  const names = readdirSync(FIXTURES, { recursive: true })
    .filter((f) => f.endsWith('.input.json'))
    .map((f) => f.slice(0, -'.input.json'.length))

  it('are there', () => {
    expect(names.sort()).toEqual(['all-day', 'chores', 'chores-many', 'clock-change', 'crowded', 'empty', 'partial-24h', 'usual'])
  })

  it.each(names)('%s', (name) => {
    const description = JSON.parse(readFileSync(join(FIXTURES, `${name}.input.json`), 'utf8')) as HouseholdDescription
    const built = buildSnapshot(inputOf(description, routeForExternalEvent))
    withinLimits(built)
    const file = join(FIXTURES, `${name}.snapshot.json`)
    if (process.env.UPDATE_FIXTURES) writeFileSync(file, `${JSON.stringify(built.snapshot, null, 1)}\n`)
    expect(built.snapshot).toEqual(JSON.parse(readFileSync(file, 'utf8')))
  })
})
