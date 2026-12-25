/**
 * The state of the send screen as plain data and pure functions: which product the user included
 * for each list item, the quantity, the cart lines and the wording of the button and the
 * confirmation. Nothing is included until the user taps it, and nothing is sent without the
 * confirmation.
 */
import type { CartLine, KrogerStore, Modality } from './client'
import { KrogerHttpError } from './http'
import { MIN_SEARCH_CHARS, TOP_MATCHES, searchTermFor, type KrogerProduct } from './match'
import type { GuardState } from './send-guard'

/** At most this many list items are searched in one visit (the Products API allows 10,000 calls a day per Kroger app). */
export const MAX_ITEMS_PER_VISIT = 50
export const MAX_QUANTITY = 99
/** The store's name, as every text on the send screen says it. */
export const STORE_NAME = 'Kroger'

export type RowStatus = 'idle' | 'loading' | 'done' | 'error' | 'too_short'

export interface SendRow {
  itemId: string
  text: string
  status: RowStatus
  /** Every product loaded for the search on screen, in the order shown. Later pages are only appended. */
  matches: KrogerProduct[]
  /** How many of them the row lists. */
  shown: number
  /** A chosen product the results on screen do not list near the top: it is shown above them. */
  kept: KrogerProduct | null
  /** The shopper's own words the results are for; null for the list item's. */
  words: string | null
  /** The store the results are for, so a later page asks the same one. */
  locationId: string | null
  /** Where the next page starts; null when there is none. */
  nextStart: number | null
  /** A next page is being loaded. */
  paging: boolean
  pageError: string | null
  /** The open "Change search" field; null while closed. */
  draft: string | null
  draftError: string | null
  /** The words a failed search was for, for "Search again". */
  retryWords: string | null
  /** True once a search for this row has been answered. */
  answered: boolean
  /** The results for the list item's own words, held while the shopper's are on screen. */
  original: OriginalResults | null
  /** The upc the user included; null while nothing is included. */
  selectedUpc: string | null
  /** A choice made earlier in this visit, shown highlighted but not included. */
  suggestedUpc: string | null
  quantity: number
  error: string | null
  /** True when Kroger did not accept this item in a one-at-a-time send. */
  rejected: boolean
}

export interface OriginalResults {
  matches: KrogerProduct[]
  shown: number
  nextStart: number | null
  locationId: string | null
}

