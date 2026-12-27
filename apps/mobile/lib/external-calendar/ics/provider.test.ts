import { describe, expect, it } from 'vitest'
import { TOO_COMPLEX_MESSAGE, createIcsProvider } from './provider'
import { parseCalendar } from './parse'
import { GOOGLE, ICLOUD } from './testing/fixtures'
import { makeSub } from './testing/fake-store'
import type { IcsSubscription } from './types'
import { isIncomplete } from '../merge'
import { calendarTraceLines, resetCalendarTraceForTests } from '../../calendar-trace'

const range = { start: new Date('2026-09-01T00:00:00Z'), end: new Date('2027-04-01T00:00:00Z') }

type Entry = { sub: IcsSubscription; body: string | null; fetched_at?: string }
const AT = '2026-12-01T00:00:00.000Z'

/** The two reads the provider makes: the light list (fetched_at, no text) and the text of one copy. */
function reads(entries: () => Entry[]) {
  const loads: string[] = []
  return {
    loads,
    list: async () => entries().map((e) => ({ ...e.sub, fetched_at: e.body === null ? null : (e.fetched_at ?? AT) })),
    loadCache: async (id: string) => {
      loads.push(id)
      const e = entries().find((x) => x.sub.id === id)
      return e && e.body !== null ? { body: e.body, fetched_at: e.fetched_at ?? AT } : null
    },
  }
}

function setup(entries: Entry[], timezone = 'America/Denver') {
  let parses = 0
  const r = reads(() => entries)
  const provider = createIcsProvider({
    getContext: async () => ({ householdId: 'h1', timezone }),
    list: r.list,
    loadCache: r.loadCache,
    parse: (text) => {
      parses++
      return parseCalendar(text)
    },
  })
  return { provider, parses: () => parses, loads: r.loads }
}

