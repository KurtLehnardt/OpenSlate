/**
 * The life of the send screen, with no React in it: confirming and sending a cart add, settling the
 * app wide send guard, acknowledging an unknown outcome, searching (three at a time, with retry, the
 * shopper's own words and further pages) and wiping what was typed and what Kroger returned when the app
 * leaves the foreground.
 *
 * One request per row: a row's newer request (new words, the next page, a retry) takes the row over and
 * aborts the older one, so a late answer is never written. A stopped request puts its row back as it was.
 *
 * Background wipe and the epoch: leaving the foreground bumps `epoch`. Anything that started before
 * the bump (a search, a retry, a send that is still waiting for Kroger) holds the older epoch, so its
 * late answer cannot bring matches, products or prices back onto the screen. A send still settles the
 * guard and reports its phase, but its rows come back wiped.
 *
 * Partly added sends: while the rows on screen leave out what was added, the rest can be added. The guard
 * holds from the moment the send ends, and only this controller may pass it (guardState()). Once those rows
 * are wiped, or on a screen opened again, Add waits until the user says they checked their cart. `leftOut`
 * counts what the rows leave out, so this also happens when they had checked before the rows became whole
 * (after the app left the foreground, or on a screen opened again).
 * A screen of another list only ever takes the block, never the counts, and keeps its rows.
 *
 * The screen only renders `getState()` and forwards taps, so this file is tested on Node.
 */
import type { CartLine, KrogerStore, Modality } from './client'
import { KrogerHttpError } from './http'
import { rankByWords, rankProducts, searchTermFor, typedTerm, type ProductPage } from './match'
import type { ChoiceMemory } from './session'
import type { GuardState, SendGuard } from './send-guard'
import {
  IDLE,
  WORDS_TOO_SHORT_MESSAGE,
  acknowledgeUncertain,
  beginConfirm,
  beginSend,
  blockIfAdded,
  cancelConfirm,
  describeCartFailure,
  describeSent,
  hasMore,
  includedCount,
  matchesAnnouncement,
  moreAnnouncement,
  performOneByOne,
  performSend,
  revealMore,
  rowsForItems,
  rowsToSearch,
  selectedProduct,
  setQuantity,
  settleAborted,
  toggleSelect,
  visibleMatches,
  withPage,
  withResults,
  withoutResults,
  wipeRows,
  unmarked,
  withEarlier,
  type EarlierAdds,
  type SendOutcome,
  type SendPhase,
  type SendRow,
} from './send-state'

/** A "See more" whose page brings nothing new tries the next one, this many pages at most. */
export const MAX_PAGES_PER_TAP = 3

/** A failure of this kind will fail every other item the same way, so a search stops at the first. */
const FATAL_SEARCH_CODES = ['invalid_grant', 'unauthorized', 'bad_credentials', 'signed_out', 'rate_limited', 'shared_limit', 'not_connected', 'forbidden']

export interface SendControllerState {
  rows: SendRow[]
  /** Items left out of this visit because the list is longer than the cap. */
  skipped: number
  searched: boolean
  searching: boolean
  error: string | null
  phase: SendPhase
}

export interface SendControllerDeps {
  searchProducts(term: string, locationId: string, signal: AbortSignal, start?: number): Promise<ProductPage>
  /** Speaks a change the shopper asked for (VoiceOver). */
  announce?: (text: string) => void
  addToCart(lines: CartLine[], modality: Modality): Promise<void>
  guard: SendGuard
  /** The list this screen sends from. Held in memory to tell its own sends from another list's; never logged. */
  listId?: string
  memory: ChoiceMemory
  logError?: (scope: string, err: unknown) => void
  now?: () => number
  /** True while the app is really in the background (not for a brief "inactive", such as Control Center). */
  inBackground?: () => boolean
}

