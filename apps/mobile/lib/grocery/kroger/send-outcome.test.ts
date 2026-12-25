/**
 * What a send says for each outcome and reason, and what the bottom bar shows for it (issue #412).
 */
import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import { parseProducts } from './match'
import {
  IDLE,
  addedMessage,
  ambiguousCartFailure,
  beginConfirm,
  canAdd,
  unmarked,
  withEarlier,
  cartBarView,
  describeCartFailure,
  newRow,
  performOneByOne,
  sendingMessage,
  setQuantity,
  toggleSelect,
  uncertainMessage,
  withResults,
  type AddToCart,
  type SendPhase,
  type SendRow,
} from './send-state'
import { PRODUCTS_RESPONSE } from './testing/fixtures'

const products = parseProducts(PRODUCTS_RESPONSE)
const row = (id: string, i: number): SendRow => setQuantity(toggleSelect(withResults(newRow(id, `item ${id}`), products.slice(0, 3), undefined), products[i].upc), 1)
const view = (phase: SendPhase, over: Partial<Parameters<typeof cartBarView>[0]> = {}) => cartBarView({ phase, guard: 'free', count: 19, searched: true, searching: false, ...over })

describe('the result texts', () => {
  it('says how many items were added', () => {
    expect(addedMessage(19)).toBe('Added 19 items to your Kroger cart.')
    expect(addedMessage(1)).toBe('Added 1 item to your Kroger cart.')
  })

  it.each([
    [{ kind: 'timeout' as const }, 'Kroger did not answer in time. Your 19 items are probably in the cart. Check your Kroger cart before adding again.'],
    [{ kind: 'network' as const }, 'The connection failed before Kroger answered. Your 19 items are possibly in the cart. Check your Kroger cart before adding again.'],
    [{ kind: 'cancelled' as const }, 'The request stopped before Kroger answered. Your 19 items are possibly in the cart. Check your Kroger cart before adding again.'],
    [{ kind: 'server' as const, status: 503 }, 'Kroger had a server error (503) and did not confirm. Your 19 items are possibly in the cart. Check your Kroger cart before adding again.'],
  ])('an unclear answer by reason: %o', (failure, text) => {
    expect(uncertainMessage({ failure, count: 19 })).toBe(text)
    expect(text).not.toMatch(/\bAdded\b/)
  })

  it('speaks of one item as one, and gives no reason it does not know', () => {
    expect(uncertainMessage({ failure: { kind: 'timeout' }, count: 1 })).toContain('Your item is probably in the cart.')
    expect(uncertainMessage()).toBe('Kroger did not confirm your last add. Your items are possibly in the cart. Check your Kroger cart before adding again.')
  })

  it('says how many were confirmed when a one-at-a-time send stops halfway', () => {
    expect(uncertainMessage({ failure: { kind: 'network' }, count: 1, halted: { confirmed: 7, total: 19, refused: 2, unsent: 9 } })).toBe(
      'Kroger confirmed 7 of 19 items. The connection failed before Kroger answered. 1 more item is possibly in the cart. Kroger did not accept 2. 9 were not sent. Check your Kroger cart before adding again.'
    )
    expect(uncertainMessage({ failure: { kind: 'timeout' }, count: 2, halted: { confirmed: 0, total: 3, refused: 0, unsent: 1 } })).toBe(
      'Kroger confirmed 0 of 3 items. Kroger did not answer in time. 2 more items are probably in the cart. 1 was not sent. Check your Kroger cart before adding again.'
    )
  })

  it('shows progress', () => {
    expect(sendingMessage(19)).toBe('Adding 19 items to your Kroger cart. This can take a minute or more. Keep OpenSlate open.')
    expect(sendingMessage(19, { at: 3, total: 19 })).toBe('Adding item 3 of 19 to your Kroger cart. Keep OpenSlate open.')
  })
})