describe('R5 the ICS provider', () => {
  it('is the ics provider', () => {
    expect(setup([]).provider.kind).toBe('ics')
  })

  it('turns occurrences into read-only external events carrying the subscription', async () => {
    const sub = makeSub({ id: 'sub-1', name: 'Family cal', color: '#10B981', memberIds: ['m1'] })
    const { provider } = setup([{ sub, body: GOOGLE() }])
    const events = await provider.list(range)
    const dentist = events.find((e) => e.title === 'Dentist, Dr. Example')!
    expect(dentist).toMatchObject({
      sourceKind: 'ics',
      sourceId: 'sub-1',
      sourceName: 'Family cal',
      color: '#10B981',
      memberIds: ['m1'],
      readOnly: true,
      allDay: false,
      location: 'Main St, Suite 4',
      notes: 'Bring forms, card; ask about\nbraces',
    })
    expect(dentist.start).toEqual(new Date('2026-12-01T15:00:00.000Z'))
    expect(dentist.end).toEqual(new Date('2026-12-01T16:00:00.000Z'))
    expect(dentist.key).toBe(`ics:sub-1:${dentist.eventId}:2026-12-01T15:00:00.000Z`)
    expect(dentist.eventId).toContain('dentist-1@example.invalid')
  })

  it('keys are unique per occurrence, including a moved occurrence', async () => {
    const { provider } = setup([{ sub: makeSub(), body: GOOGLE() }])
    const events = await provider.list(range)
    const keys = events.map((e) => e.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(events.filter((e) => e.title.startsWith('Practice')).length).toBe(4)
  })

  it('uses the household zone for all-day events and floating times', async () => {
    const { provider } = setup([{ sub: makeSub(), body: ICLOUD() }], 'America/Denver')
    const events = await provider.list(range)
    const bell = events.find((e) => e.title === 'Morning bell')!
    expect(bell.start).toEqual(new Date('2026-10-14T14:30:00.000Z'))
    const staff = events.find((e) => e.title === 'Staff day')!
    expect(staff).toMatchObject({ allDay: true })
    expect(staff.start).toEqual(new Date('2026-10-12T06:00:00.000Z'))
  })

  it('reads all-day dates in the zone the context names (the device zone), not the household zone', async () => {
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'America/Denver', allDayZone: 'Europe/Paris' }),
      ...reads(() => [{ sub: makeSub(), body: ICLOUD() }]),
    })
    const events = await provider.list(range)
    expect(events.find((e) => e.title === 'Staff day')!.start).toEqual(new Date('2026-10-11T22:00:00.000Z')) // 00:00 CEST
    expect(events.find((e) => e.title === 'Morning bell')!.start).toEqual(new Date('2026-10-14T14:30:00.000Z')) // floating: household zone
  })

  it('R5.5 a disabled subscription contributes nothing', async () => {
    const { provider } = setup([{ sub: makeSub({ enabled: false }), body: GOOGLE() }])
    expect(await provider.list(range)).toEqual([])
  })

  it('never reads the text of a disabled subscription, and reads an enabled one only when the memo misses', async () => {
    const { provider, loads } = setup([
      { sub: makeSub({ id: 'off', enabled: false }), body: GOOGLE() },
      { sub: makeSub({ id: 'on' }), body: GOOGLE() },
    ])
    await provider.list(range)
    await provider.list(range)
    await provider.list(range)
    expect(loads).toEqual(['on'])
  })

  it('R5.6 a subscription with no cached copy contributes nothing and does not fail', async () => {
    const { provider } = setup([{ sub: makeSub(), body: null }])
    expect(await provider.list(range)).toEqual([])
  })

  it('a corrupt cached copy contributes nothing and does not fail the others', async () => {
    const good = makeSub({ id: 'good' })
    const bad = makeSub({ id: 'bad' })
    const { provider } = setup([{ sub: bad, body: '<html>not a calendar</html>' }, { sub: good, body: GOOGLE() }])
    const events = await provider.list(range)
    expect(new Set(events.map((e) => e.sourceId))).toEqual(new Set(['good']))
  })

  it('merges several subscriptions, sorted by start', async () => {
    const { provider } = setup([
      { sub: makeSub({ id: 'a', name: 'A' }), body: GOOGLE() },
      { sub: makeSub({ id: 'b', name: 'B' }), body: ICLOUD() },
    ])
    const events = await provider.list(range)
    expect(new Set(events.map((e) => e.sourceName))).toEqual(new Set(['A', 'B']))
    const starts = events.map((e) => e.start.getTime())
    expect(starts).toEqual([...starts].sort((x, y) => x - y))
  })

  it('records each feed in the calendar trace by position, with parse and expansion timings and no names', async () => {
    resetCalendarTraceForTests()
    const { provider } = setup([{ sub: makeSub({ id: 'sub-1', name: 'Family cal' }), body: GOOGLE() }])
    await provider.list(range)
    await provider.list(range)
    const lines = calendarTraceLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/ ics\.feed i=0 parseMs=\d+ cached=false expandMs=\d+ n=[1-9]\d* tooComplex=false$/)
    expect(lines[1]).toMatch(/ ics\.feed i=0 cached=true expandMs=\d+ n=[1-9]\d* tooComplex=false$/)
    expect(lines.join('\n')).not.toMatch(/Family|sub-1|Dentist/)
    resetCalendarTraceForTests()
  })

  it('parses a cached copy once, not once per window', async () => {
    const { provider, parses } = setup([{ sub: makeSub(), body: GOOGLE() }])
    await provider.list(range)
    await provider.list({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-31T00:00:00Z') })
    expect(parses()).toBe(1)
  })

  it('parses again when the copy was fetched again', async () => {
    let fetchedAt = '2026-12-01T00:00:00.000Z'
    let parses = 0
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => [{ sub: makeSub(), body: GOOGLE(), fetched_at: fetchedAt }]),
      parse: (t) => (parses++, parseCalendar(t)),
    })
    await provider.list(range)
    fetchedAt = '2026-12-02T00:00:00.000Z'
    await provider.list(range)
    expect(parses).toBe(2)
  })

  it('returns nothing before there is a household', async () => {
    const provider = createIcsProvider({ getContext: async () => null, list: async () => [], loadCache: async () => null, parse: parseCalendar })
    expect(await provider.list(range)).toEqual([])
  })
})

describe('the seam of the shared provider interface', () => {
  it('an all-day event ends at 23:59:59.999 of its last day, inclusive (the iCalendar end is exclusive)', async () => {
    const { provider } = setup([{ sub: makeSub(), body: ICLOUD() }], 'America/Denver')
    const staff = (await provider.list(range)).find((e) => e.title === 'Staff day')!
    expect(staff.start).toEqual(new Date('2026-10-12T06:00:00.000Z'))
    expect(staff.end).toEqual(new Date('2026-10-13T05:59:59.999Z'))
  })

  it('a multi-day all-day event ends on its last day', async () => {
    const { provider } = setup([{ sub: makeSub(), body: GOOGLE() }], 'America/Chicago')
    const brk = (await provider.list(range)).find((e) => e.title === 'Autumn break')!
    expect(brk.end.getTime() - brk.start.getTime()).toBeGreaterThan(4 * 86_400_000)
    expect(brk.end.getUTCMilliseconds()).toBe(999)
  })

  it('is active when any subscription is enabled, and not otherwise (no EventKit permission involved)', async () => {
    expect(await setup([{ sub: makeSub({ enabled: true }), body: null }]).provider.isActive()).toBe(true)
    expect(await setup([{ sub: makeSub({ enabled: false }), body: GOOGLE() }]).provider.isActive()).toBe(false)
    expect(await setup([]).provider.isActive()).toBe(false)
    const noHousehold = createIcsProvider({ getContext: async () => null, list: async () => [], loadCache: async () => null })
    expect(await noHousehold.isActive()).toBe(false)
  })

  it('routes an event to the read-only detail screen by its key', async () => {
    const { provider } = setup([{ sub: makeSub({ id: 's1' }), body: GOOGLE() }])
    const e = (await provider.list(range))[0]
    expect(provider.routeFor(e)).toBe(`/event/external?key=${encodeURIComponent(e.key)}`)
  })
})