export interface SendController {
  getState(): SendControllerState
  subscribe(listener: () => void): () => void
  /** The app wide guard as this screen may act on it: its own partly added send does not stop it adding the rest. */
  guardState(): GuardState
  /** Takes over the result of a send that another screen started, when it ends. Returns the unsubscribe. */
  follow(): () => void
  /** Builds the rows from the list's items. Does nothing once a search began or the items were added. */
  loadItems(items: ReadonlyArray<{ id: string; text: string; checked: boolean }>): void
  search(store: KrogerStore): Promise<void>
  retry(itemId: string, store: KrogerStore): Promise<void>
  /** Opens the item's "Change search" field, filled with the words the app used. */
  openSearch(itemId: string): void
  editSearch(itemId: string, text: string): void
  cancelSearch(itemId: string): void
  /** Searches the typed words. Too short words leave the field open with a message. */
  submitSearch(itemId: string, store: KrogerStore): Promise<void>
  /** Back to the results for the list item's own words, from memory when they were loaded before. */
  originalSearch(itemId: string, store: KrogerStore): Promise<void>
  /** "See more": the next three matches, asking for the next page when the loaded ones run out. */
  more(itemId: string): Promise<void>
  toggle(itemId: string, upc: string): void
  setQuantity(itemId: string, quantity: number): void
  /** The user tapped an Add button. True when the confirmation should be shown. */
  requestConfirm(oneByOne: boolean, modality: Modality): boolean
  /** The user dismissed the confirmation. */
  cancelConfirm(): void
  /** The user chose Add in the confirmation. Resolves when the send has settled. */
  confirmSend(): Promise<void>
  /** The user says they checked their Kroger cart. */
  acknowledge(): void
  /**
   * The app left the foreground. `brief` is an inactive state (Control Center, a call): text typed but not
   * yet searched with stays in its open field, since Kroger has had nothing to do with it.
   */
  background(brief?: boolean): void
  /** The screen is gone: stops searches. A send in flight still settles the guard. */
  dispose(): void
}

