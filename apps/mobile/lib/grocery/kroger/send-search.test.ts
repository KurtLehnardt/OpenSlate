/**
 * Searching one item with the shopper's own words and "See more" (issue #415): the rules of the
 * controller. The fake search ignores its abort signal unless a test says otherwise, so an old answer
 * really does arrive after a newer one and only the controller's own check can drop it.
 */
import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import type { KrogerProduct, ProductPage } from './match'
import { MAX_PAGES_PER_TAP, createSendController, type SendControllerDeps } from './send-controller'
import { createSendGuard } from './send-guard'
import {
  WORDS_TOO_SHORT_MESSAGE,
  cartBarView,
  cartLines,
  hasMore,
  includedCount,
  rowProducts,
  selectedProduct,
  visibleMatches,
  type SendRow,
} from './send-state'
import { createChoiceMemory } from './session'

const STORE = { locationId: '01400943', name: 'Test Store' }
const OTHER_STORE = { locationId: '01400376', name: 'Other Store' }
const ITEMS = [
  { id: 'a', text: 'milk', checked: false },
  { id: 'b', text: 'bread', checked: false },
]

/** A product whose upc and name are `id`; every one matches any words equally, so Kroger's order stands. */
const p = (id: string, over: Partial<KrogerProduct> = {}): KrogerProduct => ({
  productId: id,
  upc: id,
  description: `Product ${id}`,
  brand: null,
  size: null,
  price: { regular: 1, promo: null },
  stockLevel: 'HIGH',
  imageUrl: null,
  maxQuantity: null,
  ...over,
})
const ids = (prefix: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => p(`${prefix}${from + i}`))
const page = (products: KrogerProduct[], nextStart: number | null = null): ProductPage => ({ products, nextStart })

interface Call {
  term: string
  locationId: string
  start: number | undefined
  signal: AbortSignal
  answer: (p: ProductPage) => Promise<void>
  fail: (e?: unknown) => Promise<void>
}

const tick = () => new Promise((r) => setTimeout(r, 0))

function harness(over: Partial<SendControllerDeps> = {}) {
  const calls: Call[] = []
  const adds: Array<{ upcs: string[]; quantities: number[]; done: () => Promise<void>; fail: (e: unknown) => Promise<void> }> = []
  const spoken: string[] = []
  const logged: unknown[] = []
  const memory = createChoiceMemory()
  const guard = createSendGuard()
  const ctl = createSendController({
    guard,
    memory,
    searchProducts: (term, locationId, signal, start) =>
      new Promise<ProductPage>((resolve, reject) => {
        calls.push({
          term,
          locationId,
          start,
          signal,
          answer: async (v) => {
            resolve(v)
            await tick()
          },
          fail: async (e = new KrogerHttpError('network')) => {
            reject(e)
            await tick()
          },
        })
      }),
    addToCart: (lines) =>
      new Promise<void>((resolve, reject) => {
        adds.push({
          upcs: lines.map((l) => l.upc),
          quantities: lines.map((l) => l.quantity),
          done: async () => {
            resolve()
            await tick()
          },
          fail: async (e) => {
            reject(e)
            await tick()
          },
        })
      }),
    announce: (t) => spoken.push(t),
    logError: (_s, e) => logged.push(e),
    ...over,
  })
  ctl.loadItems(ITEMS)
  const row = (id = 'a'): SendRow => ctl.getState().rows.find((r) => r.itemId === id)!
  const last = () => calls[calls.length - 1]
  /** What the row lists, top to bottom. */
  const shown = (id = 'a') => rowProducts(row(id)).map((x) => x.upc)
  return { ctl, calls, adds, spoken, logged, memory, guard, row, last, shown }
}
type H = ReturnType<typeof harness>

/** The first search of both items: item a gets `first`, item b gets b1..b3. */
async function searched(h: H, first: ProductPage = page(ids('m', 1, 10), 10)) {
  const done = h.ctl.search(STORE)
  await tick()
  await h.calls[0].answer(first)
  await h.calls[1].answer(page(ids('b', 1, 3)))
  await done
}

/** Opens the field of an item, types and submits. */
function submit(h: H, words: string, id = 'a', store = STORE) {
  h.ctl.openSearch(id)
  h.ctl.editSearch(id, words)
  return h.ctl.submitSearch(id, store)
}

async function typed(h: H, words: string, found: ProductPage, id = 'a') {
  const done = submit(h, words, id)
  await h.last().answer(found)
  await done
}

