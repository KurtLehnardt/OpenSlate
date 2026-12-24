/**
 * Vitest setup (see vitest.config.ts): fails a test that leaves a real timer pending.
 *
 * A timer that outlives its test fires into whatever runs next, or after the worker has torn the environment down.
 * That is how `main` failed with "scrollRef.current?.scrollTo is not a function" from `Timeout._onTimeout` while
 * every test had passed: a component was never unmounted, so its `setTimeout(…, 100)` was never cleared.
 *
 * What it does, per test file:
 *
 * - wraps the global `setTimeout` and `setInterval` and remembers each handle made while a test runs (and, apart,
 *   each one made outside a test: at the top of the file, or in `beforeAll`);
 * - after each test, the test fails if a handle it made is still pending (not fired, not cleared, not `unref`ed),
 *   naming the delay and the line that made it. The flagged timers are cleared once the message is built, so they
 *   cannot fire into the next test;
 * - after the last test, `afterAll` fails the file the same way for timers made outside a test and still pending;
 * - a one-shot timer with no delay (0 ms) is let go: it fires on the next macrotask, long before the next test, and
 *   the db bus schedules its flush that way (`setTimeout(flush, 0)`). It is not cleared either, because clearing the
 *   bus's flush would leave its "scheduled" flag set for every later test;
 * - fake timers (`vi.useFakeTimers`) replace the global functions, so they are not tracked: they cannot fire
 *   after the test unless the test sets real timers back with them pending, which `vi.useRealTimers` discards.
 *
 * Hook order: vitest runs `afterEach` and `afterAll` hooks in reverse order of registration. This file is a setup
 * file, so it registers first and its hooks run LAST: after `mount()`'s auto-unmount and after any teardown a test
 * file registers itself.
 *
 * A test that cannot clear a timer (a library's own long-lived one) calls `allowPendingTimers()` in the test.
 *
 * Unhandled errors and rejections are not handled here: vitest already fails the whole run for them
 * (`dangerouslyIgnoreUnhandledErrors` is left off), and prints the stack.
 */
import { promisify } from 'node:util'
import { afterAll, afterEach, beforeEach } from 'vitest'

type Handle = ReturnType<typeof setTimeout>
interface Pending {
  kind: 'setTimeout' | 'setInterval'
  delay: number
  /** Captured when the timer is made; its `.stack` is only read when a leak is reported (formatting it is slow). */
  origin: Error
}

/** Timers made while a test runs, and those made outside one (module scope, `beforeAll`). */
const inTest = new Map<Handle, Pending>()
const outside = new Map<Handle, Pending>()
let testRunning = false
let allowed = false

const realSetTimeout = globalThis.setTimeout
const realSetInterval = globalThis.setInterval
const realClearTimeout = globalThis.clearTimeout
const realClearInterval = globalThis.clearInterval

/** The first stack line outside this file and node_modules: where the test or component made the timer. */
function callSite(origin: Error): string {
  const lines = (origin.stack ?? '').split('\n').slice(1)
  const own = lines.filter((l) => !l.includes('leak-guard'))
  const mine = own.find((l) => !l.includes('node_modules') && !l.includes('node:internal'))
  return (mine ?? own[0] ?? 'unknown').trim().replace(/^at /, '').replace(/^.*\/apps\/mobile\//, '')
}

/** Mark the running test as one that may leave a timer pending (a library's own, say). */
export function allowPendingTimers(): void {
  allowed = true
}

function wrapSet(kind: Pending['kind'], real: typeof setTimeout | typeof setInterval) {
  const wrapped = (fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (typeof fn !== 'function') return (real as typeof setTimeout)(fn, delay, ...args)
    const map = testRunning ? inTest : outside
    const origin = new Error()
    const handle: Handle =
      kind === 'setTimeout'
        ? realSetTimeout(() => {
            map.delete(handle)
            fn(...args)
          }, delay)
        : realSetInterval(fn, delay, ...args)
    map.set(handle, { kind, delay: delay ?? 0, origin })
    return handle
  }
  // `promisify(setTimeout)` and `util.promisify(setInterval)` must keep working on the wrapped functions.
  const custom = (real as unknown as Record<symbol, unknown>)[promisify.custom]
  if (custom !== undefined) Object.defineProperty(wrapped, promisify.custom, { value: custom, configurable: true })
  return wrapped as unknown as typeof setTimeout
}

/** Forget a cleared timer. The handle may be the timer object or its number (`clearTimeout(Number(t))`). */
function forget(handle: unknown): void {
  for (const map of [inTest, outside]) {
    if (map.delete(handle as Handle)) continue
    if (typeof handle === 'number' || typeof handle === 'string') {
      for (const key of map.keys()) if (Number(key) === Number(handle)) map.delete(key)
    }
  }
}

function wrapClear(real: typeof clearTimeout) {
  return ((handle?: Handle) => {
    if (handle !== undefined) forget(handle)
    return real(handle)
  }) as typeof clearTimeout
}

globalThis.setTimeout = wrapSet('setTimeout', realSetTimeout)
globalThis.setInterval = wrapSet('setInterval', realSetInterval) as unknown as typeof setInterval
globalThis.clearTimeout = wrapClear(realClearTimeout)
globalThis.clearInterval = wrapClear(realClearInterval as typeof clearTimeout) as unknown as typeof clearInterval

/** Still pending: not fired, not cleared (a Timeout object says so itself in `_destroyed`), not unref'ed, and not a 0 ms one-shot. */
function stillPending(map: Map<Handle, Pending>): Array<[Handle, Pending]> {
  return [...map].filter(([handle, p]) => {
    const t = handle as { _destroyed?: boolean; hasRef?: () => boolean }
    if (t._destroyed === true) return false
    if (t.hasRef?.() === false) return false
    return p.kind === 'setInterval' || p.delay >= 1
  })
}

function report(what: string, leaked: Array<[Handle, Pending]>): Error {
  const list = leaked.map(([, p]) => `  ${p.kind}(${p.delay} ms) from ${callSite(p.origin)}`).join('\n')
  const error = new Error(
    `${what} left ${leaked.length} timer${leaked.length === 1 ? '' : 's'} pending (they may fire into what runs next):\n${list}\n` +
      'Unmount what you mounted and clear what you set, or call allowPendingTimers() from lib/testing/leak-guard when a timer cannot be cleared.',
  )
  for (const [handle, p] of leaked) (p.kind === 'setInterval' ? realClearInterval : realClearTimeout)(handle as never)
  return error
}

beforeEach(() => {
  inTest.clear()
  allowed = false
  testRunning = true
})

afterEach(() => {
  testRunning = false
  const leaked = stillPending(inTest)
  const error = leaked.length > 0 && !allowed ? report('The test', leaked) : null
  inTest.clear()
  if (error) throw error
})

afterAll(() => {
  const leaked = stillPending(outside)
  const error = leaked.length > 0 ? report('The file (module scope or beforeAll)', leaked) : null
  outside.clear()
  if (error) throw error
})
