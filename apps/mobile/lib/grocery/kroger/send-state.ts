/**
 * The state of the send screen as plain data and pure functions: which product the user included
 * for each list item, the quantity, the cart lines and the wording of the button and the
 * confirmation. Nothing is included until the user taps it, and nothing is sent without the
 * confirmation.
 */
import type { CartLine, KrogerStore, Modality } from './client'
import { KrogerHttpError } from './http'
import { searchTermFor, type KrogerProduct } from './match'
import type { GuardState } from './send-guard'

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
  /** True when Kroger did not accept this item in a one-at-a-time send. */
  rejected: boolean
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
    rejected: false,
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
  // Changing the choice ends the "Kroger did not accept this item" mark from an earlier one-at-a-time send.
  const cleared = row.rejected ? { rejected: false, error: null } : {}
  if (row.selectedUpc === upc) return { ...row, ...cleared, selectedUpc: null }
  const product = row.matches.find((m) => m.upc === upc)
  return { ...row, ...cleared, selectedUpc: upc, quantity: clampQuantity(product, row.quantity) }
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
    rejected: false,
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
    // Two rows that chose the same product are added together, but never past that product's own maximum.
    byUpc.set(p.upc, Math.min(maxQuantityFor(p), (byUpc.get(p.upc) ?? 0) + clampQuantity(p, r.quantity)))
  }
  return [...byUpc].map(([upc, quantity]) => ({ upc, quantity }))
}

export function cartButtonLabel(count: number): string {
  return `Add ${count} to Kroger cart`
}

export function confirmTitle(count: number): string {
  return `Add ${count} ${count === 1 ? 'item' : 'items'} to your Kroger cart?`
}

export function confirmMessage(store: KrogerStore, modality: 'PICKUP' | 'DELIVERY', oneByOne = false): string {
  const how = modality === 'PICKUP' ? 'for pickup' : 'for delivery'
  const each = oneByOne ? 'Each item is sent to Kroger separately. ' : ''
  return `${each}These items go into your own Kroger cart ${how}. Prices shown are for ${store.name}; your Kroger cart uses the store set in your Kroger account. Nothing is bought: you check out yourself on kroger.com or in the Kroger app.`
}

export function addedMessage(count: number): string {
  return `Added ${count} ${count === 1 ? 'item' : 'items'} to your Kroger cart.`
}

/** What VoiceOver reads for the spinner row of an item that is being searched. */
export function searchingLabel(itemText: string): string {
  return `Searching Kroger for ${itemText}`
}

export const NOTHING_INCLUDED_MESSAGE = 'Nothing is included. Tap the products you want first.'
export const UNCERTAIN_MESSAGE = 'Kroger may have added these items. Open your Kroger cart to check before trying again.'
export const ONE_BY_ONE_LABEL = 'Send items one at a time'
export const REJECTED_ITEM_MESSAGE = 'Kroger did not accept this item.'

/**
 * Where the send is. The cart add (PUT /v1/cart/add) is additive, so a second send of the same
 * lines puts the items in the cart twice. The phase therefore allows only one confirmation and
 * one send at a time, and after a send whose outcome is unknown it keeps Add disabled until the
 * user has acknowledged that they checked their Kroger cart.
 */
export type SendPhase =
  | { kind: 'idle' }
  /** The confirmation alert is showing. `back` is where Cancel returns to. */
  | { kind: 'confirming'; oneByOne?: boolean; back?: SendPhase }
  | { kind: 'sending' }
  /** Everything included was added. */
  | { kind: 'added'; count: number }
  /** Kroger said no. Nothing was added by the failed call; Add is available again. */
  | { kind: 'rejected'; message: string; oneByOne: boolean }
  /** A send timed out, dropped or hit a server error: Kroger may have added it. */
  | { kind: 'uncertain' }

export const IDLE: SendPhase = { kind: 'idle' }

export interface Step {
  phase: SendPhase
  /** Whether the caller should go ahead with the action it asked for. */
  proceed: boolean
  /** For beginSend: the confirmed send is the one-at-a-time send. */
  oneByOne?: boolean
}

/**
 * The user tapped the Add button, or "Send items one at a time" (`oneByOne`, which is offered only after a
 * rejected batch). Only one confirmation can be open, none while sending or unsure, none while the app wide
 * send guard is taken, and none with nothing included.
 */
export function beginConfirm(phase: SendPhase, includedItems: number, oneByOne = false, guard: GuardState = 'free'): Step {
  const allowed = oneByOne ? phase.kind === 'rejected' && phase.oneByOne : phase.kind === 'idle' || phase.kind === 'rejected'
  if (allowed && includedItems > 0 && guard === 'free') return { phase: { kind: 'confirming', oneByOne, back: phase }, proceed: true }
  return { phase, proceed: false }
}

/** The user dismissed the confirmation alert. They return to where they were. */
export function cancelConfirm(phase: SendPhase): SendPhase {
  return phase.kind === 'confirming' ? (phase.back ?? IDLE) : phase
}

