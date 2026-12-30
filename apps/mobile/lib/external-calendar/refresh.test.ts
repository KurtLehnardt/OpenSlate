import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTERNAL_EVENTS_KEY, POLL_INTERVAL_MS, createDuePoller, createPoller, externalEventsKey, isForegroundTransition, providerEventsKey } from './refresh'

describe('refresh policy (R7)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('polls every five minutes while started (R7.2)', () => {
    expect(POLL_INTERVAL_MS).toBe(5 * 60 * 1000)
    const tick = vi.fn()
    const poller = createPoller(tick)
    poller.start()
    vi.advanceTimersByTime(POLL_INTERVAL_MS - 1)
    expect(tick).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(POLL_INTERVAL_MS * 2)
    expect(tick).toHaveBeenCalledTimes(3)
  })

  it('a due poll leaves out what somebody else has read in the meantime, and reads when nobody has', () => {
    vi.setSystemTime(0)
    let readAt = 0
    const read = vi.fn(() => void (readAt = Date.now()))
    const poller = createDuePoller({ read, readAt: () => readAt })
    poller.start()
    poller.start()
    expect(vi.getTimerCount()).toBe(1)
    // Another screen polls the same range for an hour, in any phase.
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(POLL_INTERVAL_MS)
      readAt = Date.now()
    }
    expect(read).not.toHaveBeenCalled()
    // It stops: from now on this one reads.
    vi.advanceTimersByTime(60 * 60_000)
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(11)
    expect(read.mock.calls.length).toBeLessThanOrEqual(12)
    poller.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops polling when the screen is not visible', () => {
    const tick = vi.fn()
    const poller = createPoller(tick)
    poller.start()
    poller.stop()
    vi.advanceTimersByTime(POLL_INTERVAL_MS * 3)
    expect(tick).not.toHaveBeenCalled()
    expect(poller.running).toBe(false)
  })

  it('starting twice does not double the polling', () => {
    const tick = vi.fn()
    const poller = createPoller(tick)
    poller.start()
    poller.start()
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('refreshes when the app comes back to the foreground, and only then (R7.1)', () => {
    expect(isForegroundTransition('background', 'active')).toBe(true)
    expect(isForegroundTransition('inactive', 'active')).toBe(true)
    expect(isForegroundTransition('active', 'active')).toBe(false)
    expect(isForegroundTransition('active', 'background')).toBe(false)
  })

  it('keys the query by the visible range, so a new range refreshes (R7.1)', () => {
    const a = externalEventsKey({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') })
    const b = externalEventsKey({ start: new Date('2026-12-08T00:00:00Z'), end: new Date('2026-12-15T00:00:00Z') })
    expect(a[0]).toBe(EXTERNAL_EVENTS_KEY)
    expect(a).not.toEqual(b)
  })
})

describe('provider query keys', () => {
  it('sit under the range key, so refetching the range refetches every provider', () => {
    const range = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') }
    const prefix = externalEventsKey(range)
    expect(providerEventsKey(range, 'device').slice(0, prefix.length)).toEqual(prefix)
    expect(providerEventsKey(range, 'device')).not.toEqual(providerEventsKey(range, 'ics'))
  })
})
