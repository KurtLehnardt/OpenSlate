import { afterEach, describe, expect, it, vi } from 'vitest'
import { mark, resetTraceForTests, traceEntries } from './trace'
import { type AppStateLike, createStartupWatchdog, STARTUP_TIMEOUT_MS } from './watchdog'

afterEach(() => {
  resetTraceForTests()
  vi.useRealTimers()
})

function fakeAppState(initial = 'active') {
  let listener: ((s: string) => void) | null = null
  const appState: AppStateLike = {
    currentState: initial,
    addEventListener: (_type, l) => {
      listener = l
      return { remove: () => (listener = null) }
    },
  }
  return { appState, change: (s: string) => listener?.(s), listening: () => listener !== null }
}

describe('startup watchdog', () => {
  it('fires 20 s after the last startup step when the first screen never comes, naming that step', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const w = createStartupWatchdog({ onTimeout })
    const seen: string[] = []
    w.subscribe(() => seen.push(w.state()))
    w.start()
    mark('theme:load')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
    expect(w.state()).toBe('waiting')
    vi.advanceTimersByTime(1)
    expect(STARTUP_TIMEOUT_MS).toBe(20_000)
    expect(w.state()).toBe('timed-out')
    expect(w.stuckAt()).toBe('theme:load')
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['timed-out'])
    expect(traceEntries().at(-1)).toMatchObject({ step: 'watchdog:timeout', detail: 'stuck at theme:load' })
  })

  it('measures a stall, not the total time: every step re-arms the timer, errors do not', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog()
    w.start()
    for (const step of ['db:open', 'db:secure-reset', 'theme:loaded']) {
      vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
      mark(step)
    }
    expect(w.state()).toBe('waiting')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
    mark('js-error', 'Error: boom')
    mark('household:load:error', 'Error: boom')
    vi.advanceTimersByTime(1)
    expect(w.state()).toBe('timed-out')
    // An error mark is not progress: the stuck step is the last real one.
    expect(w.stuckAt()).toBe('theme:loaded')
  })

  it('shows "Updating your data" instead of a timeout while a long migration step runs, and keeps it across steps', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const w = createStartupWatchdog({ onTimeout })
    w.start()
    mark('db:migrate:v8')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 3)
    expect(w.state()).toBe('updating')
    expect(w.stuckAt()).toBe('db:migrate:v8')
    expect(onTimeout).toHaveBeenCalledTimes(1)
    mark('db:migrate:v9')
    expect(w.state()).toBe('updating')
    mark('db:compact')
    expect(w.state()).toBe('updating')
    mark('db:ready')
    expect(w.state()).toBe('waiting')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
    expect(w.stuckAt()).toBe('db:ready')
    // The splash was hidden once already.
    expect(onTimeout).toHaveBeenCalledTimes(1)
    const steps = traceEntries().map((e) => e.step)
    expect(steps.filter((s) => s === 'watchdog:updating')).toHaveLength(1)
    expect(steps.filter((s) => s === 'watchdog:timeout')).toHaveLength(1)
  })

  it('clears the error screen when startup moves on after the timeout', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog()
    w.start()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
    mark('theme:loaded')
    expect(w.state()).toBe('waiting')
    w.reachedFirstScreen()
    expect(w.state()).toBe('ready')
  })

  it('never fires once the first screen is reached, and stops listening to marks', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const onFirstScreen = vi.fn()
    const { appState, listening } = fakeAppState()
    const w = createStartupWatchdog({ onTimeout, onFirstScreen, appState: () => appState })
    w.start()
    w.reachedFirstScreen()
    expect(onFirstScreen).toHaveBeenCalledTimes(1)
    expect(listening()).toBe(false)
    mark('js-error', 'later')
    mark('db:migrate:v9')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 2)
    expect(w.state()).toBe('ready')
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('does not count time in the background', () => {
    vi.useFakeTimers()
    const { appState, change } = fakeAppState()
    const w = createStartupWatchdog({ appState: () => appState })
    w.start()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1000)
    change('background')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 10)
    expect(w.state()).toBe('waiting')
    change('active')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
    expect(w.state()).toBe('waiting')
    vi.advanceTimersByTime(1)
    expect(w.state()).toBe('timed-out')
  })

  it('waits for the app to come to the foreground when it was launched in the background', () => {
    vi.useFakeTimers()
    const { appState, change } = fakeAppState('background')
    const w = createStartupWatchdog({ appState: () => appState })
    w.start()
    mark('db:open')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 5)
    expect(w.state()).toBe('waiting')
    change('active')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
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

  it('starts once however often start() is called', () => {
    const setTimeout = vi.fn(() => 1)
    const w = createStartupWatchdog({ timers: { setTimeout, clearTimeout: vi.fn() } })
    w.start()
    w.start()
    expect(setTimeout).toHaveBeenCalledTimes(1)
  })

  it('keeps "Updating" after a background round trip during a long migration (the watchdog\'s own mark is not progress)', () => {
    vi.useFakeTimers()
    const { appState, change } = fakeAppState()
    const w = createStartupWatchdog({ appState: () => appState })
    w.start()
    mark('db:migrate:v8')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('updating')
    expect(traceEntries().at(-1)?.step).toBe('watchdog:updating')
    change('background')
    change('active')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('updating')
    expect(w.stuckAt()).toBe('db:migrate:v8')
  })

  it('keeps "Updating" when an unhandled rejection came in during the migration', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog()
    w.start()
    mark('db:migrate:v8')
    vi.advanceTimersByTime(5_000)
    mark('unhandled-rejection', 'Error: boom')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('updating')
    expect(w.stuckAt()).toBe('db:migrate:v8')
  })

  it('names the last real step, not a later error, when it times out', () => {
    vi.useFakeTimers()
    const w = createStartupWatchdog()
    w.start()
    mark('theme:load')
    mark('household:load:error', 'x')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('timed-out')
    expect(w.stuckAt()).toBe('theme:load')
  })

  it('takes a long step that was marked before start() as progress', () => {
    vi.useFakeTimers()
    mark('db:migrate:v8')
    const w = createStartupWatchdog()
    w.start()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS)
    expect(w.state()).toBe('updating')
  })

  it('stop() disarms the timer and the state never becomes timed-out afterwards', () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const { appState, change, listening } = fakeAppState()
    const w = createStartupWatchdog({ onTimeout, appState: () => appState })
    w.start()
    mark('theme:load')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS - 1)
    w.stop()
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 3)
    expect(w.state()).toBe('waiting')
    mark('db:open')
    change('background')
    change('active')
    vi.advanceTimersByTime(STARTUP_TIMEOUT_MS * 3)
    expect(w.state()).toBe('waiting')
    expect(onTimeout).not.toHaveBeenCalled()
    expect(listening()).toBe(false)
  })
})
