import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedOffer } from './inbox'
import type { SharedPlace } from './places'
import { ASK_AGAIN_MS, startSharedItems, type SharedItemLoop } from './triggers'

const offer = (id: string): SharedOffer => ({ id, content: { kind: 'text', text: id } })
const OPEN: SharedPlace = { may: 'open', replace: false }
const ASK: SharedPlace = { may: 'ask', replace: false }
const WAIT: SharedPlace = { may: 'wait', replace: false }
/** The import screen in front has stopped. */
const STOPPED: SharedPlace = { may: 'open', replace: true }

let queue: string[]
let place: SharedPlace
let state: string
let shown: string[]
/** What the notice said, one after the other. */
let notices: number[]
let wakes: number
let looks: number
let reads: number
let listeners: Set<(state: string) => void>
/** The screensaver is up: what it holds back. */
let held: (() => void)[] | null
let loop: SharedItemLoop

const start = () =>
  (loop = startSharedItems({
    count: async () => (looks++, queue.length),
    next: async () => (reads++, queue.length > 0 ? offer(queue[0]) : null),
    place: () => place,
    wake: () => void wakes++,
    present: (open) => (held ? void held.push(open) : open()),
    // The screen takes it and is then in the way of the next one.
    show: ({ id }) => {
      shown.push(id)
      queue = queue.filter((other) => other !== id)
      place = WAIT
    },
    notice: (count) => void notices.push(count),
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
  place = OPEN
  state = 'active'
  shown = []
  notices = []
  wakes = looks = reads = 0
  listeners = new Set()
  held = null
})
afterEach(() => {
  loop.end()
  expect(listeners.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

describe('looking for shared items', () => {
  it('without one: one look at the start and at each return, no timer and no notice', async () => {
    place = ASK
    start()
    await pass(0)
    expect([looks, reads, wakes, vi.getTimerCount()]).toEqual([1, 0, 0, 0])
    await go('inactive')
    await go('background')
    await go('active')
    expect([looks, reads, wakes, vi.getTimerCount()]).toEqual([2, 0, 0, 0])
    expect(notices).toEqual([])
  })

  it('shows one at the start and at the return', async () => {
    queue = ['a']
    start()
    await pass(0)
    expect(shown).toEqual(['a'])
    expect(wakes).toBe(1)
    place = OPEN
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
    place = WAIT
    start()
    await pass(20 * ASK_AGAIN_MS)
    expect([looks, reads, notices]).toEqual([1, 0, []])
    place = OPEN
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
  })

  it('shows several one after the other, each when the one before is done, and then stops', async () => {
    queue = ['a', 'b']
    start()
    await pass(5 * ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
    place = OPEN
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a', 'b'])
    place = OPEN
    await pass(ASK_AGAIN_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an import that stopped gives way to what is shared after it. What was waiting behind it asks first', async () => {
    queue = ['a', 'b']
    start()
    await pass(0)
    place = STOPPED
    await pass(10 * ASK_AGAIN_MS)
    expect([shown, notices]).toEqual([['a'], [1]])
    await go('background')
    queue.push('c')
    await go('active')
    expect(shown).toEqual(['a', 'b'])
    place = STOPPED
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a', 'b'])
    loop.open()
    await pass(0)
    expect(shown).toEqual(['a', 'b', 'c'])
  })

  it('asks the screensaver once, and shows nothing when something has opened meanwhile', async () => {
    queue = ['a']
    held = []
    start()
    await pass(10 * ASK_AGAIN_MS)
    expect(held).toHaveLength(1)
    place = WAIT
    held[0]()
    expect(shown).toEqual([])
    held = null
    place = OPEN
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
    place = OPEN
    old()
    expect(shown).toEqual(['a'])
  })

  it('leaves no timer behind in the background', async () => {
    queue = ['a']
    place = WAIT
    start()
    await pass(0)
    expect(vi.getTimerCount()).toBe(1)
    await go('inactive')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the notice', () => {
  beforeEach(async () => {
    queue = ['a', 'b']
    place = ASK
    start()
    await pass(0)
  })

  it('says how many wait, and nothing opens by itself', async () => {
    await pass(20 * ASK_AGAIN_MS)
    expect([notices, shown, looks, reads]).toEqual([[2], [], 2, 0])
  })

  it('a tap opens the first one, and a second tap nothing more', async () => {
    loop.open()
    loop.open()
    await pass(0)
    expect([notices, shown]).toEqual([[2, 0], ['a']])
    place = ASK
    await pass(ASK_AGAIN_MS)
    expect(notices).toEqual([2, 0, 1])
  })

  it('goes when the item can open by itself', async () => {
    place = OPEN
    await pass(ASK_AGAIN_MS)
    expect([notices, shown]).toEqual([[2, 0], ['a']])
  })

  it('goes at once when it would be in the way, and a tap that comes too late opens nothing', async () => {
    loop.moved()
    expect(notices).toEqual([2])
    place = WAIT
    loop.open()
    await pass(0)
    expect([notices, shown]).toEqual([[2, 0], []])
    place = ASK
    await pass(ASK_AGAIN_MS)
    place = WAIT
    loop.moved()
    expect(notices).toEqual([2, 0, 2, 0])
  })

  it('stays away after Dismiss until the next return, and the item still opens when it can', async () => {
    loop.dismiss()
    await pass(10 * ASK_AGAIN_MS)
    expect(notices).toEqual([2, 0])
    await go('background')
    await go('active')
    expect(notices).toEqual([2, 0, 2])
    loop.dismiss()
    place = OPEN
    await pass(ASK_AGAIN_MS)
    expect(shown).toEqual(['a'])
  })

  it('is gone while the app is in the background', async () => {
    await go('background')
    expect(notices).toEqual([2, 0])
  })
})