describe('searching an item with other words', () => {
  it('opens the field with the words the app used, and the item text when it is too short', async () => {
    const h = harness()
    h.ctl.loadItems([
      { id: 'a', text: '1 cup milk', checked: false },
      { id: 'c', text: 'ab', checked: false },
    ])
    h.ctl.openSearch('a')
    h.ctl.openSearch('c')
    expect(h.row('a').draft).toBe('milk')
    expect(h.row('c').draft).toBe('ab')
    expect(h.calls).toHaveLength(0)
  })

  it('sends nothing while typing, and only the submitted words, with any amount left in', async () => {
    const h = harness()
    await searched(h)
    h.ctl.openSearch('a')
    for (const t of ['2', '2 cups', '2 cups oat milk']) h.ctl.editSearch('a', t)
    expect(h.calls).toHaveLength(2)
    const done = h.ctl.submitSearch('a', STORE)
    expect(h.last().term).toBe('2 cups oat milk')
    await h.last().answer(page(ids('o', 1, 4)))
    await done
    expect(h.row().words).toBe('2 cups oat milk')
    expect(h.row().text).toBe('milk')
    expect(h.row().draft).toBeNull()
    expect(h.shown()).toEqual(['o1', 'o2', 'o3'])
    expect(h.spoken.at(-1)).toBe('3 matches for milk.')
  })

  it('sends "potatoes" for the list item "7 potatoes", and typed so too, with the amount unchanged', async () => {
    const h = harness()
    h.ctl.loadItems([{ id: 'a', text: '7 potatoes', checked: false }])
    const done = h.ctl.search(STORE)
    await tick()
    expect(h.last().term).toBe('potatoes')
    await h.last().answer(page(ids('m', 1, 3)))
    await done
    await typed(h, '5 red potatoes', page(ids('r', 1, 3)))
    expect(h.last().term).toBe('red potatoes')
    expect(h.row().words).toBe('red potatoes')
    expect(h.row().text).toBe('7 potatoes')
    expect(h.row().quantity).toBe(1)
  })

  it('ranks the results against the typed words, not the list item', async () => {
    const h = harness()
    await typed(h, 'oat drink', page([p('1', { description: 'Whole Milk' }), p('2', { description: 'Oat Drink' })]))
    expect(h.shown()).toEqual(['2', '1'])
  })

  it('searches an item that was too short, and before the list was ever searched', async () => {
    const h = harness()
    h.ctl.loadItems([{ id: 'c', text: 'ab', checked: false }])
    expect(h.row('c').status).toBe('too_short')
    await typed(h, 'apple butter', page(ids('x', 1, 2)), 'c')
    expect(h.row('c').status).toBe('done')
    expect(h.ctl.getState().searched).toBe(true)
  })

  it('refuses words that are too short with a message, and sends nothing', async () => {
    const h = harness()
    await searched(h)
    await submit(h, ' a! ')
    expect(h.calls).toHaveLength(2)
    expect(h.row().draftError).toBe(WORDS_TOO_SHORT_MESSAGE)
    expect(h.row().draft).toBe(' a! ')
    expect(h.spoken.at(-1)).toBe(WORDS_TOO_SHORT_MESSAGE)
    h.ctl.editSearch('a', 'ab')
    expect(h.row().draftError).toBeNull()
  })

  it('sends at most 8 words and says which were searched', async () => {
    const h = harness()
    await typed(h, 'one two three four five six seven eight nine', page([]))
    expect(h.last().term).toBe('one two three four five six seven eight')
    expect(h.row().words).toBe('one two three four five six seven eight')
  })

  it('treats the app words sent unchanged as the original search', async () => {
    const h = harness()
    await searched(h)
    await typed(h, 'milk', page(ids('n', 1, 3)))
    expect(h.row().words).toBeNull()
    expect(h.row().original).toBeNull()
  })

  it('goes back to the original results from memory, as far as they were listed, without a request', async () => {
    const h = harness()
    await searched(h)
    await h.ctl.more('a')
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    await typed(h, 'soy milk', page(ids('s', 1, 3)))
    const before = h.calls.length
    await h.ctl.originalSearch('a', STORE)
    expect(h.calls).toHaveLength(before)
    expect(h.row().words).toBeNull()
    expect(h.shown()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6'])
    expect(h.row().nextStart).toBe(10)
    expect(h.spoken.at(-1)).toBe('6 matches for milk.')
  })

  it('searches the item words for the way back when they were never searched', async () => {
    const h = harness()
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    const done = h.ctl.originalSearch('a', STORE)
    expect(h.last().term).toBe('milk')
    await h.last().answer(page(ids('m', 1, 3)))
    await done
    expect(h.row().words).toBeNull()
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
  })

  it('goes back to "too short" for such an item, keeping a chosen product', async () => {
    const h = harness()
    h.ctl.loadItems([{ id: 'c', text: 'ab', checked: false }])
    await typed(h, 'apple butter', page(ids('x', 1, 2)), 'c')
    h.ctl.toggle('c', 'x2')
    await h.ctl.originalSearch('c', STORE)
    expect(h.row('c').status).toBe('too_short')
    expect(h.row('c').words).toBeNull()
    expect(h.shown('c')).toEqual(['x2'])
    expect(includedCount(h.ctl.getState().rows)).toBe(1)
    expect(h.calls).toHaveLength(1)
  })
})

describe('See more', () => {
  it('shows the loaded results three at a time, then asks for the next page', async () => {
    const h = harness()
    await searched(h)
    await h.ctl.more('a')
    await h.ctl.more('a')
    expect(h.shown()).toEqual(ids('m', 1, 9).map((x) => x.upc))
    expect(h.calls).toHaveLength(2)

    const done = h.ctl.more('a')
    // The one still loaded shows at once; the page fills up the three.
    expect(h.shown()).toHaveLength(10)
    expect(h.row().paging).toBe(true)
    expect(h.last()).toMatchObject({ term: 'milk', start: 10, locationId: STORE.locationId })
    await h.last().answer(page(ids('n', 1, 10), 20))
    await done
    expect(h.shown()).toEqual([...ids('m', 1, 10), ...ids('n', 1, 2)].map((x) => x.upc))
    expect(h.row().paging).toBe(false)
    expect(h.spoken.at(-1)).toBe('3 more matches for milk.')
  })

  it('lists no product twice, and appends without moving what is shown', async () => {
    const h = harness()
    await searched(h, page(ids('m', 1, 3), 10))
    const done = h.ctl.more('a')
    // Out of stock and unpriced products rank last, but only within their own page.
    await h.last().answer(page([p('m2'), p('z', { stockLevel: 'TEMPORARILY_OUT_OF_STOCK' }), p('m1'), p('y'), p('y')], null))
    await done
    expect(h.shown()).toEqual(['m1', 'm2', 'm3', 'y', 'z'])
    expect(h.spoken.at(-1)).toBe('2 more matches for milk.')
    expect(hasMore(h.row())).toBe(false)
    await h.ctl.more('a')
    expect(h.calls).toHaveLength(3)
  })

  it('asks the store the results are for, with the typed words', async () => {
    const h = harness()
    const first = submit(h, 'oat milk', 'a', OTHER_STORE)
    await h.last().answer(page(ids('o', 1, 3), 10))
    await first
    void h.ctl.more('a')
    expect(h.last()).toMatchObject({ term: 'oat milk', locationId: OTHER_STORE.locationId, start: 10 })
  })

  it('keeps what is shown when a page fails, and retries the same page without owing more', async () => {
    const h = harness()
    await searched(h, page(ids('m', 1, 4), 10))
    const failed = h.ctl.more('a')
    await h.last().fail()
    await failed
    expect(h.shown()).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(h.row().status).toBe('done')
    expect(h.row().pageError).toContain('Could not reach Kroger')
    expect(h.spoken.at(-1)).toContain('1 more match for milk. Could not reach Kroger')

    const again = h.ctl.more('a')
    expect(h.last().start).toBe(10)
    await h.last().answer(page(ids('n', 1, 10), 20))
    await again
    expect(h.shown()).toEqual(['m1', 'm2', 'm3', 'm4', 'n1', 'n2'])
    expect(h.row().pageError).toBeNull()
    expect(h.spoken.at(-1)).toBe('2 more matches for milk.')
  })

  it(`tries at most ${MAX_PAGES_PER_TAP} pages that bring nothing new, then says there are no more`, async () => {
    const h = harness()
    await searched(h, page(ids('m', 1, 3), 10))
    const done = h.ctl.more('a')
    for (const next of [20, 30, 40]) await h.last().answer(page(ids('m', 1, 3), next))
    await done
    expect(h.calls.slice(2).map((c) => c.start)).toEqual([10, 20, 30])
    expect(hasMore(h.row())).toBe(false)
    expect(h.row().paging).toBe(false)
    expect(h.spoken.at(-1)).toBe('No more matches for milk.')
  })

  it('a second tap while a page loads asks for nothing', async () => {
    const h = harness()
    await searched(h, page(ids('m', 1, 3), 10))
    void h.ctl.more('a')
    void h.ctl.more('a')
    expect(h.calls).toHaveLength(3)
  })
})

describe('an older request never replaces a newer one', () => {
  it('drops the answer to earlier words that arrives after the later ones', async () => {
    const h = harness()
    await searched(h)
    const first = submit(h, 'oat milk')
    const old = h.last()
    const second = submit(h, 'soy milk')
    expect(old.signal.aborted).toBe(true)
    await h.last().answer(page(ids('s', 1, 3)))
    await old.answer(page(ids('o', 1, 3)))
    await Promise.all([first, second])
    expect(h.row().words).toBe('soy milk')
    expect(h.shown()).toEqual(['s1', 's2', 's3'])
  })

  it('drops the earlier answer while the later request is still out, and a late failure too', async () => {
    const h = harness()
    await searched(h)
    const first = submit(h, 'oat milk')
    const old = h.last()
    void submit(h, 'soy milk')
    await old.fail()
    await first
    expect(h.row().status).toBe('loading')
    expect(h.row().error).toBeNull()
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
  })

  it('drops a page that arrives during a new search', async () => {
    const h = harness()
    await searched(h, page(ids('m', 1, 3), 10))
    const paging = h.ctl.more('a')
    const pageCall = h.last()
    const search = submit(h, 'oat milk')
    expect(pageCall.signal.aborted).toBe(true)
    expect(h.row().paging).toBe(false)
    await pageCall.answer(page(ids('n', 1, 3)))
    await h.last().answer(page(ids('o', 1, 3)))
    await Promise.all([paging, search])
    expect(h.row().matches.map((m) => m.upc)).toEqual(['o1', 'o2', 'o3'])
  })

  it('ignores See more while a new search is out', async () => {
    const h = harness()
    await searched(h)
    void submit(h, 'oat milk')
    const before = h.calls.length
    await h.ctl.more('a')
    expect(h.calls).toHaveLength(before)
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
  })

  it('drops a search that is still out when the person goes back to the original results', async () => {
    const h = harness()
    await searched(h)
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    const slow = submit(h, 'soy milk')
    const call = h.last()
    await h.ctl.originalSearch('a', STORE)
    await call.answer(page(ids('s', 1, 3)))
    await slow
    expect(h.row().words).toBeNull()
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
  })

  it('a whole search skips the rows searched with other words while it ran', async () => {
    const h = harness()
    h.ctl.loadItems(['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, text: `item ${id}`, checked: false })))
    const all = h.ctl.search(STORE)
    await tick()
    const firstOfA = h.calls[0]
    const own = submit(h, 'oat milk', 'a') // the whole search is waiting for this row
    const later = submit(h, 'soy milk', 'e') // and has not reached this one
    await h.calls[3].answer(page(ids('o', 1, 2)))
    await h.calls[4].answer(page(ids('s', 1, 2)))
    await firstOfA.answer(page(ids('m', 1, 2)))
    await h.calls[1].answer(page([]))
    await h.calls[2].answer(page([]))
    await tick()
    await h.last().answer(page([]))
    await Promise.all([all, own, later])
    expect(h.calls.map((c) => c.term)).toEqual(['item a', 'item b', 'item c', 'oat milk', 'soy milk', 'item d'])
    expect(h.shown('a')).toEqual(['o1', 'o2'])
    expect(h.shown('e')).toEqual(['s1', 's2'])
  })

  it('a fatal error in a whole search leaves a search asked for on one row running', async () => {
    const h = harness()
    const all = h.ctl.search(STORE)
    await tick()
    const own = submit(h, 'soy milk', 'b')
    const ownCall = h.last()
    await h.calls[0].fail(new KrogerHttpError('rate_limited', 429))
    expect(ownCall.signal.aborted).toBe(false)
    expect(h.row('b').status).toBe('loading')
    // The whole search's own request for b, which the typed one took over, ends too.
    await h.calls[1].fail()
    expect(h.row('b').status).toBe('loading')
    await ownCall.answer(page(ids('s', 1, 2)))
    await Promise.all([all, own])
    expect(h.shown('b')).toEqual(['s1', 's2'])
  })
})

describe('the app leaving the foreground', () => {
  it('drops the typed words, the open field and the results, and ignores what is still out', async () => {
    const h = harness()
    await searched(h)
    await typed(h, 'secret words', page(ids('o', 1, 4), 10))
    h.ctl.toggle('a', 'o1')
    h.ctl.openSearch('b')
    h.ctl.editSearch('b', 'private bread')
    const paging = h.ctl.more('a')
    const out = h.last()
    h.ctl.background()
    expect(out.signal.aborted).toBe(true)
    await out.answer(page(ids('n', 1, 3)))
    await paging
    h.ctl.loadItems(ITEMS)
    const rows = h.ctl.getState().rows
    expect(rows.map((r) => [r.status, r.words, r.draft, r.original, r.kept, r.matches.length, r.paging])).toEqual([
      ['idle', null, null, null, null, 0, false],
      ['idle', null, null, null, null, 0, false],
    ])
    expect(JSON.stringify(h.ctl.getState())).not.toMatch(/secret words|private bread/)
  })

  it('ignores a search that was out', async () => {
    const h = harness()
    const done = submit(h, 'oat milk')
    h.ctl.background()
    await h.last().answer(page(ids('o', 1, 3)))
    await done
    expect(h.row()).toMatchObject({ status: 'idle', words: null, matches: [] })
    expect(h.spoken).toEqual([])
  })

  it('logs neither the typed words nor what was found', async () => {
    const h = harness()
    const done = submit(h, 'secret words')
    await h.last().fail(new Error('boom'))
    await done
    expect(h.logged).toHaveLength(1)
    expect(String(h.logged[0])).not.toContain('secret')
    expect(h.memory.size).toBe(0)
  })
})

describe('a chosen product stays chosen', () => {
  async function chosen(h: H) {
    await searched(h)
    h.ctl.toggle('a', 'm2')
    h.ctl.setQuantity('a', 4)
  }

  it('through a search that does not find it: shown above the results, counted and sent', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page(ids('o', 1, 4)))
    expect(h.shown()).toEqual(['m2', 'o1', 'o2', 'o3'])
    expect(h.row().kept?.upc).toBe('m2')
    expect(h.row().quantity).toBe(4)
    await h.ctl.more('a')
    expect(h.shown()).toEqual(['m2', 'o1', 'o2', 'o3', 'o4'])
    expect(cartLines(h.ctl.getState().rows)).toEqual([{ upc: 'm2', quantity: 4 }])
  })

  it('through a search that finds nothing, and one that fails', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page([]))
    expect(h.shown()).toEqual(['m2'])
    const failed = submit(h, 'soy milk')
    await h.last().fail()
    await failed
    expect(h.shown()).toEqual(['m2'])
    expect(selectedProduct(h.row())?.upc).toBe('m2')
    expect(h.row().quantity).toBe(4)
  })

  it('in its place, not twice, when the new results have it at the top', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page([p('o1'), p('m2'), p('o2'), p('o3')]))
    expect(h.row().kept).toBeNull()
    expect(h.shown()).toEqual(['o1', 'm2', 'o2'])
    expect(selectedProduct(h.row())?.upc).toBe('m2')
  })

  it('once, above the list, when the new results have it further down or on a later page', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page([...ids('o', 1, 4), p('m2')], 10))
    expect(h.shown()).toEqual(['m2', 'o1', 'o2', 'o3'])
    const done = h.ctl.more('a')
    await h.last().answer(page([p('m2'), p('n1'), p('n2')]))
    await done
    expect(h.shown()).toEqual(['m2', 'o1', 'o2', 'o3', 'o4', 'n1', 'n2'])
  })

  it('with the newer price and order limit when the new results have it', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page([...ids('o', 1, 3), p('m2', { maxQuantity: 2, price: { regular: 9, promo: null } })]))
    expect(h.row().quantity).toBe(2)
    expect(selectedProduct(h.row())?.price?.regular).toBe(9)
  })

  it('until the person picks another one, which is then the only one sent', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.toggle('a', 'o2')
    expect(cartLines(h.ctl.getState().rows)).toEqual([{ upc: 'o2', quantity: 4 }])
    await h.ctl.originalSearch('a', STORE)
    // The new choice is not in the original results, so it is the one kept above them.
    expect(h.shown()).toEqual(['o2', 'm1', 'm2', 'm3'])
    expect(cartLines(h.ctl.getState().rows)).toEqual([{ upc: 'o2', quantity: 4 }])
  })

  it('or removes it', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.toggle('a', 'm2')
    expect(includedCount(h.ctl.getState().rows)).toBe(0)
    // A later search does not bring back what was removed.
    await typed(h, 'soy milk', page(ids('s', 1, 3)))
    expect(h.shown()).toEqual(['s1', 's2', 's3'])
  })

  it('and only for its own item', async () => {
    const h = harness()
    await chosen(h)
    await typed(h, 'rye bread', page(ids('r', 1, 3)), 'b')
    expect(h.row('b')).toMatchObject({ selectedUpc: null, kept: null })
    h.ctl.toggle('b', 'r1')
    expect(h.memory.get('milk')).toBe('m2')
    expect(h.memory.get('bread')).toBe('r1')
    expect(h.memory.get('rye bread')).toBeUndefined()
    expect(h.memory.size).toBe(2)
  })

  it('cannot be a product the row does not list', async () => {
    const h = harness()
    await searched(h)
    h.ctl.toggle('a', 'm7')
    expect(includedCount(h.ctl.getState().rows)).toBe(0)
    expect(h.memory.size).toBe(0)
  })

  it('a remembered choice is pointed out, not included, also when See more brings it in', async () => {
    const h = harness()
    h.memory.set('milk', 'n2')
    await searched(h, page(ids('m', 1, 3), 10))
    expect(h.row().suggestedUpc).toBeNull()
    const done = h.ctl.more('a')
    await h.last().answer(page(ids('n', 1, 3)))
    await done
    expect(h.row().suggestedUpc).toBe('n2')
    expect(includedCount(h.ctl.getState().rows)).toBe(0)
  })
})

