/**
 * How much work the builder does (docs/specs/widgets.md 2.3). Calls are counted, not time: what costs on a tablet is
 * each new Intl formatter, each wall-clock time turned into an instant and each call of the agenda.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatHHmm } from '../dates'
import { addDaysTo } from '../today/agenda'
import { toWallClock } from '../wallclock'
import { buildSnapshot, MAX_STATES, type SnapshotInput } from './snapshot'
import { inputOf, instant, type EventDescription } from './testing/household'

const count = vi.hoisted(() => ({ parses: 0, agendas: 0, given: 0 }))
vi.mock('../wallclock', async (actual) => {
  const real = await actual<typeof import('../wallclock')>()
  return { ...real, parseWallClock: (wall: string, zone: string) => (count.parses++, real.parseWallClock(wall, zone)) }
})
vi.mock('../today/agenda', async (actual) => {
  const real = await actual<typeof import('../today/agenda')>()
  const buildAgenda = (...args: Parameters<typeof real.buildAgenda>) => {
    count.agendas++
    count.given += args[0].length
    return real.buildAgenda(...args)
  }
  return { ...real, buildAgenda }
})

const ZONE = 'America/New_York'
const FIRST = '2027-05-13'
const wall = (ms: number) => toWallClock(new Date(ms), ZONE).slice(0, 16)

/** `total` events of 45 minutes, `perDay` on each day from `first` on, spread from 7 in the morning to 9 at night. */
function feed(total: number, perDay: number, first = FIRST, id = 'e'): EventDescription[] {
  return Array.from({ length: total }, (_, n) => {
    const i = n % perDay
    const start = instant(`${addDaysTo(first, Math.floor(n / perDay))}T07:00`, ZONE) + Math.floor((i * 14 * 60) / perDay) * 60_000
    return { id: `${id}${n}`, title: `Lesson ${i}`, start: wall(start), end: wall(start + 45 * 60_000) }
  })
}

/** The calls of one build, with the household's choice of clock left at "auto", which costs the most. */
function measured(events: EventDescription[]) {
  const base: SnapshotInput = inputOf({ now: `${FIRST}T06:30`, timezone: ZONE, members: [], events, tasks: [] }, () => null)
  const asked: string[] = []
  let formatters = 0
  const Real = Intl.DateTimeFormat
  Intl.DateTimeFormat = new Proxy(Real, { construct: (Target, args) => (formatters++, new Target(...(args as []))) })
  Object.assign(count, { parses: 0, agendas: 0, given: 0 })
  try {
    const built = buildSnapshot({ ...base, format: (value) => (asked.push(value), formatHHmm(value, 'auto')) })
    return { built, asked, formatters, ...count }
  } finally {
    Intl.DateTimeFormat = Real
  }
}

describe('the work of a build', () => {
  // The first build in a process makes the zone's formatter, which is kept.
  beforeEach(() => {
    measured(feed(1, 1))
  })

  it.each([
    ['a usual feed', 8 * 14, 8],
    ['1,000 events', 1000, 72],
    ['2,000 events', 2000, 143],
  ])('formats each time once and hands the agenda only nearby days: %s', (_name, total, perDay) => {
    const { asked, formatters, parses, agendas, given } = measured(feed(total, perDay))
    expect(asked.length).toBe(new Set(asked).size)
    // One formatter for each time that is said, and none besides.
    expect(formatters).toBe(asked.length)
    // A day and the next one that has events.
    expect(given).toBeLessThanOrEqual(agendas * 2 * perDay)
    // Each wall-clock time once; the rest is the agenda finding the next midnight.
    expect(parses).toBeLessThanOrEqual(4 * agendas)
  })

  it('stops at the first days that do not fit, instead of walking all seven', () => {
    // Two changes for each event: all seven days of this feed would be about 2,000 calls of the agenda.
    for (const [total, perDay] of [
      [1000, 72],
      [2000, 143],
    ]) {
      const { built, agendas } = measured(feed(total, perDay))
      expect(built.snapshot.chores.length).toBeLessThanOrEqual(2)
      expect(agendas).toBeLessThanOrEqual(2 * 2 * perDay + 2)
    }
  })

  it('walks no further than a file can have states', () => {
    // A change every five minutes, all day and all night.
    const events = Array.from({ length: 2000 }, (_, n) => {
      const start = instant(`${FIRST}T06:35`, ZONE) + n * 5 * 60_000
      return { id: `f${n}`, title: `Turn ${n}`, start: wall(start), end: wall(start + 5 * 60_000) }
    })
    expect(measured(events).agendas).toBeLessThanOrEqual(MAX_STATES + 2)
  })

  it('does nothing more for events that are far from what the file shows', () => {
    const near = feed(8 * 14, 8)
    const far = [...feed(1000, 50, '2027-06-20', 'later'), ...feed(1000, 50, '2027-03-01', 'past')]
    const alone = measured(near)
    const among = measured([...far.slice(1000), ...near, ...far.slice(0, 1000)])
    expect(among.built.text).toBe(alone.built.text)
    expect([among.formatters, among.parses, among.agendas, among.given]).toEqual([alone.formatters, alone.parses, alone.agendas, alone.given])
  })
})
