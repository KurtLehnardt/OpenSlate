import { afterEach, describe, expect, it, vi } from 'vitest'
import { sleepControl } from './sleep-control'

afterEach(() => sleepControl.setWakeHandler(null))

describe('sleepControl', () => {
  it('does nothing with no handler', () => {
    expect(() => sleepControl.wake()).not.toThrow()
  })
  it('calls the registered handler, and stops after it is cleared', () => {
    const wake = vi.fn()
    sleepControl.setWakeHandler(wake)
    sleepControl.wake()
    expect(wake).toHaveBeenCalledOnce()
    sleepControl.setWakeHandler(null)
    sleepControl.wake()
    expect(wake).toHaveBeenCalledOnce()
  })
})