describe('errors on one row', () => {
  it('keeps the earlier results, and "Search again" repeats the typed words', async () => {
    const h = harness()
    await searched(h)
    const failed = submit(h, 'oat milk')
    await h.last().fail()
    await failed
    expect(h.row()).toMatchObject({ status: 'error', words: null, retryWords: 'oat milk' })
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
    expect(h.spoken.at(-1)).toContain('Could not reach Kroger')
    h.ctl.openSearch('a')
    expect(h.row().draft).toBe('oat milk')
    h.ctl.cancelSearch('a')
    expect(h.row().draft).toBeNull()

    const again = h.ctl.retry('a', STORE)
    expect(h.last().term).toBe('oat milk')
    await h.last().answer(page(ids('o', 1, 3)))
    await again
    expect(h.row()).toMatchObject({ status: 'done', words: 'oat milk', error: null })
  })
})

describe('while adding to the cart', () => {
  async function ready(h: H) {
    await searched(h, page(ids('m', 1, 3), 10))
    h.ctl.toggle('a', 'm1')
  }

  /** Every search action is refused and sends nothing. */
  async function refusesAll(h: H) {
    const before = { calls: h.calls.length, row: h.row() }
    h.ctl.openSearch('a')
    await h.ctl.submitSearch('a', STORE)
    await h.ctl.originalSearch('a', STORE)
    await h.ctl.retry('a', STORE)
    await h.ctl.more('a')
    expect(h.calls).toHaveLength(before.calls)
    expect(h.row()).toBe(before.row)
  }

  it('no search and no See more while the confirmation is open or the send runs', async () => {
    const h = harness()
    await ready(h)
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    await refusesAll(h)
    const sent = h.ctl.confirmSend()
    await refusesAll(h)
    await h.adds[0].done()
    await sent
    expect(h.adds).toHaveLength(1)
  })

  it('nor while a send from another screen runs', async () => {
    const h = harness()
    await ready(h)
    h.guard.begin('another list')
    await refusesAll(h)
  })

  it('a field opened before the send does not search during it', async () => {
    const h = harness()
    await ready(h)
    h.ctl.openSearch('a')
    h.ctl.requestConfirm(false, 'PICKUP')
    await h.ctl.submitSearch('a', STORE)
    expect(h.calls).toHaveLength(2)
  })

  it('a row still searching cannot be confirmed', async () => {
    const h = harness()
    await ready(h)
    const done = submit(h, 'oat milk')
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
    expect(h.ctl.getState().phase.kind).toBe('idle')
    await h.last().answer(page(ids('o', 1, 3)))
    await done
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
  })

  it('"Send items one at a time" is not offered while a row is still searching', async () => {
    const h = harness()
    await ready(h)
    h.ctl.toggle('b', 'b1')
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    await h.adds[0].fail(new KrogerHttpError('bad_request', 400))
    await sent
    const bar = () => {
      const s = h.ctl.getState()
      const searching = s.rows.some((r) => r.status === 'loading')
      return cartBarView({ phase: s.phase, guard: h.ctl.guardState(), count: includedCount(s.rows), searched: s.searched, searching })
    }
    expect(bar()?.secondary?.action).toBe('one_by_one')
    const done = submit(h, 'oat milk')
    expect(bar()?.secondary).toBeNull()
    expect(bar()?.primary.disabled).toBe(true)
    await h.last().answer(page(ids('o', 1, 3)))
    await done
    expect(bar()?.secondary?.action).toBe('one_by_one')
  })

  it('confirming drops a page still loading, so a refused send leaves nothing spinning', async () => {
    const h = harness()
    await ready(h)
    const paging = h.ctl.more('a')
    const call = h.last()
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(true)
    expect(call.signal.aborted).toBe(true)
    const sent = h.ctl.confirmSend()
    await h.adds[0].fail(new KrogerHttpError('rate_limited', 429))
    await sent
    await call.answer(page(ids('n', 1, 3)))
    await paging
    expect(h.row().paging).toBe(false)
    expect(h.row().matches.map((m) => m.upc)).toEqual(['m1', 'm2', 'm3'])
    expect(hasMore(h.row())).toBe(true)
  })

  it('a search after an unclear add does not lift the block', async () => {
    const h = harness()
    await ready(h)
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    await h.adds[0].fail(new KrogerHttpError('timeout', undefined, true))
    await sent
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    expect(h.ctl.getState().phase.kind).toBe('uncertain')
    expect(h.guard.state()).toBe('unsure')
    expect(h.ctl.requestConfirm(false, 'PICKUP')).toBe(false)
  })

  it('a send that is added drops the typed words and results with the rows', async () => {
    const h = harness()
    await ready(h)
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    await h.adds[0].done()
    await sent
    expect(h.adds[0].upcs).toEqual(['m1'])
    expect(h.ctl.getState().rows).toEqual([])
    expect(h.memory.size).toBe(0)
  })
})

