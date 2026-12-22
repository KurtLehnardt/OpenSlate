import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import { parseProducts } from './match'
import {
  IDLE,
  NOTHING_INCLUDED_MESSAGE,
  REJECTED_ITEM_MESSAGE,
  beginConfirm,
  beginSend,
  cancelConfirm,
  confirmMessage,
  newRow,
  performOneByOne,
  rowsToSearch,
  setQuantity,
  settleAborted,
  showSearch,
  toggleSelect,
  withResults,
  wipeRows,
  type AddToCart,
  type SendPhase,
  type SendRow,
} from './send-state'
import { PRODUCTS_RESPONSE } from './testing/fixtures'

const products = parseProducts(PRODUCTS_RESPONSE)
const row = (id: string, i: number): SendRow => setQuantity(toggleSelect(withResults(newRow(id, `item ${id}`), products.slice(0, 3), undefined), products[i].upc), 1)
const rejected: SendPhase = { kind: 'rejected', message: 'm', oneByOne: true }

describe('Send items one at a time asks first', () => {
  it('goes through the confirmation, which carries the one-at-a-time flag into the send', () => {
    const c = beginConfirm(rejected, 2, true)
    expect(c.proceed).toBe(true)
    expect(c.phase).toMatchObject({ kind: 'confirming', oneByOne: true })
    const s = beginSend(c.phase)
    expect(s).toMatchObject({ proceed: true, oneByOne: true, phase: { kind: 'sending' } })
    // A second tap while the alert is open does nothing.
    expect(beginConfirm(c.phase, 2, true).proceed).toBe(false)
  })
  it('needs at least one included item', () => {
    expect(beginConfirm(rejected, 0, true).proceed).toBe(false)
  })
  it('is offered only after a batch was rejected with the split offer', () => {
    expect(beginConfirm(IDLE, 2, true).proceed).toBe(false)
    expect(beginConfirm({ kind: 'rejected', message: 'm', oneByOne: false }, 2, true).proceed).toBe(false)
    expect(beginConfirm({ kind: 'uncertain' }, 2, true).proceed).toBe(false)
  })
  it('Cancel returns to the rejected phase, so the one-at-a-time button is still there', () => {
    const c = beginConfirm(rejected, 2, true).phase
    expect(cancelConfirm(c)).toEqual(rejected)
    expect(cancelConfirm(beginConfirm(IDLE, 1).phase)).toEqual(IDLE)
  })
  it('the confirmation says each item is sent separately', () => {
    const store = { locationId: '01400376', name: 'Kroger Landen' }
    expect(confirmMessage(store, 'PICKUP', true)).toContain('Each item is sent to Kroger separately.')
    expect(confirmMessage(store, 'PICKUP')).not.toContain('separately')
  })
  it('with nothing included it neither reports "Added 0 items" nor clears the rows', async () => {
    let calls = 0
    const add: AddToCart = async () => void calls++
    const rows = [withResults(newRow('a', 'milk'), products.slice(0, 2), undefined)]
    const out = await performOneByOne(add, rows, 'PICKUP')
    expect(calls).toBe(0)
    expect(out.rows).toEqual(rows)
    expect(out.phase).toEqual({ kind: 'rejected', message: NOTHING_INCLUDED_MESSAGE, oneByOne: false })
    expect(JSON.stringify(out.phase)).not.toContain('Added 0')
  })
})

describe('changing the choice clears the rejected mark', () => {
  const marked: SendRow = { ...withResults(newRow('a', 'milk'), products.slice(0, 2), undefined), rejected: true, error: REJECTED_ITEM_MESSAGE }
  it('on selecting another product and on tapping the included one', () => {
    const picked = toggleSelect(marked, products[0].upc)
    expect(picked).toMatchObject({ rejected: false, error: null, selectedUpc: products[0].upc })
    expect(toggleSelect(picked, products[0].upc)).toMatchObject({ rejected: false, selectedUpc: null })
  })
  it('keeps an ordinary search error alone', () => {
    const r = toggleSelect({ ...marked, rejected: false, error: 'x' }, products[0].upc)
    expect(r.error).toBe('x')
  })
})

describe('a stopped search does not leave rows spinning', () => {
  it('returns loading rows to idle and shows Search again for them', () => {
    const rows: SendRow[] = [
      { ...newRow('a', 'whole milk'), status: 'loading' },
      { ...newRow('b', 'eggs'), status: 'loading' },
      withResults(newRow('c', 'bread'), products.slice(0, 1), undefined),
      { ...newRow('d', 'butter'), status: 'error', error: 'Kroger refused' },
      newRow('e', 'x'),
    ]
    expect(rows[4].status).toBe('too_short')
    const settled = settleAborted(rows)
    expect(settled.map((r) => r.status)).toEqual(['idle', 'idle', 'done', 'error', 'too_short'])
    expect(showSearch(settled)).toBe(true)
    expect(rowsToSearch(settled).map((r) => r.itemId)).toEqual(['a', 'b'])
  })
  it('hides Search when every row was searched or cannot be', () => {
    expect(showSearch([withResults(newRow('c', 'bread'), [], undefined), newRow('e', 'x')])).toBe(false)
    expect(showSearch([])).toBe(false)
  })
})

describe('leaving the foreground wipes the rows', () => {
  it('drops matches, choices, suggestions and marks, keeping only the list item text', () => {
    const picked = { ...row('a', 0), suggestedUpc: products[1].upc, rejected: true, error: 'x' }
    const wiped = wipeRows([picked, newRow('e', 'x')])
    expect(wiped).toEqual([newRow('a', 'item a'), newRow('e', 'x')])
    expect(JSON.stringify(wiped)).not.toContain(products[0].upc)
  })
})

describe('the token endpoint 401 message', () => {
  it('is not the circular "connect again"', () => {
    const e = new KrogerHttpError('bad_credentials', 401)
    expect(e.message).toBe('Kroger did not accept your client id or secret. Check them in More > Tasks & meals > Grocery store.')
    expect(e.message).not.toMatch(/Connect again/)
  })
})