describe('the kind of failure', () => {
  it('is unclear only when Kroger may have applied the add', () => {
    expect(ambiguousCartFailure(new KrogerHttpError('cancelled', undefined, true))).toEqual({ kind: 'cancelled' })
    expect(ambiguousCartFailure(new KrogerHttpError('server', 502, true))).toEqual({ kind: 'server', status: 502 })
    expect(ambiguousCartFailure(new KrogerHttpError('timeout'))).toBeNull()
    expect(ambiguousCartFailure(new KrogerHttpError('bad_request', 400))).toBeNull()
    expect(ambiguousCartFailure(new Error('x'))).toBeNull()
  })
  it('is logged as its code and status only', () => {
    expect(describeCartFailure(new KrogerHttpError('timeout', undefined, true))).toBe('timeout')
    expect(describeCartFailure(new KrogerHttpError('server', 503, true))).toBe('HTTP 503 (server)')
    expect(describeCartFailure(new Error('Bearer SECRET'))).toBe('unexpected error')
  })
})

describe('a one-at-a-time send that stops on a clear refusal', () => {
  const run = async (script: Array<'ok' | KrogerHttpError>) => {
    const add: AddToCart = async () => {
      const next = script.shift() ?? 'ok'
      if (next !== 'ok') throw next
    }
    const progress: string[] = []
    const out = await performOneByOne(add, [row('a', 0), row('b', 1), row('c', 2)], 'PICKUP', { onProgress: (at, total) => progress.push(`${at}/${total}`) })
    return { out, progress }
  }

  it('says how many were added before it stopped', async () => {
    const { out, progress } = await run(['ok', new KrogerHttpError('rate_limited', 429)])
    expect(out.phase).toEqual({
      kind: 'rejected',
      oneByOne: false,
      confirmed: 1,
      total: 3,
      message: `Added 1 of 3 items to your Kroger cart. The rest were not added. ${new KrogerHttpError('rate_limited').message}`,
    })
    expect(progress).toEqual(['1/3', '2/3'])
  })

  it('has no count to give when nothing was added', async () => {
    const { out } = await run([new KrogerHttpError('unauthorized', 401)])
    expect(out.phase).toEqual({ kind: 'rejected', oneByOne: false, message: new KrogerHttpError('unauthorized').message })
  })
})

describe('two list items that chose the same product are one line, counted as two items', () => {
  // a and b chose the same product; c and d their own.
  const rows = () => [row('a', 0), row('b', 0), row('c', 1), row('d', 2)]
  const run = async (script: Array<'ok' | KrogerHttpError>) => {
    const add: AddToCart = async () => {
      const next = script.shift() ?? 'ok'
      if (next !== 'ok') throw next
    }
    const progress: string[] = []
    const out = await performOneByOne(add, rows(), 'PICKUP', { onProgress: (at, total) => progress.push(`${at}/${total}`) })
    return { out, progress }
  }
  const timeout = () => new KrogerHttpError('timeout', undefined, true)

  it('confirmed counts both', async () => {
    const { out, progress } = await run(['ok', timeout()])
    expect(out.phase).toMatchObject({ count: 1, halted: { confirmed: 2, total: 4, refused: 0, unsent: 1 } })
    expect(progress).toEqual(['1/4', '3/4'])
  })
  it('in doubt counts both', async () => {
    const { out } = await run([timeout()])
    expect(out.phase).toMatchObject({ count: 2, halted: { confirmed: 0, total: 4, refused: 0, unsent: 2 } })
  })
  it('refused counts both', async () => {
    const { out, progress } = await run([new KrogerHttpError('bad_request', 400), 'ok', timeout()])
    expect(out.phase).toMatchObject({ count: 1, halted: { confirmed: 1, total: 4, refused: 2, unsent: 0 } })
    expect(progress).toEqual(['1/4', '3/4', '4/4'])
  })
})