describe('the list changing before a search', () => {
  it('keeps an open field and its words while the item reads the same', () => {
    const h = harness()
    h.ctl.openSearch('a')
    h.ctl.editSearch('a', 'oat milk')
    h.ctl.openSearch('b')
    h.ctl.loadItems([ITEMS[0], { id: 'b', text: 'rye bread', checked: false }])
    expect(h.row('a').draft).toBe('oat milk')
    expect(h.row('b').draft).toBeNull()
  })

  it('does not rebuild the rows once one was searched', async () => {
    const h = harness()
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.loadItems([{ id: 'z', text: 'eggs', checked: false }])
    expect(h.ctl.getState().rows.map((r) => r.itemId)).toEqual(['a', 'b'])
    expect(visibleMatches(h.row())).toHaveLength(3)
  })
})

describe('a send of these rows', () => {
  /** Both rows searched, one product of "milk" chosen. */
  async function chosen() {
    const h = harness()
    await searched(h)
    h.ctl.toggle('a', 'm1')
    return h
  }

  it('takes no whole-list search while it is confirmed or runs, so a refusal loses nothing', async () => {
    const h = harness()
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.toggle('a', 'o1')
    h.ctl.requestConfirm(false, 'PICKUP')
    await h.ctl.search(STORE)
    const sent = h.ctl.confirmSend()
    await h.ctl.search(STORE)
    expect(h.calls).toHaveLength(1)
    expect(h.row('b').status).toBe('idle')
    await h.adds[0].fail(new KrogerHttpError('bad_request', 400))
    await sent
    expect(h.row().selectedUpc).toBe('o1')
    // Once it has ended, the rest can be searched.
    void h.ctl.search(STORE)
    await tick()
    expect(h.calls.map((c) => c.term)).toEqual(['oat milk', 'bread'])
  })

  it('takes no change of product or quantity, which its end would undo', async () => {
    const h = await chosen()
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.toggle('a', 'm2')
    h.ctl.toggle('b', 'b1')
    h.ctl.setQuantity('a', 5)
    expect([h.row().selectedUpc, h.row().quantity, h.row('b').selectedUpc]).toEqual(['m1', 1, null])
    await h.adds[0].fail(new KrogerHttpError('bad_request', 400))
    await sent
    h.ctl.toggle('b', 'b1')
    expect(h.row('b').selectedUpc).toBe('b1')
  })

  it('leaves an open field open: Cancel waits, so a refusal does not bring back a closed one', async () => {
    const h = await chosen()
    h.ctl.openSearch('b')
    h.ctl.requestConfirm(false, 'PICKUP')
    const sent = h.ctl.confirmSend()
    h.ctl.cancelSearch('b')
    expect(h.row('b').draft).not.toBeNull()
    await h.adds[0].fail(new KrogerHttpError('bad_request', 400))
    await sent
    h.ctl.cancelSearch('b')
    expect(h.row('b').draft).toBeNull()
  })
})