export function newRow(itemId: string, text: string): SendRow {
  return {
    itemId,
    text,
    status: searchTermFor(text) ? 'idle' : 'too_short',
    matches: [],
    shown: TOP_MATCHES,
    kept: null,
    words: null,
    locationId: null,
    nextStart: null,
    paging: false,
    pageError: null,
    draft: null,
    draftError: null,
    retryWords: null,
    answered: false,
    original: null,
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
  if (!row.selectedUpc) return undefined
  return row.kept?.upc === row.selectedUpc ? row.kept : row.matches.find((m) => m.upc === row.selectedUpc)
}

/** The loaded results other than the kept product, which is shown once, above them. */
function listed(row: SendRow): KrogerProduct[] {
  return row.kept ? row.matches.filter((m) => m.upc !== row.kept?.upc) : row.matches
}

/** The results the row lists below the kept product. */
export function visibleMatches(row: SendRow): KrogerProduct[] {
  return listed(row).slice(0, row.shown)
}

/** Every product on the row, in screen order. Only these can be tapped. */
export function rowProducts(row: SendRow): KrogerProduct[] {
  return row.kept ? [row.kept, ...visibleMatches(row)] : visibleMatches(row)
}

/** Whether "See more" has anything to show: results already loaded, or another page. */
export function hasMore(row: SendRow): boolean {
  return listed(row).length > row.shown || row.nextStart !== null
}

/**
 * "See more": three more of the loaded results at once. `needsPage` says the next page is wanted to make up
 * the three. After a page that failed, the row is still owed the rest of that step, so it asks for no more.
 */
export function revealMore(row: SendRow): { row: SendRow; needsPage: boolean } {
  const length = listed(row).length
  const shown = row.pageError ? row.shown : Math.min(row.shown, length) + TOP_MATCHES
  return { row: { ...row, shown, pageError: null }, needsPage: shown > length && row.nextStart !== null }
}

/** A further page, ranked by the caller: what is new goes after what is loaded, so nothing shown moves. */
export function withPage(row: SendRow, ranked: readonly KrogerProduct[], nextStart: number | null, suggestedUpc: string | undefined): SendRow {
  const have = new Set(row.matches.map((m) => m.upc))
  if (row.kept) have.add(row.kept.upc)
  const fresh = ranked.filter((p) => !have.has(p.upc))
  const suggested = row.suggestedUpc ?? (suggestedUpc && fresh.some((m) => m.upc === suggestedUpc) ? suggestedUpc : null)
  return { ...row, matches: [...row.matches, ...fresh], nextStart, suggestedUpc: suggested }
}

/** Tap a product: include it, or tap the included one again to leave the item out. */
export function toggleSelect(row: SendRow, upc: string): SendRow {
  const product = rowProducts(row).find((m) => m.upc === upc)
  if (!product) return row
  // Changing the choice ends the "Kroger did not accept this item" mark from an earlier one-at-a-time send.
  const cleared = row.rejected ? { rejected: false, error: null } : {}
  if (row.selectedUpc === upc) return { ...row, ...cleared, selectedUpc: null }
  return { ...row, ...cleared, selectedUpc: upc, quantity: clampQuantity(product, row.quantity) }
}

export function setQuantity(row: SendRow, quantity: number): SendRow {
  return { ...row, quantity: clampQuantity(selectedProduct(row), quantity) }
}

/** What a set of results was searched with. The default is the list item's words and no further page. */
export interface SearchedWith {
  words?: string | null
  locationId?: string | null
  nextStart?: number | null
  shown?: number
}

/**
 * New results for a row, replacing those on screen. A product already chosen stays chosen, with its
 * quantity: in its place when the new results list it at the top, else kept above them.
 */
export function withResults(row: SendRow, matches: KrogerProduct[], suggestedUpc: string | undefined, found: SearchedWith = {}): SendRow {
  const words = found.words ?? null
  const shown = found.shown ?? TOP_MATCHES
  const chosen = selectedProduct(row)
  // The fresh copy of the chosen product, when the new results have one.
  const current = chosen ? (matches.find((m) => m.upc === chosen.upc) ?? chosen) : undefined
  const atTop = !!chosen && matches.slice(0, shown).some((m) => m.upc === chosen.upc)
  const onScreen: OriginalResults | null = row.answered ? { matches: row.matches, shown: row.shown, nextStart: row.nextStart, locationId: row.locationId } : null
  return {
    ...row,
    status: 'done',
    matches,
    shown,
    kept: current && !atTop ? current : null,
    words,
    locationId: found.locationId ?? null,
    nextStart: found.nextStart ?? null,
    paging: false,
    pageError: null,
    retryWords: null,
    answered: true,
    original: words === null ? null : row.words === null ? onScreen : row.original,
    error: null,
    rejected: false,
    selectedUpc: current?.upc ?? null,
    quantity: current ? clampQuantity(current, row.quantity) : row.quantity,
    suggestedUpc: suggestedUpc && matches.some((m) => m.upc === suggestedUpc) ? suggestedUpc : null,
  }
}

/** Back to the list item's words when there is nothing to search or show for them: only a chosen product stays. */
export function withoutResults(row: SendRow): SendRow {
  const chosen = selectedProduct(row)
  return {
    ...newRow(row.itemId, row.text),
    kept: chosen ?? null,
    selectedUpc: chosen?.upc ?? null,
    quantity: row.quantity,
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

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

export function cartButtonLabel(count: number): string {
  return `Add ${count} to ${STORE_NAME} cart`
}

export const VIEW_CART_LABEL = `View ${STORE_NAME} cart`
export const ACKNOWLEDGE_LABEL = `I checked my ${STORE_NAME} cart`

export function confirmTitle(count: number): string {
  return `Add ${items(count)} to your ${STORE_NAME} cart?`
}

export function confirmMessage(store: KrogerStore, modality: 'PICKUP' | 'DELIVERY', oneByOne = false): string {
  const how = modality === 'PICKUP' ? 'for pickup' : 'for delivery'
  const each = oneByOne ? `Each item is sent to ${STORE_NAME} separately. ` : ''
  return `${each}These items go into your own ${STORE_NAME} cart ${how}. Prices shown are for ${store.name}; your ${STORE_NAME} cart uses the store set in your ${STORE_NAME} account. Nothing is bought: you check out yourself on kroger.com or in the ${STORE_NAME} app.`
}

export function addedMessage(count: number): string {
  return `Added ${items(count)} to your ${STORE_NAME} cart.`
}

export const NOTHING_BOUGHT_MESSAGE = 'Nothing has been bought. Check out in your cart when you are ready.'

/** What VoiceOver reads for the spinner row of an item that is being searched. */
export function searchingLabel(itemText: string): string {
  return `Searching ${STORE_NAME} for ${itemText}`
}

export const CHANGE_SEARCH_LABEL = 'Change search'
export const SEARCH_WORDS_LABEL = 'Search'
export const CANCEL_SEARCH_LABEL = 'Cancel'
export const SEE_MORE_LABEL = 'See more'
export const NO_MORE_MATCHES = 'No more matches'
export const BACK_TO_ORIGINAL_LABEL = 'Back to the original search'
export const KEPT_LABEL = 'Your choice from an earlier search'
export const WORDS_TOO_SHORT_MESSAGE = `Type at least ${MIN_SEARCH_CHARS} characters to search ${STORE_NAME}.`
export const SEARCH_WORDS_HINT = `At least ${MIN_SEARCH_CHARS} characters. ${STORE_NAME} searches the first 8 words. Your list item stays as it is.`
export const ITEM_TOO_SHORT_MESSAGE = `This item is too short to search. Tap ${CHANGE_SEARCH_LABEL} to type other words.`

export function searchedForMessage(words: string): string {
  return `Searched for: ${words}`
}

export function nothingFoundMessage(typed: boolean): string {
  return `${STORE_NAME} found nothing for ${typed ? 'these words' : 'this item'} at your store.`
}

/** Spoken when a search the shopper asked for on one item is answered. */
export function matchesAnnouncement(count: number, itemText: string): string {
  return count === 0 ? `${STORE_NAME} found nothing for ${itemText}.` : `${count} ${count === 1 ? 'match' : 'matches'} for ${itemText}.`
}

/** Spoken after "See more". */
export function moreAnnouncement(added: number, itemText: string): string {
  return added === 0 ? `${NO_MORE_MATCHES} for ${itemText}.` : `${added} more ${added === 1 ? 'match' : 'matches'} for ${itemText}.`
}

export const NOTHING_INCLUDED_MESSAGE = 'Nothing is included. Tap the products you want first.'
export const ONE_BY_ONE_LABEL = 'Send items one at a time'
export const REJECTED_ITEM_MESSAGE = `${STORE_NAME} did not accept this item.`
/** Appended to a refusal only while the refused rows carry their marks (see unmarked). */
const MARKED_BELOW = ' They are marked below.'
export const CHECK_CART_TITLE = `Check your ${STORE_NAME} cart`
/** For a block with nothing of its own to report, such as after a send from another list: it says no counts. */
export const EARLIER_SEND_MESSAGE = `${STORE_NAME} may already have items from an earlier send. Check your ${STORE_NAME} cart before adding again.`
export const UNCERTAIN_TITLE = `${STORE_NAME} did not confirm`

/** Why a cart add ended without a clear answer. */
export interface CartFailure {
  kind: 'timeout' | 'network' | 'cancelled' | 'server'
  /** The HTTP status, for a server error. */
  status?: number
}

/** A one-at-a-time send that stopped on an unclear answer, counted in list items. */
export interface HaltedSend {
  confirmed: number
  total: number
  /** Refused outright before the stop. */
  refused: number
  /** Not sent at all. */
  unsent: number
}

/**
 * What to say after an unclear answer. Only a late answer says "probably": the request had been waiting on
 * Kroger. Every other failure says "possibly". With no `failure` (the screen was opened again) no reason is known.
 */
export function uncertainMessage(send: { failure?: CartFailure; count?: number; halted?: HaltedSend; earlier?: number } = {}): string {
  const { failure, count, halted, earlier } = send
  const before = earlier ? addedEarlier(earlier) : null
  const why = !failure
    ? `${STORE_NAME} did not confirm your last add.`
    : failure.kind === 'timeout'
      ? `${STORE_NAME} did not answer in time.`
      : failure.kind === 'network'
        ? `The connection failed before ${STORE_NAME} answered.`
        : failure.kind === 'cancelled'
          ? `The request stopped before ${STORE_NAME} answered.`
          : `${STORE_NAME} had a server error${failure.status ? ` (${failure.status})` : ''} and did not confirm.`
  const likely = failure?.kind === 'timeout' ? 'probably' : 'possibly'
  const check = `Check your ${STORE_NAME} cart before adding again.`
  if (halted) {
    const inDoubt = count ?? 1
    return [
      before,
      `${STORE_NAME} confirmed ${halted.confirmed} of ${items(halted.total)}.`,
      why,
      `${inDoubt} more ${inDoubt === 1 ? 'item is' : 'items are'} ${likely} in the cart.`,
      halted.refused > 0 ? `${STORE_NAME} did not accept ${halted.refused}.` : null,
      halted.unsent > 0 ? `${halted.unsent} ${halted.unsent === 1 ? 'was' : 'were'} not sent.` : null,
      check,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const what = count === undefined ? 'Your items are' : count === 1 ? 'Your item is' : `Your ${count} items are`
  return [before, why, `${what} ${likely} in the cart.`, check].filter(Boolean).join(' ')
}

const addedEarlier = (n: number) => `${items(n)} ${n === 1 ? 'was' : 'were'} added earlier.`

/** The heading after a send that added only some items, once the list shows all of them again. */
export function partlyTitle(confirmed: number, total: number): string {
  const what = confirmed === 0 ? `none of the ${items(total)}` : `${confirmed} of ${items(total)}`
  return `Added ${what} to your ${STORE_NAME} cart.`
}

export function partlyMessage(stopped?: { refused: number; unsent: number }): string {
  return [
    stopped ? 'Sending stopped because OpenSlate went to the background.' : null,
    stopped && stopped.refused > 0 ? `${STORE_NAME} did not accept ${stopped.refused}.` : null,
    stopped && stopped.unsent > 0 ? `${stopped.unsent} ${stopped.unsent === 1 ? 'was' : 'were'} not sent.` : null,
    `The list shows all of them again, so check your ${STORE_NAME} cart before adding more.`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** What the screen says while the add is running. `progress` is for the one-at-a-time send. */
export function sendingMessage(count: number | undefined, progress?: { at: number; total: number }): string {
  const what = progress ? `item ${progress.at} of ${progress.total}` : count === undefined ? 'your items' : items(count)
  const wait = progress ? '' : ' This can take a minute or more.'
  return `Adding ${what} to your ${STORE_NAME} cart.${wait} Keep OpenSlate open.`
}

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
  | { kind: 'sending'; count?: number; progress?: { at: number; total: number } }
  /** Everything included was added. */
  | { kind: 'added'; count: number }
  /**
   * Kroger said no. Nothing was added by the failed call; Add is available again. `confirmed` and `total` are
   * set when a one-at-a-time send added some items: the rows on screen no longer hold those.
   */
  | { kind: 'rejected'; message: string; oneByOne: boolean; confirmed?: number; total?: number }
  /**
   * Only some items were added and the list may show all of them again (the rows were wiped, or the send was
   * stopped in the background). Like an unknown outcome, Add waits until the user says they checked the cart.
   */
  | { kind: 'partly'; confirmed: number; total: number; stopped?: { refused: number; unsent: number } }
  /**
   * A send timed out, dropped or hit a server error: Kroger may have added it. `earlier` counts the items an
   * earlier send of the same rows had already added.
   */
  | { kind: 'uncertain'; failure?: CartFailure; count?: number; halted?: HaltedSend; earlier?: number }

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
  return phase.kind === 'uncertain' || phase.kind === 'partly' ? IDLE : phase
}

/** The rows that leave out what was added are gone: a partly added send now has to be checked before adding. */
export function blockIfAdded(phase: SendPhase): SendPhase {
  return phase.kind === 'rejected' && phase.confirmed ? { kind: 'partly', confirmed: phase.confirmed, total: phase.total ?? phase.confirmed } : phase
}

/** A refusal shown where no row is marked (wiped rows, or another screen's): no offer, and no pointer to marks. */
export function unmarked(phase: SendPhase): SendPhase {
  return phase.kind === 'rejected' ? { ...phase, oneByOne: false, message: phase.message.replace(MARKED_BELOW, '') } : phase
}

/** Items added by earlier sends and so left out of the rows on screen, and how many had been asked for. */
export interface EarlierAdds {
  confirmed: number
  total: number
}

/** The result of adding what was left after `earlier` items had already been added. */
export function withEarlier(earlier: EarlierAdds | null, next: SendPhase): SendPhase {
  if (!earlier) return next
  const before = earlier.confirmed
  if (next.kind === 'partly') return { ...next, confirmed: before + next.confirmed, total: Math.max(earlier.total, before + next.total) }
  if (next.kind === 'uncertain') return { ...next, earlier: before }
  if (next.kind !== 'rejected') return next
  const message = `${addedEarlier(before)} ${next.message}`
  return { ...next, message, confirmed: before + (next.confirmed ?? 0), total: Math.max(earlier.total, before + (next.total ?? 0)) }
}

export function canAdd(phase: SendPhase, includedItems: number, searching: boolean, guard: GuardState = 'free'): boolean {
  return (phase.kind === 'idle' || phase.kind === 'rejected') && includedItems > 0 && !searching && guard === 'free'
}

/** A failure after which Kroger may or may not have applied the add, by reason; null when the answer was clear. */
export function ambiguousCartFailure(err: unknown): CartFailure | null {
  if (!(err instanceof KrogerHttpError) || !err.mayHaveApplied) return null
  if (err.code === 'timeout' || err.code === 'network' || err.code === 'cancelled') return { kind: err.code }
  return { kind: 'server', status: err.status }
}

/**
 * For the log: whether an add that got no clear answer had been sent. A timeout while the sign-in was being
 * refreshed, before the add, reads "not sent". A status Kroger refused with says enough by itself.
 */
export function describeSent(err: unknown): string {
  if (!(err instanceof KrogerHttpError)) return ''
  if (err.mayHaveApplied) return ' (sent)'
  return err.status === undefined ? ' (not sent)' : ''
}

/** A failed add in the log: the kind of failure and the HTTP status, and nothing from the request or the answer. */
export function describeCartFailure(err: unknown): string {
  if (!(err instanceof KrogerHttpError)) return 'unexpected error'
  return err.status === undefined ? err.code : `HTTP ${err.status} (${err.code})`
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
    const failure = ambiguousCartFailure(err)
    if (failure) return { phase: { kind: 'uncertain', failure, count: includedCount(rows) }, rows: [...rows] }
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
export async function performOneByOne(
  add: AddToCart,
  rows: readonly SendRow[],
  modality: Modality,
  run: {
    onProgress?: (at: number, total: number) => void
    /** True once the app is really in the background: no further line is sent (the app never sends there). */
    shouldStop?: () => boolean
  } = {}
): Promise<SendOutcome> {
  // With no line to send there is nothing to report as added, and the rows stay as they are.
  if (cartLines(rows).length === 0) return { phase: { kind: 'rejected', message: NOTHING_INCLUDED_MESSAGE, oneByOne: false }, rows: [...rows] }
  const accepted = new Set<string>()
  const refused = new Set<string>()
  let stop: SendPhase | null = null
  const total = includedCount(rows)
  const rowsWith = (upcs: ReadonlySet<string>) => rows.filter((r) => r.selectedUpc && upcs.has(r.selectedUpc)).length
  for (const [i, line] of cartLines(rows).entries()) {
    // The first line goes out as the user taps Add; before each later one the app must still be in front.
    if (i > 0 && run.shouldStop?.()) {
      const stopped = { refused: rowsWith(refused), unsent: total - rowsWith(accepted) - rowsWith(refused) }
      stop = { kind: 'partly', confirmed: rowsWith(accepted), total, stopped }
      break
    }
    run.onProgress?.(rowsWith(accepted) + rowsWith(refused) + 1, total)
    try {
      await add([line], modality)
      accepted.add(line.upc)
    } catch (err) {
      const failure = ambiguousCartFailure(err)
      if (failure) {
        const inDoubt = rowsWith(new Set([line.upc]))
        const halted = { confirmed: rowsWith(accepted), total, refused: rowsWith(refused), unsent: total - rowsWith(accepted) - rowsWith(refused) - inDoubt }
        stop = { kind: 'uncertain', failure, count: inDoubt, halted }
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
  if (stop?.kind === 'rejected' && addedCount > 0) {
    const message = `Added ${addedCount} of ${items(total)} to your ${STORE_NAME} cart. The rest were not added. ${stop.message}`
    return { phase: { ...stop, message, confirmed: addedCount, total }, rows: left }
  }
  if (stop) return { phase: stop, rows: left }
  if (refused.size === 0) return { phase: { kind: 'added', count: addedCount }, rows: [] }
  if (addedCount === 0) return { phase: { kind: 'rejected', message: `${STORE_NAME} did not accept any of the items.${MARKED_BELOW}`, oneByOne: false }, rows: left }
  const message = `Added ${items(addedCount)} to your ${STORE_NAME} cart. ${STORE_NAME} did not accept the items marked below.`
  return { phase: { kind: 'rejected', message, oneByOne: false, confirmed: addedCount, total }, rows: left }
}

/** The rows a Search tap looks up: only those not searched yet. */
export function rowsToSearch(rows: readonly SendRow[]): SendRow[] {
  return rows.filter((r) => r.status === 'idle')
}

/** Whether the Search button is offered: while any row has not been searched. */
export function showSearch(rows: readonly SendRow[]): boolean {
  return rowsToSearch(rows).length > 0
}

/**
 * After a request was stopped (a fatal error, a newer request, leaving): rows still spinning go back to
 * what they were, so Search can run them again.
 */
export function settleAborted(rows: readonly SendRow[]): SendRow[] {
  return rows.map((r) => {
    const status: RowStatus = r.status !== 'loading' ? r.status : r.answered ? 'done' : searchTermFor(r.text) ? 'idle' : 'too_short'
    return r.status === status && !r.paging ? r : { ...r, status, paging: false }
  })
}

/**
 * The app left the foreground: Kroger's terms end cart and search derived data then, so every row goes
 * back to what it was before Search (matches, choices, suggestions, marks and searched words are dropped).
 * With `keepUnsent`, a field whose text was never searched with stays open.
 */
export function wipeRows(rows: readonly SendRow[], keepUnsent = false): SendRow[] {
  return rows.map((r) => {
    const unsent = keepUnsent && r.draft !== null && r.draft !== r.words && r.draft !== r.retryWords
    return unsent ? { ...newRow(r.itemId, r.text), draft: r.draft } : newRow(r.itemId, r.text)
  })
}

export type CartBarAction = 'add' | 'view' | 'done' | 'acknowledge' | 'one_by_one'

/**
 * The bottom bar. `primary` is always the lowest thing in it, so it stays in the same place on screen; the
 * result text and `secondary` sit above it. There is never more than one button for one action.
 */
export interface CartBarView {
  tone: 'none' | 'progress' | 'success' | 'warning' | 'error'
  title: string | null
  detail: string | null
  primary: { action: 'add' | 'view'; label: string; spokenLabel: string; disabled: boolean; busy: boolean }
  secondary: { action: CartBarAction; label: string } | null
}

/** What the bar shows, or null before the first Search. A result shows the bar even after the rows were wiped. */
export function cartBarView(s: { phase: SendPhase; guard: GuardState; count: number; searched: boolean; searching: boolean }): CartBarView | null {
  // While the confirmation is open the bar keeps what it showed, so nothing changes under the alert.
  const phase = s.phase.kind === 'confirming' ? (s.phase.back ?? IDLE) : s.phase
  const add = (count: number): CartBarView['primary'] => ({
    action: 'add',
    label: cartButtonLabel(count),
    spokenLabel: count === 0 ? `Add to ${STORE_NAME} cart. Include at least one product first.` : cartButtonLabel(count),
    disabled: !canAdd(s.phase, count, s.searching, s.guard),
    busy: false,
  })
  const view: CartBarView['primary'] = { action: 'view', label: VIEW_CART_LABEL, spokenLabel: VIEW_CART_LABEL, disabled: false, busy: false }

  if (phase.kind === 'sending' || s.guard === 'in_flight') {
    const sending = phase.kind === 'sending' ? phase : null
    return {
      tone: 'progress',
      title: null,
      detail: sendingMessage(sending?.count, sending?.progress),
      primary: { ...add(sending?.count ?? s.count), spokenLabel: `Adding to ${STORE_NAME} cart`, disabled: true, busy: true },
      secondary: null,
    }
  }
  if (phase.kind === 'added') {
    return { tone: 'success', title: addedMessage(phase.count), detail: NOTHING_BOUGHT_MESSAGE, primary: view, secondary: { action: 'done', label: 'Done' } }
  }
  if (phase.kind === 'partly') {
    return {
      tone: 'warning',
      title: partlyTitle(phase.confirmed, phase.total),
      detail: partlyMessage(phase.stopped),
      primary: view,
      secondary: { action: 'acknowledge', label: ACKNOWLEDGE_LABEL },
    }
  }
  if (phase.kind === 'uncertain' || s.guard === 'unsure') {
    const own = phase.kind === 'uncertain' ? phase : null
    return {
      tone: 'warning',
      title: own ? UNCERTAIN_TITLE : CHECK_CART_TITLE,
      detail: own ? uncertainMessage(own) : EARLIER_SEND_MESSAGE,
      primary: view,
      secondary: { action: 'acknowledge', label: ACKNOWLEDGE_LABEL },
    }
  }
  if (phase.kind === 'rejected') {
    if (phase.confirmed) {
      // Some items are in the cart: the cart comes first, and what is still included can be added from above it.
      const more = phase.oneByOne ? { action: 'one_by_one' as const, label: ONE_BY_ONE_LABEL } : { action: 'add' as const, label: cartButtonLabel(s.count) }
      const rest = s.count > 0 && s.guard === 'free' && !s.searching ? more : null
      return { tone: 'warning', title: null, detail: phase.message, primary: view, secondary: rest }
    }
    return {
      tone: 'error',
      title: null,
      detail: phase.message,
      primary: add(s.count),
      secondary: phase.oneByOne && !s.searching ? { action: 'one_by_one', label: ONE_BY_ONE_LABEL } : null,
    }
  }
  return s.searched ? { tone: 'none', title: null, detail: null, primary: add(s.count), secondary: null } : null
}
