import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedOffer } from './inbox'
import { ASK_AGAIN_MS, startSharedItems } from './triggers'

const offer = (id: string): SharedOffer => ({ id, content: { kind: 'text', text: id } })

let queue: string[]
let free: boolean
/** The import screen in front has stopped. */
let idle: boolean
let state: string
let shown: string[]
let wakes: number
let looks: number
let reads: number
let listeners: Set<(state: string) => void>
/** The screensaver is up: what it holds back. */
let held: (() => void)[] | null
let end: () => void

const start = () =>
  (end = startSharedItems({
    waits: async () => (looks++, queue.length > 0),
    next: async () => (reads++, queue.length > 0 ? offer(queue[0]) : null),
    place: () => (free ? 'open' : idle ? 'replace' : 'wait'),
    wake: () => void wakes++,
    present: (open) => (held ? void held.push(open) : open()),
    // The screen takes it and is then in the way of the next one.
    show: ({ id }) => {
      shown.push(id)
      queue = queue.filter((other) => other !== id)
      free = false
    },
    app: { state: () => state, subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) },
  }))
const go = async (next: string) => {
  state = next
  for (const listener of [...listeners]) listener(next)
  await vi.advanceTimersByTimeAsync(0)
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  queue = []
  free = true
  idle = false
  state = 'active'
  shown = []
  wakes = looks = reads = 0
  listeners = new Set()
  held = null
})
afterEach(() => {
  end()
  expect(listeners.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

describe('looking for shared items', () => {
  it('without one: one look at the start and at each return, and no timer', async () => {
    start()
    await pass(0)
    expect([looks, reads, wakes, vi.getTimerCount()]).toEqual([1, 0, 0, 0])
    await go('inactive')
    await go('background')
    await go('active')
    expect([looks, reads, wakes, vi.getTimerCount()]).toEqual([2, 0, 0, 0])
  })

  it('shows one at the start and at the return', async () => {
    queue = ['a']
    start()
    await pass(0)
    expect(shown).toEqual(['a'])
    expect(wakes).toBe(1)
    free = true
    await go('background')
    queue = ['b']
    await go('active')
    expect(shown).toEqual(['a', 'b'])
  })

  it('does nothing while the app starts in the background', async () => {
    queue = ['a']
    state = 'background'
    start()
    await pass(10 * ASK_AGAIN_MS)
    expect(looks).toBe(0)
    await go('active')
    expect(shown).toEqual(['a'])
  })

  it('waits until nothing is in the way, and reads nothing meanwhile', async () => {
    queue = ['a']
    free = false
    start()
    await pass(20 * ASK_AGAIN_MS)
    expect([looks, reads]).toEqual([1, 0])
    free = true
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
  })

  it('shows several one after the other, each when the one before is done, and then stops', async () => {
    queue = ['a', 'b']
    start()
    await pass(5 * ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
    free = true
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a', 'b'])
    free = true
    await pass(ASK_AGAIN_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an import that stopped gives way to what is shared after it, and not to what was waiting behind it', async () => {
    queue = ['a', 'b']
    start()
    await pass(0)
    idle = true
    await pass(10 * ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
    await go('background')
    queue.push('c')
    await go('active')
    expect(shown).toEqual(['a', 'b'])
    await pass(10 * ASK_AGAIN_MS)
    expect(shown).toEqual(['a', 'b'])
  })

  it('asks the screensaver once, and shows nothing when something has opened meanwhile', async () => {
    queue = ['a']
    held = []
    start()
    await pass(10 * ASK_AGAIN_MS)
    expect(held).toHaveLength(1)
    free = false
    held[0]()
    expect(shown).toEqual([])
    held = null
    free = true
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
  })

  it('a request from before the app was left shows nothing later', async () => {
    queue = ['a']
    held = []
    start()
    await pass(0)
    const [old] = held
    await go('background')
    held = null
    await go('active')
    expect(shown).toEqual(['a'])
    free = true
    old()
    expect(shown).toEqual(['a'])
  })

  it('leaves no timer behind in the background', async () => {
    queue = ['a']
    free = false
    start()
    await pass(0)
    expect(vi.getTimerCount()).toBe(1)
    await go('inactive')
    expect(vi.getTimerCount()).toBe(0)
  })
})
