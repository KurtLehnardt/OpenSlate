import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { affectsNotifications, createDebouncer } from './debounce'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createDebouncer', () => {
  it('runs once, 1s after the last trigger', () => {
    const fn = vi.fn()
    const d = createDebouncer(fn, 1000)
    d.trigger()
    vi.advanceTimersByTime(600)
    d.trigger()
    vi.advanceTimersByTime(600)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5000)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('cancel drops a pending run', () => {
    const fn = vi.fn()
    const d = createDebouncer(fn, 1000)
    d.trigger()
    d.cancel()
    vi.advanceTimersByTime(2000)
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('affectsNotifications', () => {
  it('reacts to events, tasks, prefs, household and emitAll only', () => {
    for (const t of ['events', 'tasks', 'task_completions', 'notification_prefs', 'households', '*']) expect(affectsNotifications(t)).toBe(true)
    for (const t of ['lists', 'meals', 'kv', 'change_log']) expect(affectsNotifications(t)).toBe(false)
  })
})
