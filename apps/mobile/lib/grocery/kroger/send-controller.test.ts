import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import { parseProducts } from './match'
import { createSendController, type SendController, type SendControllerDeps } from './send-controller'
import { createSendGuard } from './send-guard'
import { createChoiceMemory } from './session'
import { PRODUCTS_RESPONSE } from './testing/fixtures'

const products = parseProducts(PRODUCTS_RESPONSE)
const STORE = { locationId: '01400943', name: 'Test Store' }
const ITEMS = [
  { id: 'a', text: 'milk', checked: false },
  { id: 'b', text: 'bread', checked: false },
]

function deferred<T = void>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface Harness {
  ctl: SendController
  guard: ReturnType<typeof createSendGuard>
  memory: ReturnType<typeof createChoiceMemory>
  adds: Array<{ upcs: string[]; done: ReturnType<typeof deferred<void>> }>
  searches: Array<{ term: string; signal: AbortSignal; done: ReturnType<typeof deferred<typeof products>> }>
}

/** A controller whose searches and cart adds only answer when the test says so. */
function harness(over: Partial<SendControllerDeps> = {}): Harness {
  const guard = (over.guard as Harness['guard'] | undefined) ?? createSendGuard()
  const memory = createChoiceMemory()
  const adds: Harness['adds'] = []
  const searches: Harness['searches'] = []
  const ctl = createSendController({
    guard,
    memory,
    searchProducts: (term, _loc, signal) => {
      const done = deferred<typeof products>()
      searches.push({ term, signal, done })
      signal.addEventListener('abort', () => done.reject(new KrogerHttpError('cancelled')))
      return done.promise.then((found) => ({ products: found, nextStart: null }))
    },
    addToCart: (lines) => {
      const done = deferred()
      adds.push({ upcs: lines.map((l) => l.upc), done })
      return done.promise
    },
    ...over,
  })
  ctl.loadItems(ITEMS)
  return { ctl, guard, memory, adds, searches }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Searches both items, answers them, and includes the first product of the first item. */
async function searchedAndIncluded(h: Harness) {
  const p = h.ctl.search(STORE)
  await tick()
  for (const s of h.searches) s.done.resolve(products)
  await p
  const first = h.ctl.getState().rows[0]
  h.ctl.toggle(first.itemId, first.matches[0].upc)
  expect(h.ctl.getState().rows[0].selectedUpc).not.toBeNull()
}

const noMatches = (h: Harness) => h.ctl.getState().rows.every((r) => r.matches.length === 0 && r.selectedUpc === null && r.suggestedUpc === null && r.status === 'idle')

describe('the background wipe during a send', () => {
  it('a send rejected after the app went to the background leaves the rows wiped', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    const sent = h.ctl.confirmSend()
    expect(h.ctl.getState().phase.kind).toBe('sending')

    h.ctl.background()
    expect(noMatches(h)).toBe(true)
    h.adds[0].done.reject(new KrogerHttpError('rate_limited', 429))
    await sent

    expect(noMatches(h)).toBe(true)
    expect(h.ctl.getState().phase.kind).toBe('rejected')
    expect(h.guard.state()).toBe('free')
  })

  it('stays wiped even when the list is built again after the background (the rows effect)', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.background()
    h.ctl.loadItems(ITEMS) // what the screen does when `searched` turns false
    h.adds[0].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(noMatches(h)).toBe(true)
  })

  it('an unknown outcome after the background keeps the guard and shows the warning, with rows wiped', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.background()
    h.adds[0].done.reject(new KrogerHttpError('timeout', undefined, true))
    await sent
    expect(h.ctl.getState().phase.kind).toBe('uncertain')
    expect(h.guard.state()).toBe('unsure')
    expect(noMatches(h)).toBe(true)
  })

  it('a rejected send after the background no longer offers one at a time, but keeps the message', async () => {
    const h = harness()
    // two included lines so a 400 would normally offer one at a time
    const p = h.ctl.search(STORE)
    await tick()
    for (const s of h.searches) s.done.resolve(products)
    await p
    for (const r of h.ctl.getState().rows) h.ctl.toggle(r.itemId, r.matches[0].upc)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.background()
    h.adds[0].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    const phase = h.ctl.getState().phase
    expect(phase).toMatchObject({ kind: 'rejected', oneByOne: false })
  })

  it('a send that is added empties the rows and the remembered choices', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    expect(h.memory.size).toBeGreaterThan(0)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[0].done.resolve(undefined)
    await sent
    expect(h.ctl.getState()).toMatchObject({ rows: [], phase: { kind: 'added', count: 1 } })
    expect(h.memory.size).toBe(0)
    expect(h.guard.state()).toBe('free')
  })

  it('leaving the foreground resets a rejected banner', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[0].done.reject(new KrogerHttpError('rate_limited', 429))
    await sent
    expect(h.ctl.getState().phase.kind).toBe('rejected')
    h.ctl.background()
    expect(h.ctl.getState().phase.kind).toBe('idle')
  })
})

