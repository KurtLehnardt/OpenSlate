/**
 * The leak guard. After a journey the app is unmounted and given a moment to
 * settle; then the test fails when anything is still running or went wrong
 * on the way:
 *
 *   - a timer is still pending (an effect forgot its cleanup: the F4 class of
 *     flake, here a deterministic failure naming the line that set it);
 *   - a query is still fetching or a mutation still pending (a write that
 *     would land after the screen is gone);
 *   - console.error was called (React's act and key warnings, errors the app
 *     logged with logError, an error boundary that caught something), unless
 *     the journey allowed that message;
 *   - a fetch reached the network fake with no route for it.
 */
import type { QueryClient } from '@tanstack/react-query'
import type { PendingTimer } from './clock'

export interface ConsoleCapture {
  errors: string[]
  allow(pattern: RegExp): void
  /** Errors not matched by an allowed pattern. */
  unexpected(): string[]
  restore(): void
}

const show = (v: unknown): string => {
  if (v instanceof Error) return `${v.name}: ${v.message}`
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

export function captureConsoleErrors(): ConsoleCapture {
  const original = console.error
  const errors: string[] = []
  const allowed: RegExp[] = []
  console.error = (...args: unknown[]) => {
    errors.push(args.map(show).join(' '))
    original(...args)
  }
  return {
    errors,
    allow: (p) => void allowed.push(p),
    unexpected: () => errors.filter((e) => !allowed.some((p) => p.test(e))),
    restore: () => {
      console.error = original
    },
  }
}

/**
 * Timers that belong to the process, not to a screen: module-level writers that a real app keeps
 * running for its whole life and an exit simply drops. Each entry names the one place that sets it.
 * Keep this list short; a component's timer never belongs here.
 */
export const PROCESS_LIFETIME_TIMERS: { site: RegExp; why: string }[] = [
  { site: /at scheduleFlush \(.*\/lib\/calendar-trace\.ts:/, why: 'the calendar diagnostic trace writes its file 1 s after a mark, whatever is on screen' },
]

export const isProcessTimer = (t: PendingTimer) => PROCESS_LIFETIME_TIMERS.some((p) => p.site.test(t.createdBy))

export interface LeakReport {
  timers: PendingTimer[]
  fetching: string[]
  mutating: number
  consoleErrors: string[]
  unroutedFetches: string[]
}

export function inFlight(clients: QueryClient[]): { fetching: string[]; mutating: number } {
  const fetching: string[] = []
  let mutating = 0
  for (const qc of clients) {
    for (const q of qc.getQueryCache().getAll()) if (q.state.fetchStatus === 'fetching') fetching.push(JSON.stringify(q.queryKey))
    mutating += qc.isMutating()
  }
  return { fetching, mutating }
}

export function formatLeaks(r: LeakReport): string | null {
  const parts: string[] = []
  const timers = r.timers.filter((t) => !isProcessTimer(t))
  if (timers.length > 0)
    parts.push(
      `${timers.length} timer(s) still pending after the app unmounted:\n` +
        timers.map((t) => `  - ${t.type} due in ${t.dueIn} ms${t.interval ? ` (every ${t.interval} ms)` : ''}, set at\n      ${t.createdBy}`).join('\n')
    )
  if (r.fetching.length > 0) parts.push(`queries still fetching at teardown: ${r.fetching.join(', ')}`)
  if (r.mutating > 0) parts.push(`${r.mutating} mutation(s) still pending at teardown`)
  if (r.consoleErrors.length > 0) parts.push(`console.error was called (allow an expected one with app.allowConsoleError):\n${r.consoleErrors.map((e) => `  - ${e.slice(0, 600)}`).join('\n')}`)
  if (r.unroutedFetches.length > 0) parts.push(`fetch with no route: ${r.unroutedFetches.join(', ')}`)
  return parts.length > 0 ? `Integration leak guard:\n${parts.join('\n')}` : null
}
