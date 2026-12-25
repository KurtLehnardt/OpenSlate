import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import { parseProducts, type KrogerProduct } from './match'
import {
  IDLE,
  ONE_BY_ONE_LABEL,
  REJECTED_ITEM_MESSAGE,
  acknowledgeUncertain,
  beginConfirm,
  beginSend,
  canAdd,
  cancelConfirm,
  cartLines,
  confirmMessage,
  newRow,
  performOneByOne,
  performSend,
  rowsForItems,
  searchingLabel,
  setQuantity,
  toggleSelect,
  withResults,
  type AddToCart,
  type SendPhase,
  type SendRow,
} from './send-state'
import { PRODUCTS_RESPONSE } from './testing/fixtures'

const products = parseProducts(PRODUCTS_RESPONSE)
const row = (id: string, productIndex: number, quantity = 1): SendRow =>
  setQuantity(toggleSelect(withResults(newRow(id, `item ${id}`), products.slice(0, 3), undefined), products[productIndex].upc), quantity)

/** An add function that answers from a script and records each call. */
function scripted(script: Array<'ok' | KrogerHttpError>) {
  const calls: string[][] = []
  const add: AddToCart = async (lines) => {
    calls.push(lines.map((l) => l.upc))
    const next = script.shift() ?? 'ok'
    if (next !== 'ok') throw next
  }
  return { add, calls }
}

const timeout = () => new KrogerHttpError('timeout', undefined, true)
const network = () => new KrogerHttpError('network', undefined, true)
const server = () => new KrogerHttpError('server', 503, true)
const bad = () => new KrogerHttpError('bad_request', 400)

describe('one confirmation and one send at a time', () => {
  it('a second tap on Add while the alert is open does not open a second alert', () => {
    const first = beginConfirm(IDLE, 2)
    expect(first.proceed).toBe(true)
    const second = beginConfirm(first.phase, 2)
    expect(second.proceed).toBe(false)
    expect(second.phase).toMatchObject({ kind: 'confirming' })
  })

  it('cancelling the alert makes Add work again', () => {
    const open = beginConfirm(IDLE, 1).phase
    expect(cancelConfirm(open)).toEqual(IDLE)
    expect(beginConfirm(cancelConfirm(open), 1).proceed).toBe(true)
  })

  it('only the open confirmation can start a send, so a double press on Add in the alert sends once', () => {
    const open = beginConfirm(IDLE, 1).phase
    const first = beginSend(open)
    expect(first.proceed).toBe(true)
    expect(first.phase).toEqual({ kind: 'sending' })
    expect(beginSend(first.phase).proceed).toBe(false)
  })

  it('a stale second alert cannot start a send after the first one finished', () => {
    expect(beginSend({ kind: 'added', count: 1 }).proceed).toBe(false)
    expect(beginSend(IDLE).proceed).toBe(false)
    expect(beginSend({ kind: 'uncertain' }).proceed).toBe(false)
  })

  it('does not open a confirmation with nothing included', () => {
    expect(beginConfirm(IDLE, 0).proceed).toBe(false)
  })

  it('Add is disabled while sending, searching, unsure, and with nothing included', () => {
    expect(canAdd(IDLE, 1, false)).toBe(true)
    expect(canAdd({ kind: 'rejected', message: 'm', oneByOne: false }, 1, false)).toBe(true)
    expect(canAdd(IDLE, 0, false)).toBe(false)
    expect(canAdd(IDLE, 1, true)).toBe(false)
    expect(canAdd({ kind: 'sending' }, 1, false)).toBe(false)
    expect(canAdd({ kind: 'confirming' }, 1, false)).toBe(false)
    expect(canAdd({ kind: 'uncertain' }, 1, false)).toBe(false)
    expect(canAdd({ kind: 'added', count: 1 }, 1, false)).toBe(false)
  })
})

describe('a send whose outcome is unknown', () => {
  it.each([
    ['a timeout', timeout, { kind: 'timeout' }],
    ['a dropped connection', network, { kind: 'network' }],
    ['a server error', server, { kind: 'server', status: 503 }],
  ])('%s leaves Add disabled until the user acknowledges, and keeps the reason', async (_name, make, failure) => {
    const { add, calls } = scripted([make()])
    const out = await performSend(add, [row('a', 0)], 'PICKUP')
    expect(out.phase).toEqual({ kind: 'uncertain', failure, count: 1 })
    expect(out.rows).toHaveLength(1)
    expect(canAdd(out.phase, 1, false)).toBe(false)
    expect(beginConfirm(out.phase, 1).proceed).toBe(false)
    expect(calls).toHaveLength(1)
    const ack = acknowledgeUncertain(out.phase)
    expect(ack).toEqual(IDLE)
    expect(canAdd(ack, 1, false)).toBe(true)
  })

  it('acknowledging does nothing in any other phase', () => {
    const sending: SendPhase = { kind: 'sending' }
    expect(acknowledgeUncertain(sending)).toBe(sending)
  })
})