describe('the confirmation and the background', () => {
  it('a stale Add tap on a confirmation that outlived the background starts nothing', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    h.ctl.background()
    expect(h.ctl.getState().phase.kind).toBe('idle')
    await h.ctl.confirmSend()
    expect(h.adds).toHaveLength(0)
    expect(h.guard.state()).toBe('free')
  })

  it('a double tap on the confirmed Add sends once', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const first = h.ctl.confirmSend()
    await h.ctl.confirmSend()
    expect(h.adds).toHaveLength(1)
    h.adds[0].done.resolve(undefined)
    await first
  })

  it('when the guard is taken elsewhere the confirmation returns to where the user was', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    h.guard.begin()
    await h.ctl.confirmSend()
    expect(h.ctl.getState().phase.kind).toBe('idle')
    expect(h.adds).toHaveLength(0)
  })

  it('an unexpected error from the cart call frees the guard and shows a rejection', async () => {
    const guard = createSendGuard()
    const ctl = createSendController({
      guard,
      memory: createChoiceMemory(),
      searchProducts: async () => ({ products, nextStart: null }),
      addToCart: () => {
        throw new Error('boom')
      },
    })
    ctl.loadItems(ITEMS)
    await ctl.search(STORE)
    const r = ctl.getState().rows[0]
    ctl.toggle(r.itemId, r.matches[0].upc)
    ctl.requestConfirm(false, 'PICKUP')
    await ctl.confirmSend()
    expect(guard.state()).toBe('free')
    expect(ctl.getState().phase.kind).toBe('rejected')
  })

  it('acknowledging frees the guard and the phase', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[0].done.reject(new KrogerHttpError('network', undefined, true))
    await sent
    h.ctl.acknowledge()
    expect(h.guard.state()).toBe('free')
    expect(h.ctl.getState().phase.kind).toBe('idle')
  })
})

describe('searching', () => {
  it('a search answered after the background does not write matches into the wiped rows', async () => {
    const h = harness()
    const p = h.ctl.search(STORE)
    await tick()
    h.ctl.background()
    for (const s of h.searches) s.done.resolve(products)
    await p
    expect(noMatches(h)).toBe(true)
    expect(h.ctl.getState()).toMatchObject({ searching: false, searched: false })
  })

  it('retry on a failed row searches again and, after the background, drops the late answer', async () => {
    const h = harness()
    const retried = h.ctl.retry('a', STORE)
    await tick()
    expect(h.searches).toHaveLength(1)
    h.ctl.background()
    expect(h.searches[0].signal.aborted).toBe(true)
    h.searches[0].done.resolve(products)
    await retried
    expect(noMatches(h)).toBe(true)
  })

  it('a retry that is answered normally fills the row', async () => {
    const h = harness()
    const retried = h.ctl.retry('a', STORE)
    await tick()
    h.searches[0].done.resolve(products)
    await retried
    expect(h.ctl.getState().rows[0].matches.length).toBeGreaterThan(0)
  })

  it('a fatal search error stops the other workers and shows one message', async () => {
    const h = harness()
    const p = h.ctl.search(STORE)
    await tick()
    h.searches[0].done.reject(new KrogerHttpError('invalid_grant', 400))
    await p
    const s = h.ctl.getState()
    expect(s.searching).toBe(false)
    expect(s.error).toBeTruthy()
    expect(s.rows.some((r) => r.status === 'loading')).toBe(false)
  })

  it('unmounting stops a running search', async () => {
    const h = harness()
    const p = h.ctl.search(STORE)
    await tick()
    h.ctl.dispose()
    expect(h.searches.every((s) => s.signal.aborted)).toBe(true)
    for (const s of h.searches) s.done.resolve(products)
    await p
  })
})

