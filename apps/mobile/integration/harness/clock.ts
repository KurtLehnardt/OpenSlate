/**
 * The fake clock: vitest's fake timers (Date, setTimeout/setInterval,
 * requestAnimationFrame) starting at the journey's `now`, plus the creation
 * stack of every timer, so the leak guard can say where a timer that outlived
 * the app was set. Microtasks, setImmediate and process.nextTick stay real:
 * the database driver is synchronous under async functions, so a write and
 * its promise chain settle without time passing.
 */
import { vi } from 'vitest'

interface FakeTimer {
  id: number
  callAt: number
  createdAt: number
  type: string
  interval?: number
}
interface SinonClock {
  now: number
  timers?: Record<string, FakeTimer>
}

export interface PendingTimer {
  type: string
  /** ms from now until it fires. */
  dueIn: number
  interval?: number
  /** Where it was set (the first app frame of the stack). */
  createdBy: string
}

export interface FakeClock {
  now(): Date
  /** Milliseconds until the next timer fires (Infinity when none). */
  nextDue(): number
  pending(): PendingTimer[]
  uninstall(): void
}

/** Node-style handles are objects whose primitive value is the timer id. */
const idOf = (handle: unknown): number => Number(handle)

/** The frames of a creation stack that belong to the app (not node_modules, vitest or this harness). */
function appFrames(stack: string | undefined): string {
  const lines = (stack ?? '').split('\n').slice(1).map((l) => l.trim())
  const app = lines.filter((l) => /apps\/mobile\/(app|components|hooks|lib|contexts|theme|modules)\//.test(l))
  return (app.length > 0 ? app : lines.filter((l) => !l.includes('/integration/harness/clock'))).slice(0, 4).join('\n      ')
}

export function installClock(now: Date): FakeClock {
  vi.useFakeTimers({
    now,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  const g = globalThis as unknown as Record<string, ((...a: unknown[]) => unknown) & { clock?: SinonClock }>
  const clock = g.setTimeout.clock
  if (!clock) throw new Error('integration clock: fake timers did not install (no setTimeout.clock)')
  const stacks = new Map<number, string>()
  for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame']) {
    const fake = g[name]
    const wrapped = Object.assign(
      function (this: unknown, ...args: unknown[]) {
        const handle = fake.apply(this, args)
        stacks.set(idOf(handle), new Error().stack ?? '')
        return handle
      },
      { clock }
    )
    g[name] = wrapped
  }
  const timers = () => Object.values(clock.timers ?? {})
  return {
    now: () => new Date(clock.now),
    nextDue: () => timers().reduce((min, t) => Math.min(min, t.callAt - clock.now), Infinity),
    pending: () =>
      timers().map((t) => ({ type: t.type, dueIn: t.callAt - clock.now, interval: t.interval, createdBy: stacks.has(t.id) ? appFrames(stacks.get(t.id)) : `(no stack) ${String((t as unknown as { func: unknown }).func).slice(0, 300)}` })),
    uninstall: () => {
      vi.useRealTimers()
      stacks.clear()
    },
  }
}