export function createSendController(deps: SendControllerDeps): SendController {
  const log = deps.logError ?? (() => undefined)
  const now = deps.now ?? Date.now
  // A screen opened again while a result still waits for the user's check starts from that result. Its rows
  // are the whole list again, so a partly added send is blocked like an unknown outcome.
  const held = deps.guard.state() === 'unsure' && deps.guard.list() === deps.listId ? deps.guard.result() : null
  let state: SendControllerState = { rows: [], skipped: 0, searched: false, searching: false, error: null, phase: held ? blockIfAdded(held) : IDLE }
  const listeners = new Set<() => void>()
  let epoch = 0
  let search: AbortController | null = null
  /** The one request each row is waiting for, by item id. */
  const requests = new Map<string, AbortController>()
  /** What the open confirmation will send: the rows and delivery choice seen when the user tapped Add. */
  let pending: { rows: SendRow[]; modality: Modality } | null = null
  let ownSend = false
  let lastGuard = deps.guard.state()
  /** Added items that `state.rows` leave out. Null once the rows are the whole list again. */
  let leftOut: EarlierAdds | null = null

  /** The partly added send whose remaining rows are still on screen (also while its confirmation is open). */
  function ownPartial(): SendPhase | null {
    const p = state.phase.kind === 'confirming' ? state.phase.back : state.phase
    return p?.kind === 'rejected' && p.confirmed ? p : null
  }

  function guardState(): GuardState {
    const s = deps.guard.state()
    const own = ownPartial()
    return s === 'unsure' && own !== null && deps.guard.result() === own ? 'free' : s
  }

  const set = (patch: Partial<SendControllerState>) => {
    state = { ...state, ...patch }
    for (const l of [...listeners]) l()
  }
  const patchRow = (itemId: string, fn: (r: SendRow) => SendRow) => set({ rows: state.rows.map((r) => (r.itemId === itemId ? fn(r) : r)) })
  const rowFor = (itemId: string) => state.rows.find((r) => r.itemId === itemId)

  /** A send is being confirmed or is running, here or from another screen: the rows must not change under it. */
  const busy = () => state.phase.kind === 'confirming' || state.phase.kind === 'sending' || deps.guard.state() === 'in_flight'

  /** Stops the row's request, if any, and puts the row back as it was before it. */
  function stop(itemId: string) {
    const running = requests.get(itemId)
    if (!running) return
    requests.delete(itemId)
    running.abort()
    patchRow(itemId, (r) => settleAborted([r])[0])
  }

  /**
   * Takes the row for a new request. `stale()` is true once a newer request took the row, the request was
   * stopped or the app left the foreground: nothing may be written then. `parent` stops it with a whole search.
   */
  function claim(itemId: string, parent?: AbortSignal) {
    stop(itemId)
    const own = new AbortController()
    requests.set(itemId, own)
    const e = epoch
    const onParent = () => {
      if (requests.get(itemId) === own) stop(itemId)
    }
    parent?.addEventListener('abort', onParent)
    return {
      signal: own.signal,
      stale: () => requests.get(itemId) !== own || own.signal.aborted || epoch !== e,
      done: () => {
        parent?.removeEventListener('abort', onParent)
        if (requests.get(itemId) === own) requests.delete(itemId)
      },
    }
  }

  function abortRequests() {
    for (const c of requests.values()) c.abort()
    requests.clear()
  }

  const messageFor = (err: unknown) => {
    if (err instanceof KrogerHttpError) return err.message
    log('kroger-send', err)
    return 'Could not search Kroger.'
  }

  const rank = (row: SendRow, words: string | null, products: ProductPage['products']) =>
    words === null ? rankProducts(row.text, products) : rankByWords(words, products)

  /** One cart add. A failure is logged with its kind and how long it took, and nothing about the items or the account. */
  async function addLogged(lines: CartLine[], modality: Modality): Promise<void> {
    const started = now()
    try {
      await deps.addToCart(lines, modality)
    } catch (err) {
      log('kroger-cart-add', new Error(`Cart add failed: ${describeCartFailure(err)} after ${now() - started} ms${describeSent(err)}`))
      throw err
    }
  }

  /**
   * Searches one row with the list item's words (`words` null) or the shopper's. Without `parent`, the
   * search was asked for on this row alone, so its outcome is also spoken.
   */
  async function searchOne(row: SendRow, store: KrogerStore, words: string | null, parent?: AbortSignal): Promise<void> {
    const term = words ?? searchTermFor(row.text)
    if (!term) return
    const request = claim(row.itemId, parent)
    patchRow(row.itemId, (r) => ({ ...r, status: 'loading', error: r.rejected ? r.error : null, paging: false, pageError: null }))
    try {
      const page = await deps.searchProducts(term, store.locationId, request.signal)
      // An answer that arrives after a newer request, or after the app left the foreground, is dropped.
      if (request.stale()) return
      const matches = rank(row, words, page.products)
      patchRow(row.itemId, (r) => withResults(r, matches, deps.memory.get(r.text), { words, locationId: store.locationId, nextStart: page.nextStart }))
      const answered = rowFor(row.itemId)
      if (!parent && answered) deps.announce?.(matchesAnnouncement(visibleMatches(answered).length, answered.text))
    } catch (err) {
      if (request.stale()) return
      const message = messageFor(err)
      patchRow(row.itemId, (r) => ({ ...r, status: 'error', error: message, rejected: false, retryWords: words }))
      if (!parent) deps.announce?.(message)
      if (err instanceof KrogerHttpError && FATAL_SEARCH_CODES.includes(err.code)) throw err
    } finally {
      request.done()
    }
  }

  /** A search the shopper asked for on one row. */
  async function searchRow(itemId: string, store: KrogerStore, words: string | null): Promise<void> {
    const row = rowFor(itemId)
    if (!row) return
    // From here on the rows hold results, so they are no longer rebuilt from the list.
    set({ searched: true })
    try {
      await searchOne(row, store, words)
    } catch {
      // The row already shows the error.
    }
  }

  /** A send from another screen ended while this one was showing its progress. */
  function adopt() {
    const result = deps.guard.result()
    // Another list's send: its counts say nothing about these rows. The guard still blocks adding if it must.
    if (!result || deps.guard.list() !== deps.listId) return
    pending = null
    if (result.kind === 'added') {
      search?.abort()
      abortRequests()
      deps.memory.clear()
      leftOut = null
      set({ rows: [], error: null, phase: result })
      return
    }
    // The one-at-a-time offer and the marks belong to the screen that sent.
    set({ error: null, phase: blockIfAdded(unmarked(result)) })
  }

  function finish(outcome: SendOutcome, e: number, sent: number) {
    const wiped = epoch !== e
    if (outcome.phase.kind === 'added') {
      // Done: drop what Kroger returned for this list and the remembered choices.
      deps.memory.clear()
      leftOut = null
      set({ rows: [], error: null, phase: outcome.phase })
      return
    }
    // The app went to the background during the send: what Kroger returned is not brought back, and a
    // "send one at a time" offer would have nothing included to send.
    let phase: SendPhase = outcome.phase
    if (wiped && phase.kind === 'rejected') phase = blockIfAdded(unmarked(phase))
    // A blocked partly added send shows the whole list again, as its text says (not only the rows left over).
    if (phase.kind === 'partly') {
      leftOut = null
      set(wiped ? { error: null, phase } : { rows: wipeRows(state.rows), searched: false, error: null, phase })
    } else if (wiped) {
      // The whole list, not what this send left over: nothing added stays hidden once the rows were wiped.
      set({ rows: wipeRows(state.rows), error: null, phase })
    } else {
      const added = state.rows.length - outcome.rows.length
      const before = leftOut?.confirmed ?? 0
      if (added > 0) leftOut = { confirmed: before + added, total: Math.max(leftOut?.total ?? 0, before + sent) }
      set({ rows: outcome.rows, error: null, phase })
    }
  }

  return {
    getState: () => state,
    guardState,

    follow() {
      const check = () => {
        const next = deps.guard.state()
        const ended = lastGuard === 'in_flight' && next !== 'in_flight'
        lastGuard = next
        if (ended && !ownSend) adopt()
      }
      const off = deps.guard.subscribe(check)
      check()
      return off
    },
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },

    loadItems(items) {
      if (state.searched || state.phase.kind === 'added') return
      const built = rowsForItems(items)
      // A field already open stays open with what was typed, as long as its item reads the same.
      const rows = built.rows.map((r) => {
        const old = rowFor(r.itemId)
        return old && old.text === r.text && old.draft !== null ? { ...r, draft: old.draft, draftError: old.draftError } : r
      })
      set({ rows, skipped: built.skipped })
    },

    async search(store) {
      // This screen's send keeps the rows and puts them back when it ends, so results found now would be lost.
      // A send from another screen does not touch these rows.
      if (state.phase.kind === 'confirming' || state.phase.kind === 'sending') return
      search?.abort()
      const ctl = new AbortController()
      search = ctl
      set({ searching: true, searched: true, error: null })
      try {
        const todo = rowsToSearch(state.rows)
        let next = 0
        const worker = async () => {
          try {
            while (next < todo.length && !ctl.signal.aborted) {
              // A row the shopper searched with their own words meanwhile is no longer this search's.
              const row = rowFor(todo[next++].itemId)
              if (row?.status === 'idle') await searchOne(row, store, null, ctl.signal)
            }
          } catch (err) {
            ctl.abort() // stops the other two workers and their requests
            throw err
          }
        }
        // Three at a time keeps the screen lively without a burst of requests. Wait for all three to stop
        // before the rows are settled, so none is left spinning.
        const results = await Promise.allSettled([worker(), worker(), worker()])
        const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failed) throw failed.reason
      } catch (err) {
        ctl.abort()
        // A search the app's leaving stopped has nothing to report.
        if (search === ctl) set({ error: err instanceof KrogerHttpError ? err.message : 'Could not search Kroger.' })
      } finally {
        // A newer search, or the app leaving the foreground, owns the screen's state now.
        if (search === ctl) set({ searching: false })
      }
    },

    async retry(itemId, store) {
      const row = rowFor(itemId)
      if (!row || busy()) return
      await searchRow(itemId, store, row.retryWords)
    },

    openSearch(itemId) {
      if (busy()) return
      patchRow(itemId, (r) => ({ ...r, draft: r.retryWords ?? r.words ?? searchTermFor(r.text) ?? r.text, draftError: null }))
    },

    editSearch(itemId, text) {
      patchRow(itemId, (r) => (r.draft === null ? r : { ...r, draft: text, draftError: null }))
    },

    cancelSearch(itemId) {
      if (busy()) return
      patchRow(itemId, (r) => ({ ...r, draft: null, draftError: null }))
    },

    async submitSearch(itemId, store) {
      const row = rowFor(itemId)
      if (!row || row.draft === null || busy()) return
      const term = typedTerm(row.draft)
      if (!term) {
        patchRow(itemId, (r) => ({ ...r, draftError: WORDS_TOO_SHORT_MESSAGE }))
        deps.announce?.(WORDS_TOO_SHORT_MESSAGE)
        return
      }
      patchRow(itemId, (r) => ({ ...r, draft: null, draftError: null }))
      // The app's own words, sent unchanged, are the original search.
      await searchRow(itemId, store, term === searchTermFor(row.text) ? null : term)
    },

    async originalSearch(itemId, store) {
      if (busy()) return
      // Whatever is still on its way for this row was for the other words.
      stop(itemId)
      const row = rowFor(itemId)
      if (!row) return
      patchRow(itemId, (r) => ({ ...r, draft: null, draftError: null, retryWords: null }))
      const held = row.original
      if (held) {
        patchRow(itemId, (r) => withResults(r, held.matches, deps.memory.get(r.text), held))
        const back = rowFor(itemId)
        if (back) deps.announce?.(matchesAnnouncement(visibleMatches(back).length, back.text))
      } else if (row.words === null && row.answered) {
        // A search with other words failed: the item's own results never left the row.
        patchRow(itemId, (r) => ({ ...r, status: 'done', error: null }))
      } else if (searchTermFor(row.text)) {
        await searchRow(itemId, store, null)
      } else {
        patchRow(itemId, withoutResults)
      }
    },

    async more(itemId) {
      const row = rowFor(itemId)
      if (!row || busy() || row.status === 'loading' || row.paging || !hasMore(row)) return
      const before = visibleMatches(row).length
      const added = () => visibleMatches(rowFor(itemId) ?? row).length - before
      const step = revealMore(row)
      patchRow(itemId, () => step.row)
      const term = row.words ?? searchTermFor(row.text)
      if (!step.needsPage || !term || !row.locationId) {
        deps.announce?.(moreAnnouncement(added(), row.text))
        return
      }
      const request = claim(itemId)
      patchRow(itemId, (r) => ({ ...r, paging: true }))
      try {
        let start = row.nextStart
        for (let page = 0; start !== null && page < MAX_PAGES_PER_TAP; page++) {
          const loaded = rowFor(itemId)?.matches.length ?? 0
          const found = await deps.searchProducts(term, row.locationId, request.signal, start)
          if (request.stale()) return
          const ranked = rank(row, row.words, found.products)
          patchRow(itemId, (r) => withPage(r, ranked, found.nextStart, deps.memory.get(r.text)))
          start = found.nextStart
          if ((rowFor(itemId)?.matches.length ?? 0) > loaded) break
          // Pages of nothing but what is already listed: that is the end.
          if (page === MAX_PAGES_PER_TAP - 1) patchRow(itemId, (r) => ({ ...r, nextStart: null }))
        }
        patchRow(itemId, (r) => ({ ...r, paging: false }))
        deps.announce?.(moreAnnouncement(added(), row.text))
      } catch (err) {
        if (request.stale()) return
        const message = messageFor(err)
        patchRow(itemId, (r) => ({ ...r, paging: false, pageError: message }))
        deps.announce?.(added() > 0 ? `${moreAnnouncement(added(), row.text)} ${message}` : message)
      } finally {
        request.done()
      }
    },

    toggle(itemId, upc) {
      // Nothing is chosen under a send of these rows: it would be undone when the send ends.
      if (state.phase.kind === 'confirming' || state.phase.kind === 'sending') return
      patchRow(itemId, (r) => {
        const next = toggleSelect(r, upc)
        const p = selectedProduct(next)
        if (p) deps.memory.set(r.text, p.upc)
        return next
      })
    },
    setQuantity(itemId, quantity) {
      if (state.phase.kind === 'confirming' || state.phase.kind === 'sending') return
      patchRow(itemId, (r) => setQuantity(r, quantity))
    },

    requestConfirm(oneByOne, modality) {
      // A row whose new results are still on their way is not ready to be confirmed.
      if (state.rows.some((row) => row.status === 'loading')) return false
      const r = beginConfirm(state.phase, includedCount(state.rows), oneByOne, guardState())
      set({ phase: r.phase })
      if (r.proceed) {
        // A page still loading is dropped: the send keeps these rows and puts them back when it ends.
        for (const id of [...requests.keys()]) stop(id)
        pending = { rows: state.rows, modality }
      }
      return r.proceed
    },

    cancelConfirm() {
      pending = null
      set({ phase: cancelConfirm(state.phase) })
    },

    async confirmSend() {
      // Only the one open confirmation can start a send, so a double tap never adds twice.
      const before = state.phase
      const own = ownPartial()
      const earlier = leftOut
      const step = beginSend(before)
      set({ phase: step.phase })
      if (!step.proceed || !pending) return
      const { rows, modality } = pending
      pending = null
      // Adding the rest of this screen's partly added send releases that send's own hold.
      if (own && deps.guard.result() === own) deps.guard.acknowledge()
      ownSend = true
      if (!deps.guard.begin(deps.listId)) {
        ownSend = false
        set({ phase: cancelConfirm(before) })
        return
      }
      const count = includedCount(rows)
      set({ error: null, phase: { kind: 'sending', count } })
      const e = epoch
      let outcome: SendOutcome
      try {
        outcome = step.oneByOne
          ? await performOneByOne(addLogged, rows, modality, {
              onProgress: (at, total) => set({ phase: { kind: 'sending', count, progress: { at, total } } }),
              shouldStop: deps.inBackground,
            })
          : await performSend(addLogged, rows, modality)
      } catch (err) {
        // The run reports its own failures; this is only a net so the guard is never left taken.
        log('kroger-send', err)
        outcome = { phase: { kind: 'uncertain' }, rows: [...rows] }
      }
      const result = withEarlier(earlier, outcome.phase)
      // Settled even when the screen has been left, so the guard never stays taken, and a screen opened
      // meanwhile can show the result.
      deps.guard.settle(result)
      ownSend = false
      finish({ ...outcome, phase: result }, e, count)
    },

    acknowledge() {
      deps.guard.acknowledge()
      set({ phase: acknowledgeUncertain(state.phase) })
    },

    background(brief = false) {
      epoch++
      search?.abort()
      abortRequests()
      pending = null
      let phase = state.phase
      // A stale tap on the open confirmation must stop at beginSend, and a rejected banner would offer
      // a one-at-a-time send of rows that are gone. A partly added send becomes a block: the list is about
      // to show the added items again.
      if (phase.kind === 'confirming') phase = cancelConfirm(phase)
      phase = blockIfAdded(phase)
      // The rows are about to be whole again. If they left added items out, say so and block, even after an
      // earlier check: that check was made with only the rest on screen. A send in flight carries the count itself.
      if (leftOut && (phase.kind === 'idle' || phase.kind === 'rejected')) {
        phase = { kind: 'partly', ...leftOut }
        deps.guard.hold(phase, deps.listId)
      }
      leftOut = null
      if (phase.kind === 'rejected') phase = IDLE
      set({ searching: false, searched: false, error: null, rows: wipeRows(state.rows, brief), phase })
    },

    dispose() {
      search?.abort()
      abortRequests()
      // A screen opened again lists every item, so the same rule as background() applies to it. No effect
      // while a check is already due or a send is in flight (that send carries the count itself).
      if (leftOut) deps.guard.hold({ kind: 'partly', ...leftOut }, deps.listId)
    },
  }
}
