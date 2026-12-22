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
  traceWord,
  watchJsStalls,
  type TraceStep,
  type TraceToken,
} from './calendar-trace'

/** A string that did not come from monthToken, dayToken or traceWord, as a careless caller could pass. */
const raw = (text: string) => text as TraceToken
/** A step that is not on the list, as a careless caller could pass. */
const rawStep = (text: string) => text as TraceStep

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
    calTrace('month.tap', { from: monthToken(2026, 11), delta: 1, slide: true })
    expect(calendarTraceLines()).toEqual(['2026-12-22T15:00:01.234Z +1234ms month.tap from=2026-12 delta=1 slide=true'])
  })

  it('never records free text: a string that is not a month, a date or a fixed word is written as ?', () => {
    calTrace('ext', {
      title: raw('Dentist for Ann'),
      word: raw('Dentist'),
      name: raw('Ann'),
      lower: raw('dentist'),
      n: 3.6,
      ok: false,
      kind: traceWord('device'),
      skip: undefined,
      nan: Number.NaN,
      nil: null,
    })
    expect(calendarTraceLines()[0]).toMatch(/ ext title=\? word=\? name=\? lower=\? n=4 ok=false kind=device nan=\? nil=\?$/)
  })

  it('records only the listed steps and code-style keys', () => {
    calTrace(rawStep('Dentist'), { n: 1 })
    calTrace('ext', { ['Ann Smith' as string]: 1, n: 2 })
    const lines = calendarTraceLines()
    expect(lines[0]).toMatch(/ \? n=1$/)
    expect(lines[1]).toMatch(/ ext n=2$/)
  })

  it('dayToken keeps only a date', () => {
    expect(dayToken('Dentist at 9')).toBe('?')
  })

  it('keeps only the last 500 lines', () => {
    expect(CALENDAR_TRACE_MAX_LINES).toBe(500)
    for (let i = 0; i < CALENDAR_TRACE_MAX_LINES + 50; i++) calTrace('js.stall', { i })
    const lines = calendarTraceLines()
    expect(lines).toHaveLength(CALENDAR_TRACE_MAX_LINES)
    expect(lines[0]).toMatch(/ js\.stall i=50$/)
  })

  it('never writes an empty trace (it would wipe the file before anything was recorded)', () => {
    const writes: string[] = []
    setCalendarTraceWriter((t) => writes.push(t))
    vi.advanceTimersByTime(10 * CALENDAR_TRACE_FLUSH_MS)
    expect(writes).toEqual([])
    calTrace('month.tap')
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)
    expect(writes).toHaveLength(1)
  })

  it('writes the file at most once a second, a second after the first unwritten line, never at the mark', () => {
    const writes: string[] = []
    setCalendarTraceWriter((t) => writes.push(t))
    calTrace('month.tap')
    calTrace('month.slide-end')
    expect(writes).toHaveLength(0)
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS - 1)
    calTrace('month.commit')
    expect(writes).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(writes).toHaveLength(1)
    expect(writes[0].trim().split('\n').map((l) => l.split(' ')[2])).toEqual(['month.tap', 'month.slide-end', 'month.commit'])
    vi.advanceTimersByTime(10 * CALENDAR_TRACE_FLUSH_MS)
    expect(writes).toHaveLength(1)
  })

  it('writes what was recorded before the writer was installed', () => {
    calTrace('month.tap')
    const writes: string[] = []
    setCalendarTraceWriter((t) => writes.push(t))
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)
    expect(writes[0]).toContain(' month.tap')
  })

  it('keeps working in memory when the file write throws', () => {
    setCalendarTraceWriter(() => {
      throw new Error('disk full')
    })
    calTrace('month.tap')
    expect(() => vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)).not.toThrow()
    calTrace('month.commit')
    expect(calendarTraceLines().map((l) => l.split(' ')[2])).toEqual(['month.tap', 'month.commit'])
  })

  it('a span is a start line and an end line with its duration', () => {
    const end = calSpan('ext', { kind: traceWord('device'), origin: traceWord('view') })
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