describe('stopping in the background, and what is said about a partly added send', () => {
  it('sends the first line, then stops before the next, counting what was not sent', async () => {
    let calls = 0
    const out = await performOneByOne(async () => void calls++, [row('a', 0), row('b', 1), row('c', 2)], 'PICKUP', { shouldStop: () => true })
    expect(calls).toBe(1)
    expect(out.phase).toEqual({ kind: 'partly', confirmed: 1, total: 3, stopped: { refused: 0, unsent: 2 } })
  })

  it('says why it stopped, how many were added and that the list shows all of them again', () => {
    expect(view({ kind: 'partly', confirmed: 2, total: 5, stopped: { refused: 1, unsent: 2 } }, { guard: 'unsure', searched: false, count: 0 })).toMatchObject({
      tone: 'warning',
      title: 'Added 2 of 5 items to your Kroger cart.',
      detail: 'Sending stopped because OpenSlate went to the background. Kroger did not accept 1. 2 were not sent. The list shows all of them again, so check your Kroger cart before adding more.',
      primary: { action: 'view' },
      secondary: { action: 'acknowledge', label: 'I checked my Kroger cart' },
    })
    expect(view({ kind: 'partly', confirmed: 2, total: 3 }, { guard: 'unsure' })).toMatchObject({
      title: 'Added 2 of 3 items to your Kroger cart.',
      detail: 'The list shows all of them again, so check your Kroger cart before adding more.',
    })
    expect(view({ kind: 'partly', confirmed: 0, total: 3 })?.title).toBe('Added none of the 3 items to your Kroger cart.')
  })

  it('blocks Add by itself, even with a free guard', () => {
    const partly: SendPhase = { kind: 'partly', confirmed: 1, total: 2 }
    expect(canAdd(partly, 2, false, 'free')).toBe(false)
    expect(beginConfirm(partly, 2, false, 'free').proceed).toBe(false)
    expect(beginConfirm(partly, 2, true, 'free').proceed).toBe(false)
  })

  it('offers the one-at-a-time send for the rest when that can help', () => {
    const phase: SendPhase = { kind: 'rejected', message: 'm', oneByOne: true, confirmed: 2, total: 4 }
    expect(view(phase, { count: 2 })).toMatchObject({ primary: { action: 'view' }, secondary: { action: 'one_by_one' } })
  })
})

describe('what was added earlier is kept in the result of adding the rest', () => {
  const earlier = { confirmed: 2, total: 3 }

  it('a refused batch has no total of its own: the original one stays', () => {
    expect(withEarlier(earlier, { kind: 'rejected', message: 'No.', oneByOne: false })).toEqual({
      kind: 'rejected',
      message: '2 items were added earlier. No.',
      oneByOne: false,
      confirmed: 2,
      total: 3,
    })
    expect(withEarlier(earlier, { kind: 'rejected', message: 'No.', oneByOne: false, confirmed: 2, total: 2 })).toMatchObject({ confirmed: 4, total: 4 })
  })

  it('a stopped send of the rest counts both', () => {
    const stopped = { refused: 0, unsent: 1 }
    expect(withEarlier(earlier, { kind: 'partly', confirmed: 1, total: 2, stopped })).toEqual({ kind: 'partly', confirmed: 3, total: 4, stopped })
    // Only one of what was left was chosen again: the original total stays.
    expect(withEarlier({ confirmed: 2, total: 5 }, { kind: 'partly', confirmed: 0, total: 1, stopped })).toMatchObject({ confirmed: 2, total: 5 })
  })

  it.each<[string, SendPhase, string]>([
    ['a batch', { kind: 'uncertain', failure: { kind: 'timeout' }, count: 1 }, '2 items were added earlier. Kroger did not answer in time. Your item is probably in the cart.'],
    [
      'a one-at-a-time send',
      { kind: 'uncertain', failure: { kind: 'network' }, count: 1, halted: { confirmed: 0, total: 1, refused: 0, unsent: 0 } },
      '2 items were added earlier. Kroger confirmed 0 of 1 item. The connection failed before Kroger answered.',
    ],
  ])('says so when the rest ends without an answer (%s)', (_name, next, start) => {
    const phase = withEarlier(earlier, next)
    expect(view(phase, { guard: 'unsure' })?.detail?.startsWith(start)).toBe(true)
  })

  it('counts refused items apart from unsent ones when a send stops', async () => {
    const add: AddToCart = async (lines) => {
      if (lines[0].upc === row('a', 0).selectedUpc) throw new KrogerHttpError('bad_request', 400)
    }
    let asked = 0
    const out = await performOneByOne(add, [row('a', 0), row('b', 1), row('c', 2), row('d', 2)], 'PICKUP', { shouldStop: () => ++asked > 1 })
    expect(out.phase).toEqual({ kind: 'partly', confirmed: 1, total: 4, stopped: { refused: 1, unsent: 2 } })
  })

  it('points at marked rows only where there are marks', async () => {
    const out = await performOneByOne(async () => Promise.reject(new KrogerHttpError('bad_request', 400)), [row('a', 0), row('b', 1)], 'PICKUP')
    expect(out.phase).toMatchObject({ message: 'Kroger did not accept any of the items. They are marked below.' })
    expect(unmarked(out.phase)).toMatchObject({ kind: 'rejected', message: 'Kroger did not accept any of the items.', oneByOne: false })
  })
})

