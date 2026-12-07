import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  createIdleTimer,
  bindIdleActivity,
  resolveIdleTimeoutMs,
  minutesToMs,
  msToMinutes,
  isScreensaverDebugEnabled,
  IDLE_ACTIVITY_EVENTS,
  IDLE_TIMEOUT_OPTIONS,
  DEFAULT_IDLE_TIMEOUT_MS,
  MIN_IDLE_TIMEOUT_MS,
} from '@/lib/screensaver-idle'

const MINUTE = 60_000

/**
 * Fake timers also fake Date.now, so `vi.advanceTimersByTime` moves the clock
 * and runs the check interval together, like a healthy foreground page.
 * `vi.setSystemTime` moves the clock WITHOUT running intervals, which is what
 * a suspended iPad Safari tab looks like when it wakes up.
 */
function setup(timeoutMs: number | null = MINUTE) {
  const onIdle = vi.fn()
  const onActive = vi.fn()
  const timer = createIdleTimer({ timeoutMs, onIdle, onActive })
  timer.start()
  return { timer, onIdle, onActive }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createIdleTimer -- starting', () => {
  it('goes idle after the timeout with no events', () => {
    const { timer, onIdle } = setup()
    vi.advanceTimersByTime(MINUTE - 1000)
    expect(onIdle).not.toHaveBeenCalled()
    expect(timer.isIdle()).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(onIdle).toHaveBeenCalledTimes(1)
    expect(timer.isIdle()).toBe(true)
  })

  it('fires onIdle once, not on every check while idle', () => {
    const { onIdle } = setup()
    vi.advanceTimersByTime(MINUTE * 5)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('uses an injected clock', () => {
    let t = 0
    const onIdle = vi.fn()
    const timer = createIdleTimer({ timeoutMs: 1000, now: () => t, onIdle })
    t = 999
    timer.check()
    expect(onIdle).not.toHaveBeenCalled()
    t = 1000
    timer.check()
    expect(onIdle).toHaveBeenCalledTimes(1)
  })
})

describe('createIdleTimer -- activity', () => {
  it('activity restarts the countdown', () => {
    const { timer, onIdle } = setup()
    vi.advanceTimersByTime(MINUTE - 2000)
    timer.activity()
    vi.advanceTimersByTime(MINUTE - 2000)
    expect(onIdle).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('activity while idle dismisses and fires onActive once', () => {
    const { timer, onActive } = setup()
    vi.advanceTimersByTime(MINUTE)
    expect(timer.isIdle()).toBe(true)
    timer.activity()
    expect(timer.isIdle()).toBe(false)
    expect(onActive).toHaveBeenCalledTimes(1)
    timer.activity()
    expect(onActive).toHaveBeenCalledTimes(1)
  })

  it('can go idle again after being dismissed', () => {
    const { timer, onIdle } = setup()
    vi.advanceTimersByTime(MINUTE)
    timer.activity()
    vi.advanceTimersByTime(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(2)
  })
})

describe('createIdleTimer -- survives re-renders / settings changes', () => {
  it('changing the timeout keeps elapsed idle time', () => {
    const { timer, onIdle } = setup(5 * MINUTE)
    vi.advanceTimersByTime(2 * MINUTE)
    // A re-render hands over a new timeout: must NOT restart from zero.
    timer.setTimeoutMs(3 * MINUTE)
    vi.advanceTimersByTime(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('setting the same timeout repeatedly does not postpone idle', () => {
    const { timer, onIdle } = setup()
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(5000)
      timer.setTimeoutMs(MINUTE)
    }
    vi.advanceTimersByTime(10_000)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('shortening the timeout below the elapsed time goes idle immediately', () => {
    const { timer, onIdle } = setup(10 * MINUTE)
    vi.advanceTimersByTime(2 * MINUTE)
    timer.setTimeoutMs(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('start() restarts the interval instead of stacking a second one', () => {
    const { timer, onIdle } = setup()
    timer.start()
    timer.start()
    vi.advanceTimersByTime(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('stop() clears the interval', () => {
    const { timer, onIdle } = setup()
    timer.stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(MINUTE * 2)
    expect(onIdle).not.toHaveBeenCalled()
  })
})

describe('createIdleTimer -- disabled and invalid timeouts', () => {
  it.each([null, 0, -1, NaN, Infinity])('never goes idle for %s', (value) => {
    const { timer, onIdle } = setup(value as number | null)
    vi.advanceTimersByTime(24 * 60 * MINUTE)
    expect(onIdle).not.toHaveBeenCalled()
    expect(timer.isIdle()).toBe(false)
    expect(timer.msUntilIdle()).toBeNull()
    expect(timer.secondsUntilIdle()).toBeNull()
  })

  it('disabling while idle takes the screensaver down', () => {
    const { timer, onActive } = setup()
    vi.advanceTimersByTime(MINUTE)
    expect(timer.isIdle()).toBe(true)
    timer.setTimeoutMs(null)
    expect(timer.isIdle()).toBe(false)
    expect(onActive).toHaveBeenCalledTimes(1)
  })

  it('enabling after being disabled starts counting from the last activity', () => {
    const { timer, onIdle } = setup(null)
    vi.advanceTimersByTime(10 * MINUTE)
    timer.setTimeoutMs(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })
})

describe('createIdleTimer -- background tabs and suspended timers', () => {
  it('goes idle on the next check after a long suspension, with no interval ticks', () => {
    const { timer, onIdle } = setup()
    // Tab suspended: wall clock advances 20 minutes, no interval callback ran.
    vi.setSystemTime(new Date('2026-01-01T12:20:00Z'))
    expect(onIdle).not.toHaveBeenCalled()
    timer.check() // what the visibilitychange handler calls
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('a throttled (coarse) interval still starts the screensaver', () => {
    const onIdle = vi.fn()
    const timer = createIdleTimer({ timeoutMs: MINUTE, onIdle, checkIntervalMs: 30_000 })
    timer.start()
    vi.advanceTimersByTime(MINUTE + 29_000)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('a backwards clock step counts as activity instead of stalling', () => {
    const { timer, onIdle } = setup()
    vi.advanceTimersByTime(30_000)
    vi.setSystemTime(new Date('2026-01-01T11:00:00Z'))
    timer.check()
    expect(onIdle).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MINUTE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })
})

describe('createIdleTimer -- debug countdown', () => {
  it('reports seconds until idle, rounded up, and 0 when idle', () => {
    const { timer } = setup()
    expect(timer.secondsUntilIdle()).toBe(60)
    vi.advanceTimersByTime(10_500)
    expect(timer.secondsUntilIdle()).toBe(50)
    vi.advanceTimersByTime(MINUTE)
    expect(timer.secondsUntilIdle()).toBe(0)
  })
})

describe('bindIdleActivity', () => {
  function bind() {
    const target = new EventTarget()
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    const { timer, onIdle, onActive } = setup()
    const unbind = bindIdleActivity(timer, { target, document: doc })
    const fire = (type: string, props: object = {}) =>
      target.dispatchEvent(Object.assign(new Event(type), props))
    return { target, doc, timer, onIdle, onActive, unbind, fire }
  }

  it.each(IDLE_ACTIVITY_EVENTS)('%s resets the countdown', (type) => {
    const { fire, onIdle } = bind()
    vi.advanceTimersByTime(MINUTE - 5000)
    // Distinct coordinates each time so move events are not filtered as synthetic.
    fire(type, { screenX: 10, screenY: 20 })
    vi.advanceTimersByTime(MINUTE - 5000)
    expect(onIdle).not.toHaveBeenCalled()
  })

  it('any listed event dismisses an active screensaver', () => {
    for (const type of IDLE_ACTIVITY_EVENTS) {
      const { fire, onIdle, onActive, timer } = bind()
      vi.advanceTimersByTime(MINUTE)
      expect(onIdle).toHaveBeenCalled()
      fire(type, { screenX: 1, screenY: 2 })
      expect(timer.isIdle()).toBe(false)
      expect(onActive).toHaveBeenCalledTimes(1)
      timer.stop()
    }
  })

  it('ignores a mousemove that reports the same coordinates (synthetic)', () => {
    const { fire, timer, onActive } = bind()
    fire('mousemove', { screenX: 5, screenY: 5 })
    vi.advanceTimersByTime(MINUTE)
    expect(timer.isIdle()).toBe(true)
    fire('mousemove', { screenX: 5, screenY: 5 }) // content moved under cursor
    expect(timer.isIdle()).toBe(true)
    expect(onActive).not.toHaveBeenCalled()
    fire('mousemove', { screenX: 6, screenY: 5 }) // real movement
    expect(timer.isIdle()).toBe(false)
  })

  it('touch events are never filtered even without coordinates', () => {
    const { fire, timer } = bind()
    vi.advanceTimersByTime(MINUTE)
    fire('touchstart')
    expect(timer.isIdle()).toBe(false)
  })

  it('checks idleness when the page becomes visible again', () => {
    const { doc, timer, onIdle } = bind()
    timer.stop() // interval suspended along with the tab
    vi.setSystemTime(new Date('2026-01-01T12:30:00Z'))
    expect(onIdle).not.toHaveBeenCalled()
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('does not check while the page is hidden', () => {
    const { doc, timer, onIdle } = bind()
    timer.stop()
    vi.setSystemTime(new Date('2026-01-01T12:30:00Z'))
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(onIdle).not.toHaveBeenCalled()
  })

  it('checks on pageshow and focus', () => {
    for (const type of ['pageshow', 'focus']) {
      const { target, timer, onIdle } = bind()
      timer.stop()
      vi.setSystemTime(new Date(Date.now() + 30 * MINUTE))
      target.dispatchEvent(new Event(type))
      expect(onIdle).toHaveBeenCalledTimes(1)
    }
  })

  it('unbind removes every listener', () => {
    const { fire, unbind, timer } = bind()
    unbind()
    vi.advanceTimersByTime(MINUTE)
    expect(timer.isIdle()).toBe(true)
    fire('touchstart')
    expect(timer.isIdle()).toBe(true)
  })
})

describe('resolveIdleTimeoutMs', () => {
  it('passes through valid millisecond values', () => {
    expect(resolveIdleTimeoutMs(60_000)).toBe(60_000)
    expect(resolveIdleTimeoutMs(1_800_000)).toBe(1_800_000)
  })

  it('treats 0 and negatives as disabled', () => {
    expect(resolveIdleTimeoutMs(0)).toBeNull()
    expect(resolveIdleTimeoutMs(-5)).toBeNull()
  })

  it.each([undefined, null, NaN, Infinity, '60000', {}, []])(
    'falls back to the default for malformed %s',
    (value) => {
      expect(resolveIdleTimeoutMs(value)).toBe(DEFAULT_IDLE_TIMEOUT_MS)
    }
  )

  it('floors absurdly small values', () => {
    expect(resolveIdleTimeoutMs(1)).toBe(MIN_IDLE_TIMEOUT_MS)
  })
})

describe('unit conversion', () => {
  it('converts minutes <-> milliseconds', () => {
    expect(minutesToMs(1)).toBe(60_000)
    expect(minutesToMs(0.5)).toBe(30_000)
    expect(msToMinutes(300_000)).toBe(5)
  })

  it('every option is stored in milliseconds and 0 means Never', () => {
    expect(IDLE_TIMEOUT_OPTIONS.map((o) => o.value)).toEqual([
      60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 0,
    ])
    expect(IDLE_TIMEOUT_OPTIONS.find((o) => o.value === 0)?.label).toBe('Never')
    expect(IDLE_TIMEOUT_OPTIONS.find((o) => o.value === 60_000)?.label).toBe('1 min')
  })

  it('the default timeout is one of the offered options', () => {
    expect(IDLE_TIMEOUT_OPTIONS.some((o) => o.value === DEFAULT_IDLE_TIMEOUT_MS)).toBe(true)
  })
})

describe('isScreensaverDebugEnabled', () => {
  it('is on in development', () => {
    expect(isScreensaverDebugEnabled('', 'development')).toBe(true)
  })
  it('is on in production only with ?debugScreensaver=1', () => {
    expect(isScreensaverDebugEnabled('', 'production')).toBe(false)
    expect(isScreensaverDebugEnabled('?debugScreensaver=1', 'production')).toBe(true)
    expect(isScreensaverDebugEnabled('?a=b&debugScreensaver=1', 'production')).toBe(true)
    expect(isScreensaverDebugEnabled('?debugScreensaver=0', 'production')).toBe(false)
  })
})

describe('tap shield', () => {
  it('is active only inside the window after it was armed', async () => {
    const { isTapShieldActive, TAP_SHIELD_MS } = await import('@/lib/screensaver-idle')
    expect(TAP_SHIELD_MS).toBe(400)
    expect(isTapShieldActive(0, 1000)).toBe(false)
    expect(isTapShieldActive(1400, 1000)).toBe(true)
    expect(isTapShieldActive(1400, 1399)).toBe(true)
    expect(isTapShieldActive(1400, 1400)).toBe(false)
  })
})