describe('a send Kroger answered', () => {
  it('success clears the rows and counts the included items', async () => {
    const { add, calls } = scripted(['ok'])
    const out = await performSend(add, [row('a', 0), row('b', 1)], 'DELIVERY')
    expect(out).toEqual({ phase: { kind: 'added', count: 2 }, rows: [] })
    expect(calls).toEqual([[products[0].upc, products[1].upc]])
  })

  it('sign-in and limit errors are plain failures, not unknown outcomes, and Add stays available', async () => {
    for (const err of [new KrogerHttpError('unauthorized', 401), new KrogerHttpError('rate_limited', 429), new KrogerHttpError('forbidden', 403)]) {
      const out = await performSend(scripted([err]).add, [row('a', 0)], 'PICKUP')
      expect(out.phase.kind).toBe('rejected')
      expect(out.phase).toMatchObject({ oneByOne: false })
      expect(canAdd(out.phase, 1, false)).toBe(true)
    }
  })

  it('a 400 on several lines offers to send the items one at a time', async () => {
    const out = await performSend(scripted([bad()]).add, [row('a', 0), row('b', 1)], 'PICKUP')
    expect(out.phase).toMatchObject({ kind: 'rejected', oneByOne: true })
    expect(ONE_BY_ONE_LABEL).toBe('Send items one at a time')
  })

  it('a 400 on a single line has nothing to split', async () => {
    const out = await performSend(scripted([bad()]).add, [row('a', 0)], 'PICKUP')
    expect(out.phase).toMatchObject({ kind: 'rejected', oneByOne: false })
  })
})

describe('sending one at a time', () => {
  it('adds what Kroger accepts, marks what it refuses, and keeps only the refused rows', async () => {
    const { add, calls } = scripted(['ok', bad(), 'ok'])
    const rows = [row('a', 0), row('b', 1), row('c', 2)]
    const out = await performOneByOne(add, rows, 'PICKUP')
    expect(calls).toEqual([[products[0].upc], [products[1].upc], [products[2].upc]])
    expect(out.phase).toMatchObject({ kind: 'rejected', oneByOne: false })
    expect((out.phase as { message: string }).message).toContain('Added 2 items')
    expect(out.rows.map((r) => r.itemId)).toEqual(['b'])
    expect(out.rows[0]).toMatchObject({ rejected: true, selectedUpc: null, error: REJECTED_ITEM_MESSAGE })
  })

  it('when everything is accepted it ends as added', async () => {
    const out = await performOneByOne(scripted(['ok', 'ok']).add, [row('a', 0), row('b', 1)], 'PICKUP')
    expect(out).toEqual({ phase: { kind: 'added', count: 2 }, rows: [] })
  })

  it('when every line is refused all rows are marked and none is dropped', async () => {
    const out = await performOneByOne(scripted([bad(), bad()]).add, [row('a', 0), row('b', 1)], 'PICKUP')
    expect(out.rows.map((r) => r.rejected)).toEqual([true, true])
    expect((out.phase as { message: string }).message).toContain('did not accept any')
  })

  it('stops at an unknown outcome and does not send the remaining lines', async () => {
    const { add, calls } = scripted(['ok', timeout()])
    const out = await performOneByOne(add, [row('a', 0), row('b', 1), row('c', 2)], 'PICKUP')
    expect(out.phase).toEqual({ kind: 'uncertain', failure: { kind: 'timeout' }, count: 1, halted: { confirmed: 1, total: 3, refused: 0, unsent: 1 } })
    expect(calls).toHaveLength(2)
    expect(out.rows.map((r) => r.itemId)).toEqual(['b', 'c'])
    expect(canAdd(out.phase, 2, false)).toBe(false)
  })

  it('stops at a sign-in error instead of failing every line the same way', async () => {
    const { add, calls } = scripted([new KrogerHttpError('unauthorized', 401)])
    const out = await performOneByOne(add, [row('a', 0), row('b', 1)], 'PICKUP')
    expect(calls).toHaveLength(1)
    expect(out.phase.kind).toBe('rejected')
    expect(out.rows).toHaveLength(2)
  })
})

describe('quantities when two items chose the same product', () => {
  const capped: KrogerProduct = { ...products[0], maxQuantity: 4 }
  const mk = (id: string, q: number): SendRow => {
    const r = withResults(newRow(id, `item ${id}`), [capped], undefined)
    return setQuantity(toggleSelect(r, capped.upc), q)
  }
  it('never goes past the product maximum when merged', () => {
    expect(cartLines([mk('a', 3), mk('b', 3)])).toEqual([{ upc: capped.upc, quantity: 4 }])
  })
})

describe('nothing happens before the user asks', () => {
  it('new rows are idle with no matches and nothing included, so nothing is searched or sent until Search and the confirmation', () => {
    const { rows } = rowsForItems([{ id: 'a', text: 'whole milk', checked: false }])
    expect(rows.map((r) => [r.status, r.matches.length, r.selectedUpc])).toEqual([['idle', 0, null]])
    expect(cartLines(rows)).toEqual([])
    expect(beginConfirm(IDLE, 0).proceed).toBe(false)
  })
  it('the spinner row has a spoken label naming the item', () => {
    expect(searchingLabel('whole milk')).toBe('Searching Kroger for whole milk')
  })
})

describe('the confirmation text', () => {
  it('says prices are for the chosen store and the cart uses the Kroger account store', () => {
    const msg = confirmMessage({ locationId: '01400376', name: 'Kroger Landen' }, 'PICKUP')
    expect(msg).toContain('Prices shown are for Kroger Landen; your Kroger cart uses the store set in your Kroger account.')
  })
})
