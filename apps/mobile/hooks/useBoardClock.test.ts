/**
 * useBoardClock re-arms its one timer and cleans up (spec R4). No React
 * renderer is installed, so react's hooks are replaced by a tiny harness that
 * keeps slots per call, runs effects after a render when their deps changed,
 * and re-renders after a state change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: unknown[]; cleanup?: (() => void) | void }
  const state = { slots: [] as Slot[], index: 0, pending: [] as Array<() => void>, dirty: false, render: (): unknown => undefined }
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const api = {
    useState<T>(initial: T) {
      const i = state.index++
      const slot = (state.slots[i] ??= { value: initial })
      return [slot.value as T, (next: T | ((p: T) => T)) => {
        const v = typeof next === 'function' ? (next as (p: T) => T)(slot.value as T) : next
        if (!Object.is(v, slot.value)) {
          slot.value = v
          state.dirty = true
        }
      }] as const
    },
    useMemo<T>(fn: () => T, deps: unknown[]) {
      const slot = (state.slots[state.index++] ??= {})
      if (!same(slot.deps, deps)) {
        slot.value = fn()
        slot.deps = deps
      }
      return slot.value as T
    },
    useEffect(fn: () => (() => void) | void, deps: unknown[]) {
      const slot = (state.slots[state.index++] ??= {})
      if (same(slot.deps, deps)) return
      slot.deps = deps
      state.pending.push(() => {
        slot.cleanup?.()
        slot.cleanup = fn()
      })
    },
  }
  return { state, api }
})

vi.mock('react', () => h.api)

const appState = vi.hoisted(() => ({ listeners: [] as Array<(s: string) => void>, removed: 0 }))
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, cb: (s: string) => void) => {
      appState.listeners.push(cb)
      return { remove: () => void appState.removed++ }
    },
  },
}))
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => ({ timezone: 'America/New_York' }) }))
vi.mock('./useSleepSettings', () => ({ useSleepSettings: () => ({ settings: null }) }))
// Stable objects, like the real hooks' query data: a fresh one per call would re-run the memo.
const BOUNDS = vi.hoisted(() => ({ afternoon: '12:00', evening: '17:00' }))
vi.mock('./useTimeBlockBounds', () => ({ useTimeBlockBounds: () => ({ bounds: BOUNDS }) }))

import { useBoardClock, type BoardClock } from './useBoardClock'

/** Render the hook, run the effects it queued, and re-render until no state changed. */
function render(dueTimes: number[] = []): BoardClock {
  let out!: BoardClock
  for (let pass = 0; pass < 5; pass++) {
    h.state.index = 0
    h.state.dirty = false
    out = useBoardClock(dueTimes)
    for (const run of h.state.pending.splice(0)) run()
    if (!h.state.dirty) break
  }
  return out
}

function unmount() {
  for (const slot of h.state.slots) slot.cleanup?.()
  h.state.slots = []
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-19T15:00:00.000Z')) // 10:00 in New York: morning
  h.state.slots = []
  appState.listeners.length = 0
  appState.removed = 0
})
afterEach(() => {
  unmount()
  vi.useRealTimers()
})

describe('useBoardClock', () => {
  it('reads the household day and block, and sets exactly one timer', () => {
    const clock = render()
    expect(clock).toMatchObject({ today: '2026-12-19', block: 'morning' })
    expect(vi.getTimerCount()).toBe(1)
  })

  it('re-reads and re-arms at the next boundary (noon), and again after it', () => {
    render()
    vi.setSystemTime(new Date('2026-12-19T17:00:01.000Z')) // 12:00:01 in New York
    vi.advanceTimersByTime(2 * 3_600_000 + 1_000)
    const clock = render()
    expect(clock.block).toBe('afternoon')
    expect(vi.getTimerCount()).toBe(1) // a new timer for 17:00, the old one is gone
    vi.setSystemTime(new Date('2026-12-19T22:00:01.000Z')) // 17:00:01
    vi.advanceTimersByTime(5 * 3_600_000)
    expect(render().block).toBe('evening')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('arms for the earliest of a due time and the next block change', () => {
    const dueAt = Date.now() + 10 * 60_000
    render([dueAt])
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(10 * 60_000 + 1_000)
    // The timer fired and asked for a fresh reading: the same block, a later now.
    const clock = render([])
    expect(clock.now.getTime()).toBeGreaterThanOrEqual(dueAt)
  })

  it('returning to the foreground re-reads at once; other states do not', () => {
    const first = render()
    vi.setSystemTime(new Date('2026-12-19T18:00:00.000Z'))
    appState.listeners[0]('background')
    expect(render()).toBe(first)
    appState.listeners[0]('active')
    const second = render()
    expect(second).not.toBe(first)
    expect(second.now.getTime()).toBe(Date.parse('2026-12-19T18:00:00.000Z'))
  })

  it('cleans up the timer and the app state subscription on unmount', () => {
    render()
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(appState.removed).toBe(1)
  })
})
