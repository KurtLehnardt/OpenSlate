import { describe, expect, it } from 'vitest'
import { createSendGuard } from './send-guard'
import { IDLE, beginConfirm, canAdd } from './send-state'

describe('the app wide send guard', () => {
  it('lets one send start, and refuses a second while the first is in flight, even from a new screen', () => {
    const g = createSendGuard()
    expect(g.begin()).toBe(true)
    // The screen was left and opened again: its own phase is idle, but the guard still says in flight.
    expect(g.state()).toBe('in_flight')
    expect(beginConfirm(IDLE, 1, false, g.state()).proceed).toBe(false)
    expect(canAdd(IDLE, 1, false, g.state())).toBe(false)
    expect(g.begin()).toBe(false)
  })
  it('is freed when the PUT settles with an answer, whether or not the screen is still open', () => {
    const g = createSendGuard()
    g.begin()
    g.settle('rejected')
    expect(g.state()).toBe('free')
    expect(beginConfirm(IDLE, 1, false, g.state()).proceed).toBe(true)
    g.begin()
    g.settle('added')
    expect(g.state()).toBe('free')
  })
  it('stays taken after an unknown outcome until the user acknowledges', () => {
    const g = createSendGuard()
    g.begin()
    g.settle('uncertain')
    expect(g.state()).toBe('unsure')
    expect(g.begin()).toBe(false)
    expect(canAdd(IDLE, 1, false, g.state())).toBe(false)
    g.acknowledge()
    expect(g.state()).toBe('free')
    expect(g.begin()).toBe(true)
  })
  it('acknowledge and settle do nothing out of turn, and subscribers hear each change', () => {
    const g = createSendGuard()
    const seen: string[] = []
    const off = g.subscribe((s) => seen.push(s))
    g.acknowledge()
    g.settle('uncertain')
    expect(g.state()).toBe('free')
    g.begin()
    g.settle('uncertain')
    g.acknowledge()
    off()
    g.begin()
    expect(seen).toEqual(['in_flight', 'unsure', 'free'])
  })
})
