import { describe, expect, it } from 'vitest'
import { parseProducts, type KrogerProduct } from './match'
import {
  MAX_ITEMS_PER_VISIT,
  addedMessage,
  cartButtonLabel,
  cartLines,
  clampQuantity,
  confirmMessage,
  confirmTitle,
  includedCount,
  newRow,
  rowsForItems,
  setQuantity,
  toggleSelect,
  withResults,
} from './send-state'
import { PRODUCTS_RESPONSE } from './testing/fixtures'

const products = parseProducts(PRODUCTS_RESPONSE)
const ready = (text = 'milk', suggested?: string) => withResults(newRow('i1', text), products.slice(0, 3), suggested)

describe('rows', () => {
  it('make one row per unchecked item, skipping checked and blank ones', () => {
    const { rows } = rowsForItems([
      { id: 'a', text: 'milk', checked: false },
      { id: 'b', text: 'eggs', checked: true },
      { id: 'c', text: '  ', checked: false },
      { id: 'd', text: 'bread', checked: false },
    ])
    expect(rows.map((r) => r.itemId)).toEqual(['a', 'd'])
  })
  it('caps the visit at 50 items and says how many were left out', () => {
    const items = Array.from({ length: 55 }, (_, i) => ({ id: `i${i}`, text: `item ${i}`, checked: false }))
    const { rows, skipped } = rowsForItems(items)
    expect(rows).toHaveLength(MAX_ITEMS_PER_VISIT)
    expect(skipped).toBe(5)
  })
  it('marks an item that is too short to search', () => {
    expect(newRow('x', 'ab').status).toBe('too_short')
    expect(newRow('x', 'milk').status).toBe('idle')
  })
})

describe('confirming each item', () => {
  it('includes nothing until a product is tapped, even when a choice is suggested', () => {
    const row = ready('milk', products[1].upc)
    expect(row.selectedUpc).toBeNull()
    expect(row.suggestedUpc).toBe(products[1].upc)
    expect(includedCount([row])).toBe(0)
    expect(cartLines([row])).toEqual([])
  })
  it('includes a tapped product and leaves it out when tapped again', () => {
    let row = toggleSelect(ready(), products[0].upc)
    expect(includedCount([row])).toBe(1)
    row = toggleSelect(row, products[0].upc)
    expect(includedCount([row])).toBe(0)
  })
  it('switches to another product when a different one is tapped', () => {
    const row = toggleSelect(toggleSelect(ready(), products[0].upc), products[1].upc)
    expect(row.selectedUpc).toBe(products[1].upc)
  })
  it('ignores a tap on a product that is not one of the matches', () => {
    expect(toggleSelect(ready(), 'nope').selectedUpc).toBeNull()
  })
  it('ignores a suggestion that is not among the new matches', () => {
    expect(ready('milk', 'gone').suggestedUpc).toBeNull()
  })
})

describe('quantity', () => {
  const capped: KrogerProduct = { ...products[0], maxQuantity: 10 }
  it('is at least 1 and at most the product limit, or 99', () => {
    expect(clampQuantity(capped, 0)).toBe(1)
    expect(clampQuantity(capped, 50)).toBe(10)
    expect(clampQuantity(undefined, 500)).toBe(99)
    expect(clampQuantity(capped, 2.9)).toBe(2)
    expect(clampQuantity(capped, Number.NaN)).toBe(1)
  })
  it('is set on the included product', () => {
    const row = setQuantity(toggleSelect(ready(), products[0].upc), 4)
    expect(row.quantity).toBe(4)
    expect(cartLines([row])).toEqual([{ upc: products[0].upc, quantity: 4 }])
  })
})

describe('what is sent', () => {
  it('has one line per included item, with the chosen upc', () => {
    const a = setQuantity(toggleSelect(ready('milk'), products[0].upc), 2)
    const b = toggleSelect(withResults(newRow('i2', 'milk 2'), products.slice(0, 3), undefined), products[2].upc)
    const c = ready('skipped')
    expect(cartLines([a, b, c])).toEqual([
      { upc: products[0].upc, quantity: 2 },
      { upc: products[2].upc, quantity: 1 },
    ])
  })
  it('adds the quantities when two items chose the same product', () => {
    const a = setQuantity(toggleSelect(ready('milk'), products[0].upc), 3)
    const b = setQuantity(toggleSelect(withResults(newRow('i2', 'whole milk'), products.slice(0, 3), undefined), products[0].upc), 2)
    expect(cartLines([a, b])).toEqual([{ upc: products[0].upc, quantity: 5 }])
  })
  it('words the button, the confirmation and the result', () => {
    expect(cartButtonLabel(3)).toBe('Add 3 to Kroger cart')
    expect(confirmTitle(1)).toBe('Add 1 item to your Kroger cart?')
    expect(confirmTitle(2)).toBe('Add 2 items to your Kroger cart?')
    const msg = confirmMessage({ locationId: '01400376', name: 'Kroger Landen', chain: null, addressLine: '' }, 'PICKUP')
    expect(msg).toContain('your own Kroger cart')
    expect(msg).toContain('Kroger Landen')
    expect(msg).toContain('Nothing is bought')
    expect(addedMessage(2)).toBe('Added 2 items to your Kroger cart.')
  })
})
