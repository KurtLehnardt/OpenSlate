/**
 * The state of the send screen as plain data and pure functions: which product the user included
 * for each list item, the quantity, the cart lines and the wording of the button and the
 * confirmation. Nothing is included until the user taps it, and nothing is sent without the
 * confirmation.
 */
import type { CartLine, KrogerStore } from './client'
import { searchTermFor, type KrogerProduct } from './match'

/** At most this many list items are searched in one visit (the Products API allows 10,000 calls a day per Kroger app). */
export const MAX_ITEMS_PER_VISIT = 50
export const MAX_QUANTITY = 99

export type RowStatus = 'idle' | 'loading' | 'done' | 'error' | 'too_short'

export interface SendRow {
  itemId: string
  text: string
  status: RowStatus
  matches: KrogerProduct[]
  /** The upc the user included; null while nothing is included. */
  selectedUpc: string | null
  /** A choice made earlier in this visit, shown highlighted but not included. */
  suggestedUpc: string | null
  quantity: number
  error: string | null
}

export function newRow(itemId: string, text: string): SendRow {
  return {
    itemId,
    text,
    status: searchTermFor(text) ? 'idle' : 'too_short',
    matches: [],
    selectedUpc: null,
    suggestedUpc: null,
    quantity: 1,
    error: null,
  }
}

/** The unchecked items of a list, capped, as send rows. */
export function rowsForItems(items: ReadonlyArray<{ id: string; text: string; checked: boolean }>): { rows: SendRow[]; skipped: number } {
  const open = items.filter((i) => !i.checked && i.text.trim() !== '')
  return { rows: open.slice(0, MAX_ITEMS_PER_VISIT).map((i) => newRow(i.id, i.text)), skipped: Math.max(0, open.length - MAX_ITEMS_PER_VISIT) }
}

export function maxQuantityFor(product: KrogerProduct | undefined): number {
  const m = product?.maxQuantity ?? MAX_QUANTITY
  return Math.max(1, Math.min(MAX_QUANTITY, m))
}

export function clampQuantity(product: KrogerProduct | undefined, quantity: number): number {
  if (!Number.isFinite(quantity)) return 1
  return Math.max(1, Math.min(maxQuantityFor(product), Math.floor(quantity)))
}

export function selectedProduct(row: SendRow): KrogerProduct | undefined {
  return row.selectedUpc ? row.matches.find((m) => m.upc === row.selectedUpc) : undefined
}

/** Tap a product: include it, or tap the included one again to leave the item out. */
export function toggleSelect(row: SendRow, upc: string): SendRow {
  if (!row.matches.some((m) => m.upc === upc)) return row
  if (row.selectedUpc === upc) return { ...row, selectedUpc: null }
  const product = row.matches.find((m) => m.upc === upc)
  return { ...row, selectedUpc: upc, quantity: clampQuantity(product, row.quantity) }
}

export function setQuantity(row: SendRow, quantity: number): SendRow {
  return { ...row, quantity: clampQuantity(selectedProduct(row), quantity) }
}

export function withResults(row: SendRow, matches: KrogerProduct[], suggestedUpc: string | undefined): SendRow {
  return {
    ...row,
    status: 'done',
    matches,
    error: null,
    selectedUpc: null,
    suggestedUpc: suggestedUpc && matches.some((m) => m.upc === suggestedUpc) ? suggestedUpc : null,
  }
}

export function includedCount(rows: readonly SendRow[]): number {
  return rows.filter((r) => selectedProduct(r)).length
}

/** The cart lines for the included rows. Two rows that chose the same product are added together. */
export function cartLines(rows: readonly SendRow[]): CartLine[] {
  const byUpc = new Map<string, number>()
  for (const r of rows) {
    const p = selectedProduct(r)
    if (!p) continue
    byUpc.set(p.upc, Math.min(MAX_QUANTITY, (byUpc.get(p.upc) ?? 0) + clampQuantity(p, r.quantity)))
  }
  return [...byUpc].map(([upc, quantity]) => ({ upc, quantity }))
}

export function cartButtonLabel(count: number): string {
  return `Add ${count} to Kroger cart`
}

export function confirmTitle(count: number): string {
  return `Add ${count} ${count === 1 ? 'item' : 'items'} to your Kroger cart?`
}

export function confirmMessage(store: KrogerStore, modality: 'PICKUP' | 'DELIVERY'): string {
  const how = modality === 'PICKUP' ? 'for pickup' : 'for delivery'
  return `These items go into your own Kroger cart ${how}, for ${store.name}. Nothing is bought: you check out yourself on kroger.com or in the Kroger app.`
}

export function addedMessage(count: number): string {
  return `Added ${count} ${count === 1 ? 'item' : 'items'} to your Kroger cart.`
}
