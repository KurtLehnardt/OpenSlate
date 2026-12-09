import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAfterDismiss, DISMISS_FALLBACK_MS } from '../after-dismiss'
import { runAfterMenuClosed } from './menu-flow'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('runAfterMenuClosed', () => {
  it('closes the menu first and does not run the action until the modal is dismissed', () => {
    const order: string[] = []
    const after = createAfterDismiss()
    runAfterMenuClosed(after, () => order.push('close'), () => order.push('action'))
    expect(order).toEqual(['close'])
    after.dismissed()
    expect(order).toEqual(['close', 'action'])
  })

  it('runs the action once even if onDismiss fires again or the fallback timer follows', () => {
    const action = vi.fn()
    const after = createAfterDismiss()
    runAfterMenuClosed(after, () => {}, action)
    after.dismissed()
    after.dismissed()
    vi.advanceTimersByTime(DISMISS_FALLBACK_MS * 2)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('falls back to the timer when onDismiss never fires (Android)', () => {
    const action = vi.fn()
    runAfterMenuClosed(createAfterDismiss(), () => {}, action)
    vi.advanceTimersByTime(DISMISS_FALLBACK_MS - 1)
    expect(action).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('never runs the action after the screen unmounts', () => {
    const action = vi.fn()
    const after = createAfterDismiss()
    runAfterMenuClosed(after, () => {}, action)
    after.cancel()
    after.dismissed()
    vi.advanceTimersByTime(DISMISS_FALLBACK_MS * 2)
    expect(action).not.toHaveBeenCalled()
  })

  it('keeps only the latest choice', () => {
    const first = vi.fn()
    const second = vi.fn()
    const after = createAfterDismiss()
    runAfterMenuClosed(after, () => {}, first)
    runAfterMenuClosed(after, () => {}, second)
    after.dismissed()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
