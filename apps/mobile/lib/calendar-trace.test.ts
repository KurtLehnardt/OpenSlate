import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CALENDAR_TRACE_FLUSH_MS,
  CALENDAR_TRACE_MAX_LINES,
  STALL_MIN_MS,
  STALL_TICK_MS,
  STALL_WATCH_MS,
  calSpan,
  calTimed,
  calTrace,
  calendarTraceLines,
  dayToken,
  monthToken,
  rangeDays,
  resetCalendarTraceForTests,
  setCalendarTraceWriter,
  watchJsStalls,
} from './calendar-trace'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-22T15:00:00.000Z'))
  resetCalendarTraceForTests()
})

afterEach(() => {
  resetCalendarTraceForTests()
  vi.useRealTimers()
})

describe('calendar trace', () => {
  it('writes one line per step: UTC time, ms since start, step and detail', () => {
    vi.advanceTimersByTime(1234)
    calTrace('month.tap', { from: '2026-12', delta: 1, slide: true })
    expect(calendarTraceLines()).toEqual(['2026-12-22T15:00:01.234Z +1234ms month.tap from=2026-12 delta=1 slide=true'])
  })

  it('never records free text: a value that is not a number, a boolean or a short token is written as ?', () => {
    calTrace('x', { title: 'Dentist for Ann', n: 3.6, ok: false, kind: 'device', skip: undefined, nan: Number.NaN, nil: null })
    expect(calendarTraceLines()[0]).toMatch(/ x title=\? n=4 ok=false kind=device nan=\? nil=\?$/)
  })

  it('keeps only the last 200 lines', () => {
    for (let i = 0; i < CALENDAR_TRACE_MAX_LINES + 50; i++) calTrace('step', { i })
    const lines = calendarTraceLines()
    expect(lines).toHaveLength(CALENDAR_TRACE_MAX_LINES)
    expect(lines[0]).toMatch(/ step i=50$/)
  })

  it('writes the file at most once a second, a second after the first unwritten line, never at the mark', () => {
    const writes: string[] = []
    setCalendarTraceWriter((t) => writes.push(t))
    calTrace('a')
    calTrace('b')
    expect(writes).toHaveLength(0)
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS - 1)
    calTrace('c')
    expect(writes).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(writes).toHaveLength(1)
    expect(writes[0].trim().split('\n').map((l) => l.split(' ')[2])).toEqual(['a', 'b', 'c'])
    vi.advanceTimersByTime(10 * CALENDAR_TRACE_FLUSH_MS)
    expect(writes).toHaveLength(1)
  })

  it('writes what was recorded before the writer was installed', () => {
    calTrace('early')
    const writes: string[] = []
    setCalendarTraceWriter((t) => writes.push(t))
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)
    expect(writes[0]).toContain(' early')
  })

  it('keeps working in memory when the file write throws', () => {
    setCalendarTraceWriter(() => {
      throw new Error('disk full')
    })
    calTrace('a')
    expect(() => vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)).not.toThrow()
    calTrace('b')
    expect(calendarTraceLines().map((l) => l.split(' ')[2])).toEqual(['a', 'b'])
  })

  it('a span is a start line and an end line with its duration', () => {
    const end = calSpan('ext', { kind: 'device', origin: 'view' })
    vi.advanceTimersByTime(840)
    expect(end({ n: 12 })).toBe(840)
    expect(calendarTraceLines().map((l) => l.split(' ').slice(2).join(' '))).toEqual([
      'ext:start kind=device origin=view',
      'ext:end n=12 ms=840',
    ])
  })

  it('a timed step is one line with its duration and the counts taken from its result', () => {
    const out = calTimed(
      'screen.merge',
      () => {
        vi.advanceTimersByTime(35)
        return [1, 2, 3]
      },
      (r) => ({ n: r.length })
    )
    expect(out).toEqual([1, 2, 3])
    expect(calendarTraceLines()[0]).toMatch(/ screen\.merge n=3 ms=35$/)
  })

  it('records JS stalls for 10 s after a watch starts, then stops its timer', () => {
    watchJsStalls()
    vi.advanceTimersByTime(STALL_TICK_MS * 4)
    expect(calendarTraceLines()).toEqual([])
    // The thread is busy for 2 s: the next tick comes that late.
    vi.setSystemTime(Date.now() + 2000)
    vi.advanceTimersByTime(STALL_TICK_MS)
    expect(calendarTraceLines()).toHaveLength(1)
    expect(calendarTraceLines()[0]).toMatch(new RegExp(` js\\.stall ms=(\\d+)$`))
    const late = Number(calendarTraceLines()[0].match(/ms=(\d+)$/)![1])
    expect(late).toBeGreaterThanOrEqual(STALL_MIN_MS)
    vi.advanceTimersByTime(STALL_WATCH_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('formats months, days and range lengths as tokens', () => {
    expect(monthToken(2027, 0)).toBe('2027-01')
    expect(dayToken('2026-12-25T00:00:00')).toBe('2026-12-25')
    expect(rangeDays(new Date('2026-12-25T07:00:00Z'), new Date('2027-02-07T07:00:00Z'))).toBe(44)
  })
})
