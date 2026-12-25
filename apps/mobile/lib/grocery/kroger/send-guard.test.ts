import { describe, expect, it } from 'vitest'
import { createSendGuard } from './send-guard'
import { IDLE, beginConfirm, canAdd, type SendPhase } from './send-state'

const rejected: SendPhase = { kind: 'rejected', message: 'm', oneByOne: false }
const added: SendPhase = { kind: 'added', count: 1 }
const uncertain: SendPhase = { kind: 'uncertain' }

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
    g.settle(rejected)
    expect(g.state()).toBe('free')
    expect(beginConfirm(IDLE, 1, false, g.state()).proceed).toBe(true)
    g.begin()
    g.settle(added)
    expect(g.state()).toBe('free')
  })
  it('stays taken after an unknown outcome until the user acknowledges', () => {
    const g = createSendGuard()
    g.begin()
    g.settle(uncertain)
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
    g.settle(uncertain)
    expect(g.state()).toBe('free')
    g.begin()
    g.settle(uncertain)
    g.acknowledge()
    off()
    g.begin()
    expect(seen).toEqual(['in_flight', 'unsure', 'free'])
  })

  it.each<[string, SendPhase]>([
    ['a partly added send', { kind: 'rejected', message: 'm', oneByOne: false, confirmed: 2, total: 3 }],
    ['a stopped send', { kind: 'partly', confirmed: 0, total: 3, stopped: { refused: 0, unsent: 2 } }],
  ])('stays taken after %s, and keeps how it ended until the check', (_name, result) => {
    const g = createSendGuard()
    g.begin()
    expect(g.result()).toBeNull()
    g.settle(result)
    expect(g.state()).toBe('unsure')
    expect(g.begin()).toBe(false)
    expect(g.result()).toBe(result)
    g.acknowledge()
    expect(g.result()).toBeNull()
    expect(g.state()).toBe('free')
  })
  it('keeps the result of a send that freed it, until the next one starts', () => {
    const g = createSendGuard()
    g.begin()
    g.settle(added)
    expect(g.result()).toBe(added)
    g.begin()
    expect(g.result()).toBeNull()
  })

  it('can be held after a send ended, and remembers which list it was for', () => {
    const g = createSendGuard()
    g.begin('one')
    expect(g.list()).toBe('one')
    g.hold(uncertain, 'two') // a send is in flight: nothing to change
    expect([g.state(), g.list(), g.result()]).toEqual(['in_flight', 'one', null])
    g.settle(added)
    expect(g.list()).toBe('one')
    const partly: SendPhase = { kind: 'partly', confirmed: 1, total: 2 }
    g.hold(partly, 'two')
    expect([g.state(), g.list(), g.result()]).toEqual(['unsure', 'two', partly])
    expect(g.begin('one')).toBe(false)
    g.acknowledge()
    expect(g.state()).toBe('free')
  })
})