describe('logging a failed add (issue #412)', () => {
  async function failing(err: unknown) {
    const logged: Array<[string, string]> = []
    let time = 1_000
    const ctl = createSendController({
      guard: createSendGuard(),
      memory: createChoiceMemory(),
      searchProducts: async () => ({ products, nextStart: null }),
      addToCart: async () => {
        time += 60_004
        throw err
      },
      logError: (scope, e) => logged.push([scope, (e as Error).message]),
      now: () => time,
    })
    ctl.loadItems(ITEMS)
    await ctl.search(STORE)
    ctl.toggle('a', products[0].upc)
    ctl.requestConfirm(false, 'PICKUP')
    await ctl.confirmSend()
    return { logged, phase: ctl.getState().phase }
  }

  it.each([
    [new KrogerHttpError('timeout', undefined, true), 'timeout', ' (sent)', 'uncertain'],
    [new KrogerHttpError('network', undefined, true), 'network', ' (sent)', 'uncertain'],
    [new KrogerHttpError('cancelled', undefined, true), 'cancelled', ' (sent)', 'uncertain'],
    [new KrogerHttpError('server', 502, true), 'HTTP 502 (server)', ' (sent)', 'uncertain'],
    // The sign-in refresh timed out before the add was sent.
    [new KrogerHttpError('timeout'), 'timeout', ' (not sent)', 'rejected'],
    [new KrogerHttpError('rate_limited', 429), 'HTTP 429 (rate_limited)', '', 'rejected'],
  ])('logs the kind, the time taken and whether it was sent for %s', async (err, kind, sent, phase) => {
    const out = await failing(err)
    expect(out.logged).toEqual([['kroger-cart-add', `Cart add failed: ${kind} after 60004 ms${sent}`]])
    expect(out.phase.kind).toBe(phase)
  })

  it('logs nothing from the request or the account', async () => {
    const out = await failing(new KrogerHttpError('timeout', undefined, true))
    const text = JSON.stringify(out.logged)
    for (const secret of [products[0].upc, products[0].description, 'milk', STORE.locationId, STORE.name]) expect(text).not.toContain(secret)
  })
})

describe('the result survives leaving the app (issue #412)', () => {
  async function send(h: Harness, oneByOne = false) {
    expect(h.ctl.requestConfirm(oneByOne, 'PICKUP')).toBe(true)
    return { sent: h.ctl.confirmSend() }
  }

  it('a send in flight is not cancelled by going to the background, and its success is reported', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    const { sent } = await send(h)
    h.ctl.background()
    expect(h.ctl.getState().phase).toEqual({ kind: 'sending', count: 1 })
    h.adds[0].done.resolve()
    await sent
    expect(h.ctl.getState().phase).toEqual({ kind: 'added', count: 1 })
    h.ctl.background() // opening the cart leaves the app
    expect(h.ctl.getState().phase).toEqual({ kind: 'added', count: 1 })
  })
})

/** Both items included with their own product, the batch refused (400) and the one-at-a-time send confirmed. */
async function oneAtATime(over: Partial<SendControllerDeps> = {}) {
  const h = harness(over)
  await searchedAndIncluded(h)
  const second = h.ctl.getState().rows[1]
  h.ctl.toggle(second.itemId, second.matches[1].upc)
  h.ctl.requestConfirm(false, 'PICKUP')
  const batch = h.ctl.confirmSend()
  h.adds[0].done.reject(new KrogerHttpError('bad_request', 400))
  await batch
  expect(h.ctl.requestConfirm(true, 'PICKUP')).toBe(true)
  const sent = h.ctl.confirmSend()
  await tick()
  return { h, sent }
}