/** The user chose Add in the confirmation. Only the one open confirmation can start a send. */
export function beginSend(phase: SendPhase): Step {
  return phase.kind === 'confirming' ? { phase: { kind: 'sending' }, proceed: true, oneByOne: phase.oneByOne === true } : { phase, proceed: false }
}

/** The user says they checked their Kroger cart; Add works again. */
export function acknowledgeUncertain(phase: SendPhase): SendPhase {
  return phase.kind === 'uncertain' ? IDLE : phase
}

export function canAdd(phase: SendPhase, includedItems: number, searching: boolean, guard: GuardState = 'free'): boolean {
  return (phase.kind === 'idle' || phase.kind === 'rejected') && includedItems > 0 && !searching && guard === 'free'
}

/** A failure after which Kroger may or may not have applied the add. */
export function isAmbiguousCartFailure(err: unknown): boolean {
  return err instanceof KrogerHttpError && err.mayHaveApplied
}

function failureMessage(err: unknown): string {
  return err instanceof KrogerHttpError ? err.message : 'Could not add the items to Kroger.'
}

export interface SendOutcome {
  phase: SendPhase
  rows: SendRow[]
}

export type AddToCart = (lines: CartLine[], modality: Modality) => Promise<void>

/** One call for every included line. A 400 on several lines offers the one-at-a-time send. */
export async function performSend(add: AddToCart, rows: readonly SendRow[], modality: Modality): Promise<SendOutcome> {
  const lines = cartLines(rows)
  try {
    await add(lines, modality)
    return { phase: { kind: 'added', count: includedCount(rows) }, rows: [] }
  } catch (err) {
    if (isAmbiguousCartFailure(err)) return { phase: { kind: 'uncertain' }, rows: [...rows] }
    const oneByOne = err instanceof KrogerHttpError && err.status === 400 && lines.length > 1
    return { phase: { kind: 'rejected', message: failureMessage(err), oneByOne }, rows: [...rows] }
  }
}

/**
 * One call per line, in order, for when Kroger refused the whole batch. Lines Kroger accepts are
 * removed from the rows. Lines it refuses stay, marked. A refusal that is not about one line
 * (sign-in, limit, permission) stops the run, and so does an unknown outcome, because the next
 * line would not be safe to send.
 */
export async function performOneByOne(add: AddToCart, rows: readonly SendRow[], modality: Modality): Promise<SendOutcome> {
  // With no line to send there is nothing to report as added, and the rows stay as they are.
  if (cartLines(rows).length === 0) return { phase: { kind: 'rejected', message: NOTHING_INCLUDED_MESSAGE, oneByOne: false }, rows: [...rows] }
  const accepted = new Set<string>()
  const refused = new Set<string>()
  let stop: SendPhase | null = null
  for (const line of cartLines(rows)) {
    try {
      await add([line], modality)
      accepted.add(line.upc)
    } catch (err) {
      if (isAmbiguousCartFailure(err)) {
        stop = { kind: 'uncertain' }
        break
      }
      if (err instanceof KrogerHttpError && err.status === 400) {
        refused.add(line.upc)
        continue
      }
      stop = { kind: 'rejected', message: failureMessage(err), oneByOne: false }
      break
    }
  }
  const addedCount = rows.filter((r) => r.selectedUpc && accepted.has(r.selectedUpc)).length
  const left = rows
    .filter((r) => !(r.selectedUpc && accepted.has(r.selectedUpc)))
    .map((r) => (r.selectedUpc && refused.has(r.selectedUpc) ? { ...r, rejected: true, selectedUpc: null, error: REJECTED_ITEM_MESSAGE } : r))
  if (stop) return { phase: stop, rows: left }
  if (refused.size === 0) return { phase: { kind: 'added', count: addedCount }, rows: [] }
  const n = `${addedCount} ${addedCount === 1 ? 'item' : 'items'}`
  const message = addedCount > 0 ? `Added ${n}. Kroger did not accept the items marked below.` : 'Kroger did not accept any of the items. They are marked below.'
  return { phase: { kind: 'rejected', message, oneByOne: false }, rows: left }
}

/** The rows a Search tap looks up: only those not searched yet. */
export function rowsToSearch(rows: readonly SendRow[]): SendRow[] {
  return rows.filter((r) => r.status === 'idle')
}

/** Whether the Search button is offered: while any row has not been searched. */
export function showSearch(rows: readonly SendRow[]): boolean {
  return rowsToSearch(rows).length > 0
}

/** After a search was stopped (a fatal error, leaving): rows still spinning go back to idle, so Search can run them again. */
export function settleAborted(rows: readonly SendRow[]): SendRow[] {
  return rows.map((r) => (r.status === 'loading' ? { ...r, status: 'idle' as const } : r))
}

/**
 * The app left the foreground: Kroger's terms end cart and search derived data then, so every row goes
 * back to what it was before Search (matches, choices, suggestions and marks are dropped).
 */
export function wipeRows(rows: readonly SendRow[]): SendRow[] {
  return rows.map((r) => newRow(r.itemId, r.text))
}
