/**
 * Calendar timing trace, written to Documents/calendar-trace.log on the device.
 *
 * A month change on the wall iPad (6th gen, A10, Release build) takes seconds,
 * and no explanation of that has been measured on the device. This records when
 * each step of a month change starts and ends: the tap and the slide, the local
 * and external reads (with event counts), the merge and layout passes, the
 * grid's commit, the prefetch of the months either side, and any stall of the
 * JS thread in the seconds after a tap.
 *
 * Only step names, counts, durations, kinds and the dates of query ranges are
 * recorded, never an event's title, notes or location or any other household
 * data. A detail value must be a number, a boolean or a short token (letters,
 * digits and . : _ + -); anything else is written as "?".
 *
 * It is cheap enough to leave on. A mark is a Date.now() and a push into a ring
 * of the last CALENDAR_TRACE_MAX_LINES lines, and nothing is written at the
 * mark itself: the file is rewritten from memory at most once a second, a
 * second after the first unwritten mark. The stall watch is a 50 ms timer that
 * runs only for the 10 s after a tap and while a prefetch runs. The ring and
 * the file hold the current launch only.
 *
 * A synchronous step is one line, written when it ends, with its duration in
 * `ms` (it started `ms` before the line's time). An asynchronous step is a
 * `:start` line and an `:end` line with `ms`, so steps that overlap can be told
 * apart.
 *
 * The file is reached through a writer set by installCalendarTraceFile
 * (lib/calendar-trace-file.ts), so this module has no native import and is safe
 * to load in tests.
 */

export type TraceValue = number | boolean | string | null | undefined
export type TraceDetail = Readonly<Record<string, TraceValue>>

/** Lines kept in memory and written to the file. */
export const CALENDAR_TRACE_MAX_LINES = 200
/** The file is written this long after the first mark it does not hold yet. */
export const CALENDAR_TRACE_FLUSH_MS = 1000
/** How long after a month tap the JS thread is watched for stalls. */
export const STALL_WATCH_MS = 10_000
/** The stall watch's timer period. */
export const STALL_TICK_MS = 50
/** A tick at least this much later than due is written as a `js.stall` line. */
export const STALL_MIN_MS = 250

const TOKEN_RE = /^[A-Za-z0-9.:_+-]{1,40}$/

interface Line {
  at: number
  step: string
  detail: string
}

type Writer = (text: string) => void

let started = Date.now()
const lines: Line[] = []
let writer: Writer | null = null
let flushTimer: ReturnType<typeof setTimeout> | null = null
let stallTimer: ReturnType<typeof setInterval> | null = null
let stallUntil = 0
let lastTick = 0

/** One detail value as written: numbers rounded, booleans as is, tokens as is, anything else "?". */
function formatValue(value: TraceValue): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value)) : '?'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'string' && TOKEN_RE.test(value)) return value
  return '?'
}

function formatDetail(detail: TraceDetail | undefined): string {
  if (!detail) return ''
  let out = ''
  for (const key of Object.keys(detail)) {
    const value = detail[key]
    if (value === undefined || !TOKEN_RE.test(key)) continue
    out += ` ${key}=${formatValue(value)}`
  }
  return out
}

/** The trace as written to the file: one line per mark, its UTC time, ms since launch, the step and its detail. */
export function formatCalendarTrace(): string {
  return lines.map((l) => `${new Date(l.at).toISOString()} +${l.at - started}ms ${l.step}${l.detail}`).join('\n') + '\n'
}

function flush(): void {
  flushTimer = null
  if (!writer) return
  try {
    writer(formatCalendarTrace())
  } catch {
    // A diagnostic aid: a failed write must never affect the calendar. Keep the trace in memory only.
    writer = null
  }
}

function scheduleFlush(): void {
  if (!writer || flushTimer !== null) return
  flushTimer = setTimeout(flush, CALENDAR_TRACE_FLUSH_MS)
}

/** Records one step and returns its time (Date.now()). `detail` must not hold household data (see the file comment). */
export function calTrace(step: string, detail?: TraceDetail): number {
  const at = Date.now()
  try {
    if (lines.length >= CALENDAR_TRACE_MAX_LINES) lines.shift()
    lines.push({ at, step, detail: formatDetail(detail) })
    scheduleFlush()
  } catch {
    // Recording a step must never throw into the calendar.
  }
  return at
}

/**
 * Records `${step}:start` now and returns the function that records `${step}:end`
 * with the time since the start in `ms`, plus `endDetail`. The end function
 * returns that duration.
 */
export function calSpan(step: string, detail?: TraceDetail): (endDetail?: TraceDetail) => number {
  const began = calTrace(`${step}:start`, detail)
  return (endDetail) => {
    const ms = Date.now() - began
    calTrace(`${step}:end`, { ...endDetail, ms })
    return ms
  }
}

/** Runs `fn` and records `step` with its duration in `ms` and `detail(result)`, as one line. */
export function calTimed<T>(step: string, fn: () => T, detail?: (result: T) => TraceDetail): T {
  const began = Date.now()
  const result = fn()
  let extra: TraceDetail | undefined
  try {
    extra = detail?.(result)
  } catch {
    extra = undefined
  }
  calTrace(step, { ...extra, ms: Date.now() - began })
  return result
}

function stallTick(): void {
  const now = Date.now()
  const late = now - lastTick - STALL_TICK_MS
  lastTick = now
  if (late >= STALL_MIN_MS) calTrace('js.stall', { ms: late })
  if (now >= stallUntil && stallTimer !== null) {
    clearInterval(stallTimer)
    stallTimer = null
  }
}

/**
 * Watches the JS thread for the next `forMs` (extending a watch already
 * running): a timer ticks every STALL_TICK_MS, and a tick that comes at least
 * STALL_MIN_MS late, because the thread was busy, is recorded as `js.stall` with
 * how late it was.
 */
export function watchJsStalls(forMs: number = STALL_WATCH_MS): void {
  try {
    const now = Date.now()
    stallUntil = Math.max(stallUntil, now + forMs)
    if (stallTimer !== null) return
    lastTick = now
    stallTimer = setInterval(stallTick, STALL_TICK_MS)
  } catch {
    // No timers: no stall lines.
  }
}

/** "2027-01" for a year and a 0-based month. */
export function monthToken(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`
}

/** "2027-01-05" from a wall-clock string or an ISO date (its first ten characters). */
export function dayToken(value: string): string {
  return value.slice(0, 10)
}

/** Whole days between two instants, rounded (the length of a query range). */
export function rangeDays(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000)
}

/** Sets where the trace is written and schedules a write of what is already recorded. */
export function setCalendarTraceWriter(next: Writer | null): void {
  writer = next
  scheduleFlush()
}

/** A copy of the lines so far, formatted (tests). */
export function calendarTraceLines(): string[] {
  return formatCalendarTrace().split('\n').filter(Boolean)
}

/** Tests only. */
export function resetCalendarTraceForTests(): void {
  lines.length = 0
  writer = null
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = null
  if (stallTimer !== null) clearInterval(stallTimer)
  stallTimer = null
  stallUntil = 0
  started = Date.now()
}
