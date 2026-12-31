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
 * data. Steps are a fixed list (TraceStep). A detail value is a number, a
 * boolean or a TraceToken: a month or a date (monthToken, dayToken) or one of
 * a few fixed words (traceWord). Any other string is written as "?" whatever
 * it says, so even a one-word title cannot get in.
 *
 * It is cheap enough to leave on. A mark is a Date.now() and a push into a ring
 * of the last CALENDAR_TRACE_MAX_LINES lines, and nothing is written at the
 * mark itself: the file is rewritten from memory at most once a second, a
 * second after the first unwritten mark, and never while the ring is empty.
 * The stall watch is a 50 ms timer that runs only for the 10 s after a tap and
 * while a prefetch runs. The ring and the file hold the current launch only;
 * the previous launch's file is kept as calendar-trace.prev.log
 * (lib/calendar-trace-file.ts).
 *
 * Each line starts with its UTC time and the ms since this module loaded
 * (early in the app's start, when the first module that records a step loads).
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

declare const traceTokenBrand: unique symbol
/** A string the trace may record: only monthToken, dayToken and traceWord make one. */
export type TraceToken = string & { readonly [traceTokenBrand]: true }
export type TraceValue = number | boolean | TraceToken | null | undefined
export type TraceDetail = Readonly<Record<string, TraceValue>>

/** The steps a line can name (a span adds ':start' and ':end'). */
export const TRACE_STEPS = [
  'month.tap',
  'month.slide-end',
  'month.commit',
  'local',
  'ext',
  'device.list',
  'ics.feed',
  'screen.merge',
  'day.merge',
  'day.layout',
  'prefetch',
  'prefetch.month',
  'js.stall',
  // Not the calendar, but in the same file: one calculation of the recipe ideas (hooks/useSuggestions.ts), and one
  // reading of the meal history (hooks/queries/useMealHistoryQuery.ts).
  'ideas',
  'history',
  // One build of the file for the Home Screen widgets (lib/widgets/run.ts).
  'widgets',
] as const
export type TraceStep = (typeof TRACE_STEPS)[number]

/** The fixed words a detail value can be besides months and dates. */
export const TRACE_WORDS = ['device', 'ics', 'meal_series', 'view', 'prefetch'] as const
export type TraceWord = (typeof TRACE_WORDS)[number]

/** Lines kept in memory and written to the file. */
export const CALENDAR_TRACE_MAX_LINES = 500
/** The file is written this long after the first mark it does not hold yet. */
export const CALENDAR_TRACE_FLUSH_MS = 1000
/** How long after a month tap the JS thread is watched for stalls. */
export const STALL_WATCH_MS = 10_000
/** The stall watch's timer period. */
export const STALL_TICK_MS = 50
/** A tick at least this much later than due is written as a `js.stall` line. */
export const STALL_MIN_MS = 250

const STEP_SET: ReadonlySet<string> = new Set(TRACE_STEPS)
const WORD_SET: ReadonlySet<string> = new Set(TRACE_WORDS)
/** A month (2027-01) or a date (2027-01-05). */
const DATE_RE = /^\d{4}-\d{2}(-\d{2})?$/
/** Detail keys are code identifiers (lowerCamel). */
const KEY_RE = /^[a-z][A-Za-z]{0,30}$/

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

/** True for a string the trace may record: a month, a date or one of TRACE_WORDS (checked again at run time). */
function isTokenText(value: string): boolean {
  return DATE_RE.test(value) || WORD_SET.has(value)
}

/** One detail value as written: numbers rounded, booleans as is, months, dates and TRACE_WORDS as is, anything else "?". */
function formatValue(value: TraceValue): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value)) : '?'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'string' && isTokenText(value)) return value
  return '?'
}

function formatDetail(detail: TraceDetail | undefined): string {
  if (!detail) return ''
  let out = ''
  for (const key of Object.keys(detail)) {
    const value = detail[key]
    if (value === undefined || !KEY_RE.test(key)) continue
    out += ` ${key}=${formatValue(value)}`
  }
  return out
}

/** A step as written: one of TRACE_STEPS (with ':start' or ':end' for a span), anything else "?". */
function formatStep(step: string): string {
  const base = step.endsWith(':start') ? step.slice(0, -6) : step.endsWith(':end') ? step.slice(0, -4) : step
  return STEP_SET.has(base) ? step : '?'
}

/** The trace as written to the file: one line per mark, its UTC time, ms since launch, the step and its detail. */
export function formatCalendarTrace(): string {
  return lines.map((l) => `${new Date(l.at).toISOString()} +${l.at - started}ms ${l.step}${l.detail}`).join('\n') + '\n'
}

function flush(): void {
  flushTimer = null
  // Never an empty write: it would wipe the file before anything was recorded.
  if (!writer || lines.length === 0) return
  try {
    writer(formatCalendarTrace())
  } catch {
    // A diagnostic aid: a failed write must never affect the calendar. Keep the trace in memory only.
    writer = null
  }
}

function scheduleFlush(): void {
  if (!writer || flushTimer !== null || lines.length === 0) return
  flushTimer = setTimeout(flush, CALENDAR_TRACE_FLUSH_MS)
}

function record(step: string, detail?: TraceDetail): number {
  const at = Date.now()
  try {
    if (lines.length >= CALENDAR_TRACE_MAX_LINES) lines.shift()
    lines.push({ at, step: formatStep(step), detail: formatDetail(detail) })
    scheduleFlush()
  } catch {
    // Recording a step must never throw into the calendar.
  }
  return at
}

/** Records one step and returns its time (Date.now()). */
export function calTrace(step: TraceStep, detail?: TraceDetail): number {
  return record(step, detail)
}

/**
 * Records `${step}:start` now and returns the function that records `${step}:end`
 * with the time since the start in `ms`, plus `endDetail`. The end function
 * returns that duration.
 */
export function calSpan(step: TraceStep, detail?: TraceDetail): (endDetail?: TraceDetail) => number {
  const began = record(`${step}:start`, detail)
  return (endDetail) => {
    const ms = Date.now() - began
    record(`${step}:end`, { ...endDetail, ms })
    return ms
  }
}

/** Runs `fn` and records `step` with its duration in `ms` and `detail(result)`, as one line. */
export function calTimed<T>(step: TraceStep, fn: () => T, detail?: (result: T) => TraceDetail): T {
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
export function monthToken(year: number, monthIndex: number): TraceToken {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}` as TraceToken
}

/** "2027-01-05" from a wall-clock string or an ISO date (its first ten characters); "?" when it is not a date. */
export function dayToken(value: string): TraceToken {
  const day = value.slice(0, 10)
  return (DATE_RE.test(day) ? day : '?') as TraceToken
}

/** One of the fixed words (a provider kind, a read's origin) as a value the trace records. */
export function traceWord(word: TraceWord): TraceToken {
  return word as TraceToken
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
