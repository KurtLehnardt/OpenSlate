/**
 * Startup milestones, written to Documents/startup-trace.log on the device.
 *
 * A release build strips console.log, so when the app does not get past the
 * splash screen nothing tells us how far it got. Each milestone is one short
 * line (time since launch, step name, and for a failure the error's class and
 * message), never household data. The file holds the current launch only: it
 * is rewritten from memory on every mark, so it never grows.
 *
 * The file is reached through a writer set by `installTraceFileWriter`
 * (lib/startup/trace-file.ts) so this module has no native import and is safe
 * to load in tests.
 */

export interface TraceEntry {
  /** Milliseconds since this module was evaluated (the start of the JS bundle, near enough). */
  ms: number
  step: string
  detail?: string
}

type Writer = (text: string) => void

const START = Date.now()
const MAX_ENTRIES = 200
const MAX_DETAIL = 300

const entries: TraceEntry[] = []
let writer: Writer | null = null
let lastStep = 'not-started'

/** Formats the trace as the text written to the file and shown by "Copy details". */
export function formatTrace(list: readonly TraceEntry[] = entries): string {
  return list.map((e) => `+${e.ms}ms ${e.step}${e.detail ? ` ${e.detail}` : ''}`).join('\n') + '\n'
}

function flush(): void {
  if (!writer) return
  try {
    writer(formatTrace())
  } catch {
    // The trace is a diagnostic aid: a failed write must never affect startup.
    writer = null
  }
}

/** Short, single-line text for an error: its class and message, no stack. */
export function describeError(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return text.replace(/\s+/g, ' ').slice(0, MAX_DETAIL)
}

/** Records a startup milestone. `detail` must not contain household data. */
export function mark(step: string, detail?: string): void {
  lastStep = step
  if (entries.length >= MAX_ENTRIES) entries.shift()
  entries.push({ ms: Date.now() - START, step, detail: detail ? detail.replace(/\s+/g, ' ').slice(0, MAX_DETAIL) : undefined })
  flush()
}

/** Records a failed step with the error's class and message. */
export function markError(step: string, err: unknown): void {
  mark(`${step}:error`, describeError(err))
}

/** The most recent milestone (shown by the startup watchdog). */
export function lastMark(): string {
  return lastStep
}

/** A copy of the milestones so far. */
export function traceEntries(): TraceEntry[] {
  return entries.slice()
}

/** Sets where the trace is written and writes what is already recorded. */
export function setTraceWriter(next: Writer | null): void {
  writer = next
  flush()
}

/** Tests only. */
export function resetTraceForTests(): void {
  entries.length = 0
  writer = null
  lastStep = 'not-started'
}