describe('whether something may be missing (Today must not call the day free)', () => {
  const on = makeSub({ id: 'on' })
  const other = makeSub({ id: 'other' })

  it('complete: every followed feed has a copy, however old; one that is turned off does not count', async () => {
    expect(isIncomplete(await setup([]).provider.list(range))).toBe(false)
    expect(isIncomplete(await setup([{ sub: on, body: GOOGLE(), fetched_at: '2020-01-01T00:00:00.000Z' }]).provider.list(range))).toBe(false)
    expect(isIncomplete(await setup([{ sub: makeSub({ enabled: false }), body: null }, { sub: on, body: GOOGLE() }]).provider.list(range))).toBe(false)
  })

  it('a feed that was never fetched on this device: the others are listed, and the list is not complete', async () => {
    const events = await setup([{ sub: on, body: null }, { sub: other, body: GOOGLE() }]).provider.list(range)
    expect(events.length).toBeGreaterThan(0)
    expect(isIncomplete(events)).toBe(true)
  })

  it('a copy that cannot be read, or is gone', async () => {
    for (const loadCache of [async () => Promise.reject(new Error('disk')), async () => null]) {
      const provider = createIcsProvider({ getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }), ...reads(() => [{ sub: on, body: GOOGLE() }]), loadCache })
      expect(isIncomplete(await provider.list(range))).toBe(true)
    }
  })

  it('a feed left out, or cut short, for lack of time; the next read has it', async () => {
    let clock = 0
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => [{ sub: on, body: GOOGLE() }, { sub: other, body: GOOGLE() }]),
      parse: (text) => ((clock += 100), parseCalendar(text)),
      budgetMs: 100,
      now: () => clock,
    })
    expect(isIncomplete(await provider.list(range))).toBe(true)
    await provider.list(range)
    expect(isIncomplete(await provider.list(range))).toBe(false)

    const cut = createIcsProvider({ getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }), ...reads(() => [{ sub: on, body: GOOGLE() }]), budgetMs: 100, now: () => (clock += 30) })
    expect(isIncomplete(await cut.list(range))).toBe(true)
  })
})

describe('F3 the time budget of a feed', () => {
  const busy = (n = 40) =>
    ['BEGIN:VCALENDAR', 'VERSION:2.0']
      .concat(Array.from({ length: n }, (_, i) => `BEGIN:VEVENT\r\nUID:s${i}\r\nDTSTART:20261201T100000Z\r\nRRULE:FREQ=DAILY\r\nSUMMARY:s${i}\r\nEND:VEVENT`))
      .concat('END:VCALENDAR', '')
      .join('\r\n')

  it('stops when the budget runs out, keeps what it found and marks the feed too complex once', async () => {
    const marked: string[] = []
    let clock = 0
    const r = reads(() => [{ sub: makeSub({ id: 'big' }), body: busy() }])
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...r,
      budgetMs: 100,
      now: () => (clock += 5),
      onTooComplex: (id) => void marked.push(id),
    })
    const events = await provider.list({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') })
    expect(marked).toEqual(['big'])
    expect(events.length).toBeGreaterThan(0)
    expect(events.length).toBeLessThan(40 * 7)
  })

  it('does not mark a feed that is already marked, and does not mark one that finishes in time', async () => {
    const marked: string[] = []
    let clock = 0
    const slow = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => [{ sub: makeSub({ id: 'big', last_error: TOO_COMPLEX_MESSAGE }), body: busy() }]),
      budgetMs: 100,
      now: () => (clock += 5),
      onTooComplex: (id) => void marked.push(id),
    })
    await slow.list(range)
    const fine = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => [{ sub: makeSub({ id: 'ok' }), body: busy(3) }]),
      onTooComplex: (id) => void marked.push(id),
    })
    await fine.list({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-02T00:00:00Z') })
    expect(marked).toEqual([])
  })
})

