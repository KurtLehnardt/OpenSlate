import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import { parseProducts } from './match'
import { createSendController, type SendController } from './send-controller'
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
function harness(): Harness {
  const guard = createSendGuard()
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
      return done.promise
    },
    addToCart: (lines) => {
      const done = deferred()
      adds.push({ upcs: lines.map((l) => l.upc), done })
      return done.promise
    },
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
      searchProducts: async () => products,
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
      searchProducts: async () => products,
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
    [new KrogerHttpError('timeout', undefined, true), 'timeout', 'uncertain'],
    [new KrogerHttpError('network', undefined, true), 'network', 'uncertain'],
    [new KrogerHttpError('cancelled', undefined, true), 'cancelled', 'uncertain'],
    [new KrogerHttpError('server', 502, true), 'HTTP 502 (server)', 'uncertain'],
    [new KrogerHttpError('rate_limited', 429), 'HTTP 429 (rate_limited)', 'rejected'],
  ])('logs the kind and the time taken for %s', async (err, kind, phase) => {
    const out = await failing(err)
    expect(out.logged).toEqual([['kroger-cart-add', `Cart add failed: ${kind} after 60004 ms`]])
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

  it('a partly added send keeps its count through the background, and choosing again moves on', async () => {
    const h = harness()
    await searchedAndIncluded(h)
    const second = h.ctl.getState().rows[1]
    h.ctl.toggle(second.itemId, second.matches[1].upc)
    const batch = await send(h)
    h.adds[0].done.reject(new KrogerHttpError('bad_request', 400))
    await batch.sent
    const { sent } = await send(h, true)
    await tick()
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'sending', progress: { at: 1, total: 2 } })
    h.adds[1].done.resolve()
    await tick()
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'sending', progress: { at: 2, total: 2 } })
    h.adds[2].done.reject(new KrogerHttpError('rate_limited', 429))
    await sent
    h.ctl.background()
    expect(h.ctl.getState().phase).toMatchObject({ kind: 'rejected', confirmed: 1 })
    h.ctl.loadItems(ITEMS)
    await (async () => {
      const p = h.ctl.search(STORE)
      await tick()
      for (const s of h.searches.slice(2)) s.done.resolve(products)
      await p
    })()
    h.ctl.toggle('b', products[0].upc)
    expect(h.ctl.getState().phase).toEqual({ kind: 'idle' })
  })
})