describe('the way back after other words failed', () => {
  it('searches the item when it was never searched', async () => {
    const h = harness()
    const failed = submit(h, 'oat milk')
    await h.last().fail()
    await failed
    const back = h.ctl.originalSearch('a', STORE)
    await h.last().answer(page(ids('m', 1, 3)))
    await back
    expect(h.calls.map((c) => c.term)).toEqual(['oat milk', 'milk'])
    expect([h.row().status, h.row().retryWords, h.shown()]).toEqual(['done', null, ['m1', 'm2', 'm3']])
  })

  it('shows the results already held without asking again', async () => {
    const h = harness()
    await searched(h)
    const failed = submit(h, 'oat milk')
    await h.last().fail()
    await failed
    await h.ctl.originalSearch('a', STORE)
    expect(h.calls).toHaveLength(3)
    expect([h.row().status, h.row().error, h.row().retryWords]).toEqual(['done', null, null])
    expect(h.shown()).toEqual(['m1', 'm2', 'm3'])
  })
})

describe('leaving the screen or the app', () => {
  it('keeps text not yet searched with through a brief inactive state, and drops it in the background', async () => {
    const h = harness()
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.openSearch('a')
    h.ctl.editSearch('a', 'soy milk')
    h.ctl.openSearch('b')
    h.ctl.editSearch('b', 'rye')
    h.ctl.background(true)
    expect([h.row().draft, h.row('b').draft]).toEqual(['soy milk', 'rye'])
    // Everything Kroger returned and everything sent to it is gone all the same.
    expect([h.row().words, h.row().matches.length, h.row().original]).toEqual([null, 0, null])
    h.ctl.background()
    expect([h.row().draft, h.row('b').draft]).toEqual([null, null])
  })

  it('drops words already searched with from a field that only repeats them', async () => {
    const h = harness()
    await typed(h, 'oat milk', page(ids('o', 1, 3)))
    h.ctl.openSearch('a')
    h.ctl.background(true)
    expect(h.row().draft).toBeNull()
  })

  it('a screen closed stops the request of a row', async () => {
    const h = harness()
    void submit(h, 'oat milk')
    h.ctl.dispose()
    expect(h.last().signal.aborted).toBe(true)
  })

  it('a send from another screen that is added stops the request of a row', async () => {
    const h = harness()
    const off = h.ctl.follow()
    void submit(h, 'oat milk')
    h.guard.begin(undefined)
    h.guard.settle({ kind: 'added', count: 1 })
    expect(h.last().signal.aborted).toBe(true)
    off()
  })
})