describe('R2-2 one budget for the whole list call', () => {
  const day = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') }
  const small = (n: number) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u${n}\r\nDTSTART:20261203T100000Z\r\nSUMMARY:e${n}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`

  it('stops reading feeds when the shared deadline has passed, not 1.5 s per feed', async () => {
    let clock = 0
    const entries = Array.from({ length: 20 }, (_, i) => ({ sub: makeSub({ id: `s${i}` }), body: small(i) }))
    const r = reads(() => entries)
    let parses = 0
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...r,
      parse: (text) => {
        parses++
        clock += 40 // every parse costs 40 ms
        return parseCalendar(text)
      },
      budgetMs: 100,
      now: () => clock,
    })
    const events = await provider.list(day)
    expect(parses).toBe(3)
    expect(events).toHaveLength(3)
    // The feeds that were left are parsed by the next call, which then finds the first ones in the memo.
    await provider.list(day)
    expect(parses).toBe(6)
  })

  it('does not start a cache-miss parse once the budget is spent', async () => {
    let clock = 0
    const r = reads(() => [{ sub: makeSub({ id: 'a' }), body: small(1) }])
    let parses = 0
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      list: r.list,
      loadCache: async (id) => {
        clock += 500 // reading the saved copy is slow
        return r.loadCache(id)
      },
      parse: (text) => {
        parses++
        return parseCalendar(text)
      },
      budgetMs: 100,
      now: () => clock,
    })
    expect(await provider.list(day)).toEqual([])
    expect(parses).toBe(0)
  })

  it('gives a feed only what is left of the budget', async () => {
    let clock = 0
    const marked: string[] = []
    const busy = ['BEGIN:VCALENDAR']
      .concat(Array.from({ length: 30 }, (_, i) => `BEGIN:VEVENT\r\nUID:s${i}\r\nDTSTART:20261201T100000Z\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT`))
      .concat('END:VCALENDAR', '')
      .join('\r\n')
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => [{ sub: makeSub({ id: 'first' }), body: small(1) }, { sub: makeSub({ id: 'second' }), body: busy }]),
      parse: (text) => {
        clock += 90 // the first feed uses 90 of the 100 ms
        return parseCalendar(text)
      },
      budgetMs: 100,
      now: () => clock,
      onTooComplex: (id) => void marked.push(id),
    })
    await provider.list(day)
    // The second feed is not even parsed: 90 ms were spent, 10 left, and its parse alone would take 90 more.
    expect(marked).toEqual([])
  })
})

describe('two reads of a new copy at the same time (the calendar, and an open event of it)', () => {
  const day = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') }
  const instant = { start: new Date('2026-12-03T10:00:00Z'), end: new Date('2026-12-03T10:00:00.001Z') }
  const feed = (id: string) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${id}\r\nDTSTART:20261203T100000Z\r\nSUMMARY:${id}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`

  /** Every parse takes longer than the whole budget. */
  function slow(ids: string[]) {
    let clock = 0
    const parsed: string[] = []
    const marked: string[] = []
    const provider = createIcsProvider({
      getContext: async () => ({ householdId: 'h1', timezone: 'UTC' }),
      ...reads(() => ids.map((id) => ({ sub: makeSub({ id }), body: feed(id) }))),
      parse: (text) => {
        clock += 1600
        parsed.push(/UID:(\w+)/.exec(text)![1])
        return parseCalendar(text)
      },
      budgetMs: 1500,
      now: () => clock,
      onTooComplex: (id) => void marked.push(id),
    })
    return { provider, parsed, marked }
  }

  it('parses the copy once, and the second read finds the event after the slow parse of the first', async () => {
    const { provider, parsed } = slow(['a'])
    const [month, detail] = await Promise.all([provider.list(day), provider.list(instant)])
    expect(parsed).toEqual(['a'])
    expect(month.map((e) => e.title)).toEqual(['a'])
    expect(detail.map((e) => e.title)).toEqual(['a'])
  })

  it('an open event is found although another subscription used up the time', async () => {
    const { provider, parsed, marked } = slow(['a', 'b'])
    const [month, detail] = await Promise.all([provider.list(day), provider.list(instant, 'b')])
    expect(month.map((e) => e.title)).toEqual(['a']) // the calendar gives up on b, as before
    expect(detail.map((e) => e.title)).toEqual(['b'])
    expect([...parsed].sort()).toEqual(['a', 'b'])
    expect(marked).toEqual([])
  })

  it('reads only the subscription asked for, and keeps the parsed copies of the others', async () => {
    const { provider, parsed } = slow(['a', 'b'])
    expect((await provider.list(day, 'b')).map((e) => e.title)).toEqual(['b'])
    expect(parsed).toEqual(['b'])
    await provider.list(day, 'a')
    await provider.list(day, 'b')
    expect(parsed).toEqual(['b', 'a'])
  })
})