describe('the bottom bar', () => {
  it('is hidden before the first Search, and offers Add after it', () => {
    expect(view(IDLE, { searched: false })).toBeNull()
    expect(view(IDLE)).toMatchObject({ tone: 'none', title: null, detail: null, secondary: null, primary: { action: 'add', label: 'Add 19 to Kroger cart', disabled: false } })
    expect(view(IDLE, { count: 0 })?.primary).toMatchObject({ disabled: true, spokenLabel: 'Add to Kroger cart. Include at least one product first.' })
    expect(view(IDLE, { searching: true })?.primary.disabled).toBe(true)
  })

  it('does not change under the open confirmation', () => {
    expect(view({ kind: 'confirming', back: IDLE })?.primary).toMatchObject({ action: 'add', disabled: true })
  })

  it('shows progress with Add disabled while sending, even after the rows were wiped', () => {
    const bar = view({ kind: 'sending', count: 19 }, { guard: 'in_flight', count: 0, searched: false })
    expect(bar).toMatchObject({ tone: 'progress', detail: sendingMessage(19), primary: { action: 'add', label: 'Add 19 to Kroger cart', disabled: true, busy: true } })
    // A screen opened again while the send of an earlier one is still running.
    expect(view(IDLE, { guard: 'in_flight', searched: false, count: 0 })?.primary).toMatchObject({ disabled: true, busy: true, spokenLabel: 'Adding to Kroger cart' })
  })

  it('turns into View cart after a confirmed add, with Done', () => {
    expect(view({ kind: 'added', count: 19 }, { searched: false, count: 0 })).toMatchObject({
      tone: 'success',
      title: 'Added 19 items to your Kroger cart.',
      detail: 'Nothing has been bought. Check out in your cart when you are ready.',
      primary: { action: 'view', label: 'View Kroger cart', disabled: false },
      secondary: { action: 'done', label: 'Done' },
    })
  })

  it.each([
    ['timeout', { kind: 'timeout' as const }],
    ['network', { kind: 'network' as const }],
    ['cancelled', { kind: 'cancelled' as const }],
    ['server', { kind: 'server' as const, status: 500 }],
  ])('turns into View cart after an unclear answer (%s), with the acknowledgement', (_n, failure) => {
    expect(view({ kind: 'uncertain', failure, count: 19 }, { guard: 'unsure', searched: false, count: 0 })).toMatchObject({
      tone: 'warning',
      title: 'Kroger did not confirm',
      detail: uncertainMessage({ failure, count: 19 }),
      primary: { action: 'view', label: 'View Kroger cart' },
      secondary: { action: 'acknowledge', label: 'I checked my Kroger cart' },
    })
  })

  it('does the same on a screen opened again while the guard is still unsure', () => {
    // Such a block has nothing of its own to report (it can come from another list), so no counts and no claim.
    expect(view(IDLE, { guard: 'unsure', searched: false })).toMatchObject({
      title: 'Check your Kroger cart',
      detail: 'Kroger may already have items from an earlier send. Check your Kroger cart before adding again.',
      primary: { action: 'view' },
      secondary: { action: 'acknowledge' },
    })
  })

  it('keeps Add after a refusal that added nothing, and offers one at a time when that can help', () => {
    expect(view({ kind: 'rejected', message: 'm', oneByOne: true })).toMatchObject({
      tone: 'error',
      detail: 'm',
      primary: { action: 'add', disabled: false },
      secondary: { action: 'one_by_one', label: 'Send items one at a time' },
    })
    expect(view({ kind: 'rejected', message: 'm', oneByOne: false })?.secondary).toBeNull()
  })

  it('leads with View cart after a partly added send, with the rest still addable above it', () => {
    const phase: SendPhase = { kind: 'rejected', message: 'm', oneByOne: false, confirmed: 3 }
    expect(view(phase, { count: 16 })).toMatchObject({ primary: { action: 'view' }, secondary: { action: 'add', label: 'Add 16 to Kroger cart' } })
    expect(view(phase, { count: 0 })).toMatchObject({ primary: { action: 'view' }, secondary: null })
  })
})