/** One of the two items added, the other refused. */
async function partlyAdded(over: Partial<SendControllerDeps> = {}) {
  const { h, sent } = await oneAtATime(over)
  h.adds[1].done.resolve()
  await tick()
  h.adds[2].done.reject(new KrogerHttpError('bad_request', 400))
  await sent
  return h
}

/** Searches again after a wipe and includes both items, as someone about to add them again would. */
async function searchAndIncludeAgain(h: Harness, ctl: SendController = h.ctl) {
  const from = h.searches.length
  ctl.loadItems(ITEMS)
  const p = ctl.search(STORE)
  await tick()
  for (const s of h.searches.slice(from)) s.done.resolve(products)
  await p
  for (const r of ctl.getState().rows) if (!r.selectedUpc) ctl.toggle(r.itemId, r.matches[0].upc)
  expect(ctl.getState().rows.filter((r) => r.selectedUpc)).toHaveLength(2)
}

const blocked = { kind: 'partly', confirmed: 1, total: 2 }

describe('a partly added send never leads to adding again without the check (issue #412)', () => {
  it('while its rows are on screen, only what is left is there, and it can be added', async () => {
    const h = await partlyAdded()
    expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['b'])
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'rejected', confirmed: 1, total: 2 })
    expect(h.guard.state()).toBe('unsure')
    expect(h.ctl.guardState()).toBe('free')
    h.ctl.toggle('b', products[0].upc)
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'rejected', confirmed: 1 })
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    const sent = h.ctl.confirmSend()
    expect(h.adds).toHaveLength(4)
    expect(h.adds[3].upcs).toEqual([products[0].upc])
    h.adds[3].done.resolve()
    await sent
    expect(h.ctl.getState().phase).toEqual({ kind: 'added', count: 1 })
    expect(h.guard.state()).toBe('free')
  })

  it('a refusal of the rest still counts what was added before, and still holds', async () => {
    const h = await partlyAdded()
    h.ctl.toggle('b', products[0].upc)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[3].done.reject(new KrogerHttpError('rate_limited', 429))
    await sent
    expect(h.ctl.getState().phase).toMatchObject({
      kind: 'rejected',
      confirmed: 1,
      total: 2,
      message: `1 item was added earlier. ${new KrogerHttpError('rate_limited').message}`,
    })
    expect(h.guard.state()).toBe('unsure')
    h.ctl.background()
    expect(h.ctl.getState().phase).toEqual(blocked)
  })

  it('once the rows are wiped, Add waits for the check, and choosing products does not end that', async () => {
    const h = await partlyAdded()
    h.ctl.background() // View Kroger cart leaves the app
    expect(h.ctl.getState().phase).toEqual(blocked)
    await searchAndIncludeAgain(h)
    expect(h.ctl.getState().phase).toEqual(blocked)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
    expect(h.ctl.requestConfirm(true, 'PICKUP')).toBe(false)
    expect(h.ctl.guardState()).toBe('unsure')
    expect(h.adds).toHaveLength(3)

    h.ctl.acknowledge()
    expect(h.ctl.getState().phase).toEqual({ kind: 'idle' })
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  })

  it('an earlier partly added screen cannot pass the hold of a later send', async () => {
    const h = await partlyAdded()
    const later = harness({ guard: h.guard })
    later.ctl.acknowledge()
    await searchedAndIncluded(later)
    later.ctl.requestConfirm(false, 'PICKUP')
    const sent = later.ctl.confirmSend()
    later.adds[0].done.reject(new KrogerHttpError('timeout', undefined, true))
    await sent
    h.ctl.toggle('b', products[0].upc)
    expect(h.ctl.guardState()).toBe('unsure')
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
  })

  it('wiped while the confirmation for the rest is open: the same block', async () => {
    const h = await partlyAdded()
    h.ctl.toggle('b', products[0].upc)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    h.ctl.background()
    await h.ctl.confirmSend() // a stale tap on the alert
    expect(h.ctl.getState().phase).toEqual(blocked)
    expect(h.adds).toHaveLength(3)
  })

  it('wiped while the send was still running: blocked when it ends, with the whole list again', async () => {
    const { h, sent } = await oneAtATime()
    h.ctl.background() // a brief inactive state: the send goes on
    h.adds[1].done.resolve()
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(h.ctl.getState().phase).toEqual(blocked)
    expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['a', 'b'])
    expect(h.ctl.guardState()).toBe('unsure')
  })

  it('a screen opened again is blocked too, with the counts', async () => {
    const h = await partlyAdded()
    h.ctl.dispose()
    const next = harness({ guard: h.guard })
    expect(next.ctl.getState().phase).toEqual(blocked)
    await searchAndIncludeAgain(next, next.ctl)
    expect(next.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
    expect(next.adds).toHaveLength(0)
    next.ctl.acknowledge()
    expect(next.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  })

  it('a screen opened again after an unknown outcome keeps the reason', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[0].done.reject(new KrogerHttpError('timeout', undefined, true))
    await sent
    expect(harness({ guard: h.guard }).ctl.getState().phase).toEqual({ kind: 'uncertain', failure: { kind: 'timeout' }, count: 1 })
  })
})

