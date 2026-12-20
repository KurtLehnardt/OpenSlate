import { describe, expect, it, vi } from 'vitest'
import { startAutoRefresh } from './auto-refresh'

function setup(initial = 'active', hasEnabled?: () => boolean) {
  let state = initial
  let listener: ((s: string) => void) | null = null
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let next = 1
  const refreshStale = vi.fn(async () => undefined)
  const remove = vi.fn(() => {
    listener = null
  })
  const stop = startAutoRefresh({
    refreshStale,
    getState: () => state,
    subscribe: (cb) => {
      listener = cb
      return { remove }
    },
    setInterval: (fn, ms) => {
      timers.set(next, { fn, ms })
      return next++
    },
    clearInterval: (h) => void timers.delete(h as number),
    hasEnabled,
  })
  return {
    stop,
    refreshStale,
    remove,
    timers,
    change: (s: string) => {
      state = s
      listener?.(s)
    },
    tick: () => [...timers.values()].forEach((t) => t.fn()),
  }
}

describe('R6 automatic refresh schedule', () => {
  it('refreshes at once when the app starts in the foreground and then every 30 minutes', () => {
    const t = setup('active')
    expect(t.refreshStale).toHaveBeenCalledTimes(1)
    expect([...t.timers.values()].map((x) => x.ms)).toEqual([30 * 60_000])
    t.tick()
    expect(t.refreshStale).toHaveBeenCalledTimes(2)
  })

  it('does nothing at start while the app is in the background', () => {
    const t = setup('background')
    expect(t.refreshStale).not.toHaveBeenCalled()
    expect(t.timers.size).toBe(0)
  })

  it('R6.6 stops the timer in the background and starts again on return', () => {
    const t = setup('active')
    t.change('background')
    expect(t.timers.size).toBe(0)
    t.change('active')
    expect(t.refreshStale).toHaveBeenCalledTimes(2)
    expect(t.timers.size).toBe(1)
  })

  it('"inactive" (the app switcher) counts as not active', () => {
    const t = setup('active')
    t.change('inactive')
    expect(t.timers.size).toBe(0)
  })

  it('coming to the foreground twice in a row does not start two timers', () => {
    const t = setup('active')
    t.change('active')
    t.change('active')
    expect(t.timers.size).toBe(1)
    expect(t.refreshStale).toHaveBeenCalledTimes(1)
  })

  it('R6.6 stopping removes the listener and the timer, and nothing starts afterwards', () => {
    const t = setup('active')
    t.stop()
    expect(t.remove).toHaveBeenCalledTimes(1)
    expect(t.timers.size).toBe(0)
    t.change('active')
    expect(t.timers.size).toBe(0)
  })

  it('a failing refresh never throws out of the schedule', async () => {
    const refreshStale = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(() =>
      startAutoRefresh({
        refreshStale,
        getState: () => 'active',
        subscribe: () => ({ remove: () => undefined }),
        setInterval: () => 1,
        clearInterval: () => undefined,
      })
    ).not.toThrow()
    await Promise.resolve()
    expect(refreshStale).toHaveBeenCalled()
  })
})

describe('F15 no timer without an enabled subscription', () => {
  it('refreshes once at the start but never starts the 30 minute timer when nothing is enabled', () => {
    const t = setup('active', () => false)
    expect(t.refreshStale).toHaveBeenCalledTimes(1)
    expect(t.timers.size).toBe(0)
    t.change('background')
    t.change('active')
    expect(t.timers.size).toBe(0)
  })

  it('starts the timer when something is enabled', () => {
    const t = setup('active', () => true)
    expect(t.timers.size).toBe(1)
  })
})
