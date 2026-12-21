import { afterEach, describe, expect, it, vi } from 'vitest'
import { mark, resetTraceForTests, traceEntries } from './trace'
import { createStartupWatchdog, STARTUP_TIMEOUT_MS } from './watchdog'

afterEach(() => {
  resetTraceForTests()
  vi.useRealTimers()
})

describe('startup watchdog', () => {
  it('fires about 20 s after start when the first screen never comes, naming the last step', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const w = createStartupWatchdog({ onTimeout })
    const seen: string[] = []
    w.subscribe(() => seen.push(w.state()))
    w.start()
    mark('db:open')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
    expect(w.state()).toBe('waiting')
    vi.advanceTimersByTime(1)
    expect(STARTUP_TIMEOUT_MS).toBe(20_000)
    expect(w.state()).toBe('timed-out')
    expect(w.stuckAt()).toBe('db:open')
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['timed-out'])
    expect(traceEntries().at(-1)).toMatchObject({ step: 'watchdog:timeout', detail: 'stuck at db:open' })
  })

  it('never fires once the first screen is reached', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const w = createStartupWatchdog({ onTimeout })
    w.start()
    w.reachedFirstScreen()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 2)
    expect(w.state()).toBe('ready')
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('clears the error screen when startup finishes after the timeout', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog()
    w.start()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
    w.reachedFirstScreen()
    expect(w.state()).toBe('ready')
  })

  it('still shows the error screen when hiding the splash throws', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog({
      onTimeout: () => {
        throw new Error("Cannot find native module 'ExpoSplashScreen'")
      },
    })
    w.start()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
  })

  it('arms one timer however often start() is called', () => {
    const setTimeout = vi.fn(() => 1)
    const w = createStartupWatchdog({ timers: { setTimeout, clearTimeout: vi.fn() } })
    w.start()
    w.start()
    expect(setTimeout).toHaveBeenCalledTimes(1)
  })
})