describe('one at a time stops once the app is in the background (issue #412)', () => {
  it('sends no further item, and reports it as halted and blocked', async () => {
    let background = false
    const { h, sent } = await oneAtATime({ inBackground: () => background })
    background = true
    h.ctl.background()
    h.adds[1].done.resolve()
    await sent
    expect(h.adds).toHaveLength(2)
    expect(h.ctl.getState().phase).toEqual({ kind: 'partly', confirmed: 1, total: 2, stopped: { refused: 0, unsent: 1 } })
    expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['a', 'b'])
    expect(h.guard.state()).toBe('unsure')
    expect(h.ctl.guardState()).toBe('unsure')
  })

  it('stopped with no screen left to wipe it: the rows are wiped all the same', async () => {
    const { h, sent } = await oneAtATime({ inBackground: () => true })
    h.adds[1].done.resolve()
    await sent
    expect(h.adds).toHaveLength(2)
    expect(noMatches(h)).toBe(true)
    expect(h.ctl.getState().rows).toHaveLength(2)
  })

  it('goes on through a brief inactive state', async () => {
    const { h, sent } = await oneAtATime({ inBackground: () => false })
    h.ctl.background()
    h.adds[1].done.resolve()
    await tick()
    expect(h.adds).toHaveLength(3)
    h.adds[2].done.resolve()
    await sent
    expect(h.ctl.getState().phase).toEqual({ kind: 'added', count: 2 })
  })
})

describe('a screen opened while another screen is sending takes over the result (issue #412)', () => {
  async function inFlight() {
    const first = harness()
    await searchedAndIncluded(first)
    first.ctl.requestConfirm(false, 'PICKUP')
    const sent = first.ctl.confirmSend()
    first.ctl.dispose()
    const second = harness({ guard: first.guard })
    const off = second.ctl.follow()
    expect(second.ctl.guardState()).toBe('in_flight')
    return { first, second, sent, off }
  }

  it('a success shows the count, and no product', async () => {
    const { first, second, sent, off } = await inFlight()
    first.adds[0].done.resolve()
    await sent
    expect(second.ctl.getState().phase).toEqual({ kind: 'added', count: 1 })
    expect(second.ctl.getState().rows).toEqual([])
    second.ctl.loadItems(ITEMS)
    expect(second.ctl.getState().rows).toEqual([])
    off()
  })

  it.each([
    [new KrogerHttpError('network', undefined, true), { kind: 'uncertain', failure: { kind: 'network' }, count: 1 }],
    [new KrogerHttpError('rate_limited', 429), { kind: 'rejected', oneByOne: false, message: new KrogerHttpError('rate_limited').message }],
  ])('a failure is shown too: %s', async (err, phase) => {
    const { first, second, sent, off } = await inFlight()
    first.adds[0].done.reject(err)
    await sent
    expect(second.ctl.getState().phase).toEqual(phase)
    off()
  })

  it('also when the send ended before it started listening', async () => {
    const first = harness()
    await searchedAndIncluded(first)
    first.ctl.requestConfirm(false, 'PICKUP')
    const sent = first.ctl.confirmSend()
    const second = harness({ guard: first.guard })
    first.adds[0].done.resolve()
    await sent
    second.ctl.follow()()
    expect(second.ctl.getState().phase).toEqual({ kind: 'added', count: 1 })
  })

  it('a partly added send from the other screen is blocked here', async () => {
    const { h, sent } = await oneAtATime()
    const second = harness({ guard: h.guard })
    const off = second.ctl.follow()
    h.adds[1].done.resolve()
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(second.ctl.getState().phase).toEqual(blocked)
    off()
  })

  it('a screen never shows its own partly added send as blocked while its rows are safe', async () => {
    const seen: string[] = []
    const { h, sent } = await oneAtATime()
    const off = h.ctl.follow()
    h.ctl.subscribe(() => seen.push(h.ctl.getState().phase.kind))
    h.adds[1].done.resolve()
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(seen).not.toContain('partly')
    expect(seen.at(-1)).toBe('rejected')
    off()
  })

  it('a screen never takes over its own send', async () => {
    const h = harness()
    const off = h.ctl.follow()
    await searchedAndIncluded(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.adds[0].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(h.ctl.getState().rows.filter((r) => r.selectedUpc)).toHaveLength(1)
    off()
  })
})

/** One of the two items added, then the other's add ends in a server error: the person checks, only the rest on screen. */
async function haltedAndChecked(over: Partial<SendControllerDeps> = {}) {
  const { h, sent } = await oneAtATime(over)
  h.adds[1].done.resolve()
  await tick()
  h.adds[2].done.reject(new KrogerHttpError('server', 500, true))
  await sent
  expect(h.ctl.getState().phase).toMatchObject({ kind: 'uncertain', halted: { confirmed: 1, total: 2 } })
  h.ctl.acknowledge()
  expect(h.ctl.getState().phase).toEqual({ kind: 'idle' })
  expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['b'])
  return h
}

