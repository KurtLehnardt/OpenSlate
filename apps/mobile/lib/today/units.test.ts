import { describe, expect, it } from 'vitest'
import type { Agenda, AgendaCard } from './agenda'
import { SCROLL_LATER, SCROLL_ROWS, todayMetrics } from './layout'
import { agendaView, cardKey, CHIPS_KEY, HEADER_KEY, pruneHeights, TILES_KEY, UNREAD_LINE_KEY, type ViewInput } from './units'

type E = { id: string; title: string; start_time: string; end_time: string; all_day: boolean }
const event = (id: string, title = 'Swim class'): E => ({ id, title, start_time: `2026-12-01T1${id.length}:00:00`, end_time: '2026-12-01T20:00:00', all_day: false })
const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => event(`${prefix}${i}`))

const agenda = (over: Partial<Agenda<E>> = {}): Agenda<E> => ({
  today: '2026-12-01',
  allDay: [],
  running: [],
  card: { kind: 'next', event: event('n', 'Soccer practice'), start: 0 } as AgendaCard<E>,
  later: many(3, 'l'),
  days: [
    { key: '2026-12-02', events: many(2, 'a').map((e) => ({ event: e, allDay: false })) },
    { key: '2026-12-04', events: many(2, 'b').map((e) => ({ event: e, allDay: true })) },
  ],
  earlier: 0,
  changesAt: 0,
  ...over,
})
const metrics = (width: number) => todayMetrics({ width, height: 744, factor: 1, spacing: 'compact', isPad: true, times: ['10:30 PM'] })
const view = (over: Partial<ViewInput<E>> = {}) =>
  agendaView({ agenda: agenda(), metrics: metrics(928), width: 880, available: 584, measured: new Map(), withTiles: false, formatHHmm: (t) => t, ...over })

describe('agendaView, a page that does not scroll', () => {
  // 584 less the card (142) and a gap (8) leaves 434: seven rows of 60, or six when two of them have a day's name (34).
  it("today's later events, then the next days, each day's name with its first event", () => {
    const { rows, shown } = view()
    expect(rows.slice(0, shown).map((r) => [r.later, r.heading, r.event.id])).toEqual([
      [true, undefined, 'l0'],
      [true, undefined, 'l1'],
      [true, undefined, 'l2'],
      [false, expect.stringContaining('Tomorrow'), 'a0'],
      [false, undefined, 'a1'],
      [false, 'Friday, December 4', 'b0'],
    ])
  })
  it('counts the later events that do not fit, never the ones of the next days', () => {
    expect(view().footer).toMatchObject({ later: 0 })
    expect(view({ agenda: agenda({ later: many(10, 'l'), earlier: 3 }) }).footer).toEqual({ now: 0, later: 3, earlier: 3, any: true })
  })
  it('a row that turned out higher than expected pushes the last one out', () => {
    const { rows, shown } = view()
    const measured = new Map([[rows[0].key, 90]])
    expect(view({ measured }).shown).toBe(shown - 1)
  })
  it('draws two rows more than fit, to know their height, and no more', () => {
    const v = view({ agenda: agenda({ later: many(100, 'l') }) })
    expect(v.rows.length).toBe(v.shown + 2)
  })
  it('when something could not be read, a line below the events says so and takes its place from the last row', () => {
    const v = view()
    // The rows leave 434 - 394 = 40 free: the line of 44 and its gap of 8 cost one.
    const unread = view({ unread: true })
    expect([v.unread, v.shown, unread.unread, unread.shown]).toEqual([null, 6, 'line', 5])
    const measured = new Map([[UNREAD_LINE_KEY, 120]])
    expect(view({ unread: true, measured }).shown).toBe(4)
  })
  it('the line never decides whether the page scrolls: the room for the whole agenda is the same', () => {
    const medium = metrics(744)
    expect(medium.form).toBe('medium')
    const small = agenda({ card: { kind: 'next', event: event('n'), start: 0 } as AgendaCard<E>, later: [], days: [] })
    const least = (unread: boolean) => {
      let available = 0
      while (view({ agenda: small, metrics: medium, width: 696, available, unread }).scroll) available += 1
      return available
    }
    expect(least(true)).toBe(least(false))
  })
  it('in place of a card that would say that the day is free, and there is no line then', () => {
    for (const kind of ['empty', 'over'] as const) {
      const free = agenda({ card: { kind } })
      expect(view({ agenda: free }).unread).toBeNull()
      expect(view({ agenda: free, unread: true }).unread).toBe('card')
      const measured = new Map([[cardKey(free, true), 400], [cardKey(free), 10]])
      expect(view({ agenda: free, unread: true, measured }).shown).toBeLessThan(view({ agenda: free, measured }).shown)
    }
  })
  it('running events beyond the ones shown are counted', () => {
    const v = view({ agenda: agenda({ running: many(4, 'r') }) })
    expect([v.running.length, v.footer.now]).toEqual([2, 2])
  })
  it('chips take their place', () => {
    const allDay = many(2, 'c').map((e) => ({ event: e, day: 1, days: 1 }))
    expect(view({ agenda: agenda({ allDay }) }).shown).toBeLessThan(view().shown)
  })
})