describe('what is said and what fails', () => {
  it('a whole-list search announces no row by itself', async () => {
    const h = harness()
    await searched(h)
    expect(h.spoken).toEqual([])
  })

  it.each(['unauthorized', 'shared_limit'] as const)('a search of one row that ends in %s does not reject', async (code) => {
    const h = harness()
    const done = submit(h, 'oat milk')
    await h.last().fail(new KrogerHttpError(code))
    await expect(done).resolves.toBeUndefined()
    const again = h.ctl.retry('a', STORE)
    await h.last().fail(new KrogerHttpError(code))
    await expect(again).resolves.toBeUndefined()
  })

  it.each(['rate_limited', 'shared_limit'] as const)('%s stops a whole search after the requests already out', async (code) => {
    const h = harness()
    h.ctl.loadItems(Array.from({ length: 8 }, (_, i) => ({ id: `i${i}`, text: `thing ${i}`, checked: false })))
    const done = h.ctl.search(STORE)
    await tick()
    await h.calls[0].fail(new KrogerHttpError(code))
    await h.calls[1].answer(page([]))
    await h.calls[2].answer(page([]))
    await done
    expect(h.calls).toHaveLength(3)
    expect(h.ctl.getState().searching).toBe(false)
  })
})

it('a chosen product kept from an earlier search is not listed again when a later page brings it', async () => {
  const h = harness()
  await searched(h)
  h.ctl.toggle('a', 'm1')
  await typed(h, 'oat milk', page(ids('o', 1, 3), 10))
  const more = h.ctl.more('a')
  await h.last().answer(page([p('m1'), ...ids('o', 4, 6)]))
  await more
  expect(h.shown()).toEqual(['m1', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6'])
})