/** Sends what is included from the rows on screen and ends it with `err`. */
async function sendRest(h: Harness, err: KrogerHttpError) {
  h.ctl.toggle('b', products[0].upc)
  expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  const at = h.adds.length
  const sent = h.ctl.confirmSend()
  h.adds[at].done.reject(err)
  await sent
}

describe('rows that left added items out never come back without saying so (issue #412)', () => {
  it('after the check, leaving the front blocks once more, and only once', async () => {
    const h = await haltedAndChecked()
    h.ctl.background() // Control Center
    expect(h.ctl.getState().phase).toEqual(blocked)
    expect(h.guard.state()).toBe('unsure')
    await searchAndIncludeAgain(h)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(false)

    h.ctl.acknowledge()
    expect(h.guard.state()).toBe('free')
    h.ctl.background()
    expect(h.ctl.getState().phase).toEqual({ kind: 'idle' })
    await searchAndIncludeAgain(h)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  })

  it('after the check, a screen opened again blocks once more, and only once', async () => {
    const h = await haltedAndChecked()
    h.ctl.dispose() // Back
    const next = harness({ guard: h.guard })
    expect(next.ctl.getState().phase).toEqual(blocked)
    next.ctl.acknowledge()
    next.ctl.dispose()
    expect(harness({ guard: h.guard }).ctl.getState().phase).toEqual({ kind: 'idle' })
    expect(h.guard.state()).toBe('free')
  })

  it('leaving a screen whose rows are whole adds no block', async () => {
    const h = await haltedAndChecked()
    h.ctl.background()
    h.ctl.acknowledge()
    h.ctl.dispose()
    expect(h.guard.state()).toBe('free')
  })

  it('that block holds on a screen opened again', async () => {
    const h = await haltedAndChecked()
    h.ctl.background()
    const next = harness({ guard: h.guard })
    expect(next.ctl.getState().phase).toEqual(blocked)
  })

  it('leaving the front before the check keeps the reason, and nothing returns after the check', async () => {
    const { h, sent } = await oneAtATime()
    h.adds[1].done.resolve()
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('server', 500, true))
    await sent
    h.ctl.background()
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'uncertain', halted: { confirmed: 1 } })
    h.ctl.acknowledge()
    h.ctl.background()
    expect(h.ctl.getState().phase).toEqual({ kind: 'idle' })
    expect(h.guard.state()).toBe('free')
  })

  it('a refusal of the rest after the check still counts what was added', async () => {
    const h = await haltedAndChecked()
    await sendRest(h, new KrogerHttpError('rate_limited', 429))
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'rejected', confirmed: 1, total: 2 })
    expect(h.guard.state()).toBe('unsure')
  })

  it('an unknown outcome for the rest says what was added earlier', async () => {
    const h = await haltedAndChecked()
    await sendRest(h, new KrogerHttpError('timeout', undefined, true))
    expect(h.ctl.getState().phase).toEqual({ kind: 'uncertain', failure: { kind: 'timeout' }, count: 1, earlier: 1 })
    expect(harness({ guard: h.guard }).ctl.getState().phase).toMatchObject({ earlier: 1 })
  })

  it('a send of the rest that ends after a wipe gives the whole list back, blocked', async () => {
    const h = await haltedAndChecked()
    h.ctl.toggle('b', products[0].upc)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.background()
    h.adds[3].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(h.ctl.getState().phase).toEqual(blocked)
  })

  it('a send that ends after a wipe keeps every row, the added ones too', async () => {
    const { h, sent } = await oneAtATime()
    h.ctl.background()
    h.adds[1].done.resolve()
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('server', 500, true))
    await sent
    expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['a', 'b'])
  })

  it('a refusal of everything that ends after a wipe points at no marks', async () => {
    const { h, sent } = await oneAtATime()
    h.ctl.background()
    h.adds[1].done.reject(new KrogerHttpError('bad_request', 400))
    await tick()
    h.adds[2].done.reject(new KrogerHttpError('bad_request', 400))
    await sent
    expect(h.ctl.getState().phase).toEqual({ kind: 'rejected', oneByOne: false, message: 'Kroger did not accept any of the items.' })
  })
})

