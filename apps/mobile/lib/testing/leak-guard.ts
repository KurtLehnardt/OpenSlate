/**
 * Vitest setup (see vitest.config.ts): fails a test that leaves a real timer pending.
 *
 * A timer that outlives its test fires into whatever runs next, or after the worker has torn the environment down.
 * That is how `main` failed with "scrollRef.current?.scrollTo is not a function" from `Timeout._onTimeout` while
 * every test had passed: a component was never unmounted, so its `setTimeout(…, 100)` was never cleared.
 *
 * What it does, per test file:
 *
 * - wraps the global `setTimeout` and `setInterval` and remembers each handle made during a test;
 * - after each test, the test fails if a handle is still pending (not fired, not cleared, not `unref`ed), naming the
 *   delay and the line that made it. A one-shot timer shorter than SETTLES_MS is let go: it fires on the next
 *   macrotask, long before the next test, and the db bus schedules its flush that way (`setTimeout(flush, 0)`).
 *   Nothing is cleared for the test: clearing the bus's flush would leave its "scheduled" flag set for every later test;
 * - fake timers (`vi.useFakeTimers`) replace the global functions, so they are not tracked: they cannot fire
 *   after the test unless the test sets real timers back with them pending, which `vi.useRealTimers` discards.
 *
 * A test that cannot clear a timer (a library's own long-lived one) calls `allowPendingTimers()` in the test.
 *
 * Unhandled errors and rejections are not handled here: vitest already fails the whole run for them
 * (`dangerouslyIgnoreUnhandledErrors` is left off), and prints the stack.
 */
import { afterEach, beforeEach } from 'vitest'

type Handle = ReturnType<typeof setTimeout>
interface Pending {
  kind: 'setTimeout' | 'setInterval'
  delay: number
  where: string
}

/** A one-shot timer this short fires on its own before anything else runs, so it is not a leak. */
const SETTLES_MS = 50

const pending = new Map<Handle, Pending>()
let tracking = false
let allowed = false

const realSetTimeout = globalThis.setTimeout
const realSetInterval = globalThis.setInterval
const realClearTimeout = globalThis.clearTimeout
const realClearInterval = globalThis.clearInterval

/** The first stack line outside this file and node_modules: where the test or component made the timer. */
function callSite(): string {
  const lines = (new Error().stack ?? '').split('\n').slice(2)
  const own = lines.filter((l) => !l.includes('leak-guard'))
  const mine = own.find((l) => !l.includes('node_modules') && !l.includes('node:internal'))
  return (mine ?? own[0] ?? 'unknown').trim().replace(/^at /, '').replace(/^.*\/apps\/mobile\//, '')
}

/** Mark the running test as one that may leave a timer pending (a library's own, say). */
export function allowPendingTimers(): void {
  allowed = true
}

function wrapSet(kind: Pending['kind'], real: typeof setTimeout | typeof setInterval) {
  return ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!tracking || typeof fn !== 'function') return (real as typeof setTimeout)(fn, delay, ...args)
    const where = callSite()
    const handle: Handle =
      kind === 'setTimeout'
        ? realSetTimeout(() => {
            pending.delete(handle)
            fn(...args)
          }, delay)
        : realSetInterval(fn, delay, ...args)
    pending.set(handle, { kind, delay: delay ?? 0, where })
    return handle
  }) as unknown as typeof setTimeout
}

function wrapClear(real: typeof clearTimeout) {
  return ((handle?: Handle) => {
    if (handle !== undefined) pending.delete(handle)
    return real(handle)
  }) as typeof clearTimeout
}

globalThis.setTimeout = wrapSet('setTimeout', realSetTimeout)
globalThis.setInterval = wrapSet('setInterval', realSetInterval) as unknown as typeof setInterval
globalThis.clearTimeout = wrapClear(realClearTimeout)
globalThis.clearInterval = wrapClear(realClearInterval as typeof clearTimeout) as unknown as typeof clearInterval

beforeEach(() => {
  pending.clear()
  allowed = false
  tracking = true
})

afterEach(() => {
  tracking = false
  const leaked = [...pending].filter(
    ([handle, p]) => (handle as { hasRef?: () => boolean }).hasRef?.() !== false && (p.kind === 'setInterval' || p.delay >= SETTLES_MS),
  )
  pending.clear()
  if (allowed || leaked.length === 0) return
  const list = leaked.map(([, p]) => `  ${p.kind}(${p.delay} ms) from ${p.where}`).join('\n')
  throw new Error(
    `The test left ${leaked.length} timer${leaked.length === 1 ? '' : 's'} pending (they may fire into the next test):\n${list}\n` +
      'Unmount what you mounted and clear what you set, or call allowPendingTimers() from lib/testing/leak-guard when a timer cannot be cleared.',
  )
})