describe('agendaView, a page that scrolls', () => {
  const narrow = { metrics: metrics(393), width: 361 }
  it('at most three later events, and then no next days', () => {
    const v = view({ ...narrow, agenda: agenda({ later: many(5, 'l') }) })
    expect(v.scroll).toBe(true)
    expect(v.rows.map((r) => r.event.id)).toEqual(['l0', 'l1', 'l2'])
    expect([v.shown, v.footer.later]).toEqual([SCROLL_LATER, 2])
  })
  it('all later events fit in three: the next days follow, fewer when tiles come below', () => {
    const days = [{ key: '2026-12-02', events: many(20, 'a').map((e) => ({ event: e, allDay: false })) }]
    const a = agenda({ later: many(1, 'l'), days })
    expect(view({ ...narrow, agenda: a }).rows).toHaveLength(SCROLL_ROWS.alone)
    expect(view({ ...narrow, agenda: a, withTiles: true }).rows).toHaveLength(SCROLL_ROWS.withTiles)
    expect(view({ ...narrow, agenda: a }).footer.later).toBe(0)
  })
})

it('nothing at all today: nothing for the footer to count', () => {
  expect(view({ agenda: agenda({ card: { kind: 'empty' }, later: [], days: [] }) })).toMatchObject({ rows: [], footer: { now: 0, later: 0, earlier: 0, any: false } })
})

it('the card is measured again when it becomes another one', () => {
  const next = agenda()
  const now = agenda({ card: { kind: 'now', event: event('n') } })
  expect(new Set([cardKey(next), cardKey(now), cardKey(agenda({ card: { kind: 'over' } })), cardKey(agenda({ card: { kind: 'empty' } }))]).size).toBe(4)
})

describe('pruneHeights', () => {
  it('keeps what the agenda has, seen or not, and forgets the rest', () => {
    const now = agenda({ running: many(4, 'r'), allDay: many(2, 'c').map((e) => ({ event: e, day: 1, days: 1 })) })
    const v = view({ agenda: { ...now, later: many(30, 'l') } })
    const keys = [TILES_KEY, CHIPS_KEY, HEADER_KEY, UNREAD_LINE_KEY, cardKey(now), ...v.running.map((r) => r.key), ...view({ agenda: now }).rows.map((r) => r.key)]
    const heights = new Map(keys.map((key, i) => [key, i]))
    const before = new Map(heights)
    pruneHeights(heights, now)
    expect(heights).toEqual(before)
    heights.set('later:gone:2026-11-30T10:00:00', 60)
    heights.set('next:gone:2026-11-30T10:00:00', 160)
    pruneHeights(heights, now)
    expect(heights).toEqual(before)
  })
  it('the two cards without an event', () => {
    const free = agenda({ card: { kind: 'empty' } })
    const heights = new Map([[cardKey(free), 152], [cardKey(free, true), 164]])
    pruneHeights(heights, free)
    expect(heights.size).toBe(2)
  })
})