describe('a send from another list only blocks, and leaves this list alone (issue #412)', () => {
  const other = (guard: Harness['guard'], logged: string[] = []) =>
    harness({ guard, listId: 'party-list', logError: (_s, err) => void logged.push(String(err)) })

  it('a screen opened on another list gets no counts and keeps its rows', async () => {
    const h = await partlyAdded({ listId: 'shop-list' })
    const next = other(h.guard)
    expect(next.ctl.getState().phase).toEqual({ kind: 'idle' })
    await searchAndIncludeAgain(next, next.ctl)
    expect(next.ctl.guardState()).toBe('unsure')
    expect(next.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
    next.ctl.acknowledge()
    expect(next.ctl.getState().rows).toHaveLength(2)
    expect(next.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  })

  it('the same list is told apart by its id', async () => {
    const h = await partlyAdded({ listId: 'shop-list' })
    expect(harness({ guard: h.guard, listId: 'shop-list' }).ctl.getState().phase).toEqual(blocked)
  })

  it.each([
    ['an added', null],
    ['an unknown', new KrogerHttpError('network', undefined, true)],
    ['a refused', new KrogerHttpError('rate_limited', 429)],
  ])('%s send that ends does not touch the rows or the text there', async (_name, err) => {
    const first = harness({ listId: 'shop-list' })
    await searchedAndIncluded(first)
    first.ctl.requestConfirm(false, 'PICKUP')
    const sent = first.ctl.confirmSend()
    const next = other(first.guard)
    await searchAndIncludeAgain(next, next.ctl)
    const off = next.ctl.follow()
    const before = next.ctl.getState()
    if (err) first.adds[0].done.reject(err)
    else first.adds[0].done.resolve()
    await sent
    expect(next.ctl.getState()).toBe(before)
    expect(next.ctl.guardState()).toBe(err?.mayHaveApplied ? 'unsure' : 'free')
    off()
  })

  it('a block made when rows return is also for that list only, and no log carries a list id', async () => {
    const logged: string[] = []
    const h = await haltedAndChecked({ listId: 'shop-list', logError: (_s, err) => void logged.push(String(err)) })
    h.ctl.background()
    expect(h.guard.list()).toBe('shop-list')
    expect(other(h.guard).ctl.getState().phase).toEqual({ kind: 'idle' })
    expect(logged.length).toBeGreaterThan(0)
    expect(logged.join(' ')).not.toContain('shop-list')
  })
})
