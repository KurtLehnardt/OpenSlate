/**
 * The life of the send screen, with no React in it: confirming and sending a cart add, settling the
 * app wide send guard, acknowledging an unknown outcome, searching (three at a time, with retry) and
 * wiping what Kroger returned when the app leaves the foreground.
 *
 * Background wipe and the epoch: leaving the foreground bumps `epoch`. Anything that started before
 * the bump (a search, a retry, a send that is still waiting for Kroger) holds the older epoch, so its
 * late answer cannot bring matches, products or prices back onto the screen. A send still settles the
 * guard and reports its phase, but its rows come back wiped.
 *
 * The screen only renders `getState()` and forwards taps, so this file is tested on Node.
 */
import type { CartLine, KrogerStore, Modality } from './client'
import { KrogerHttpError } from './http'
import { rankProducts, searchTermFor, type KrogerProduct } from './match'
import type { ChoiceMemory } from './session'
import type { SendGuard } from './send-guard'
import {
  IDLE,
  acknowledgeUncertain,
  beginConfirm,
  beginSend,
  cancelConfirm,
  describeCartFailure,
  includedCount,
  performOneByOne,
  performSend,
  rowsForItems,
  rowsToSearch,
  selectedProduct,
  setQuantity,
  settleAborted,
  toggleSelect,
  withResults,
  wipeRows,
  type SendOutcome,
  type SendPhase,
  type SendRow,
} from './send-state'

/** A failure of this kind will fail every other item the same way, so a search stops at the first. */
const FATAL_SEARCH_CODES = ['invalid_grant', 'unauthorized', 'bad_credentials', 'signed_out', 'rate_limited', 'not_connected', 'forbidden']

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
  searchProducts(term: string, locationId: string, signal: AbortSignal): Promise<KrogerProduct[]>
  addToCart(lines: CartLine[], modality: Modality): Promise<void>
  guard: SendGuard
  memory: ChoiceMemory
  logError?: (scope: string, err: unknown) => void
  now?: () => number
}

export interface SendController {
  getState(): SendControllerState
  subscribe(listener: () => void): () => void
  /** Builds the rows from the list's items. Does nothing once a search began or the items were added. */
  loadItems(items: ReadonlyArray<{ id: string; text: string; checked: boolean }>): void
  search(store: KrogerStore): Promise<void>
  retry(itemId: string, store: KrogerStore): Promise<void>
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
  /** The app left the foreground. */
  background(): void
  /** The screen is gone: stops searches. A send in flight still settles the guard. */
  dispose(): void
}

export function createSendController(deps: SendControllerDeps): SendController {
  const log = deps.logError ?? (() => undefined)
  const now = deps.now ?? Date.now
  let state: SendControllerState = { rows: [], skipped: 0, searched: false, searching: false, error: null, phase: IDLE }
  const listeners = new Set<() => void>()
  let epoch = 0
  let search: AbortController | null = null
  const retries = new Set<AbortController>()
  /** What the open confirmation will send: the rows and delivery choice seen when the user tapped Add. */
  let pending: { rows: SendRow[]; modality: Modality } | null = null

  const set = (patch: Partial<SendControllerState>) => {
    state = { ...state, ...patch }
    for (const l of [...listeners]) l()
  }
  const patchRow = (itemId: string, fn: (r: SendRow) => SendRow) => set({ rows: state.rows.map((r) => (r.itemId === itemId ? fn(r) : r)) })

  /** One cart add. A failure is logged with its kind and how long it took, and nothing about the items or the account. */
  async function addLogged(lines: CartLine[], modality: Modality): Promise<void> {
    const started = now()
    try {
      await deps.addToCart(lines, modality)
    } catch (err) {
      log('kroger-cart-add', new Error(`Cart add failed: ${describeCartFailure(err)} after ${now() - started} ms`))
      throw err
    }
  }

  async function searchOne(row: SendRow, store: KrogerStore, signal: AbortSignal): Promise<void> {
    const term = searchTermFor(row.text)
    if (!term) return
    const e = epoch
    patchRow(row.itemId, (r) => ({ ...r, status: 'loading', error: null }))
    // An answer that arrives after the app left the foreground, or after the search was stopped, is dropped.
    const stale = () => signal.aborted || epoch !== e
    try {
      const found = await deps.searchProducts(term, store.locationId, signal)
      if (stale()) return
      const matches = rankProducts(row.text, found)
      patchRow(row.itemId, (r) => withResults(r, matches, deps.memory.get(row.text)))
    } catch (err) {
      if (stale()) return
      const message = err instanceof KrogerHttpError ? err.message : 'Could not search Kroger.'
      if (!(err instanceof KrogerHttpError)) log('kroger-send', err)
      patchRow(row.itemId, (r) => ({ ...r, status: 'error', error: message }))
      if (err instanceof KrogerHttpError && FATAL_SEARCH_CODES.includes(err.code)) throw err
    }
  }

  function finish(outcome: SendOutcome, e: number) {
    const wiped = epoch !== e
    if (outcome.phase.kind === 'added') {
      // Done: drop what Kroger returned for this list and the remembered choices.
      deps.memory.clear()
      set({ rows: [], error: null, phase: outcome.phase })
      return
    }
    // The app went to the background during the send: what Kroger returned is not brought back, and a
    // "send one at a time" offer would have nothing included to send.
    const phase = wiped && outcome.phase.kind === 'rejected' ? { ...outcome.phase, oneByOne: false } : outcome.phase
    set({ rows: wiped ? wipeRows(outcome.rows) : outcome.rows, error: null, phase })
  }

  return {
    getState: () => state,
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },

    loadItems(items) {
      if (state.searched || state.phase.kind === 'added') return
      const built = rowsForItems(items)
      set({ rows: built.rows, skipped: built.skipped })
    },

    async search(store) {
      search?.abort()
      const ctl = new AbortController()
      search = ctl
      set({ searching: true, searched: true, error: null })
      try {
        const todo = rowsToSearch(state.rows)
        let next = 0
        const worker = async () => {
          try {
            while (next < todo.length && !ctl.signal.aborted) await searchOne(todo[next++], store, ctl.signal)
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
        if (search === ctl) {
          set({ searching: false })
          // Rows left spinning by an aborted search go back to idle, so Search shows again for them.
          if (ctl.signal.aborted) set({ rows: settleAborted(state.rows) })
        }
      }
    },

    async retry(itemId, store) {
      const row = state.rows.find((r) => r.itemId === itemId)
      if (!row) return
      // Own controller, so leaving the foreground or the screen stops it like any search.
      const ctl = new AbortController()
      retries.add(ctl)
      try {
        await searchOne(row, store, ctl.signal)
      } catch {
        // The row already shows the error.
      } finally {
        retries.delete(ctl)
        if (ctl.signal.aborted) set({ rows: settleAborted(state.rows) })
      }
    },

    toggle(itemId, upc) {
      // Choosing again after a partly added send starts the next add: its result leaves the bar.
      if (state.phase.kind === 'rejected' && state.phase.confirmed) set({ phase: IDLE })
      patchRow(itemId, (r) => {
        const next = toggleSelect(r, upc)
        const p = selectedProduct(next)
        if (p) deps.memory.set(r.text, p.upc)
        return next
      })
    },
    setQuantity: (itemId, quantity) => patchRow(itemId, (r) => setQuantity(r, quantity)),

    requestConfirm(oneByOne, modality) {
      const r = beginConfirm(state.phase, includedCount(state.rows), oneByOne, deps.guard.state())
      set({ phase: r.phase })
      if (r.proceed) pending = { rows: state.rows, modality }
      return r.proceed
    },

    cancelConfirm() {
      pending = null
      set({ phase: cancelConfirm(state.phase) })
    },

    async confirmSend() {
      // Only the one open confirmation can start a send, so a double tap never adds twice.
      const before = state.phase
      const step = beginSend(before)
      set({ phase: step.phase })
      if (!step.proceed || !pending) return
      const { rows, modality } = pending
      pending = null
      if (!deps.guard.begin()) {
        set({ phase: cancelConfirm(before) })
        return
      }
      const count = includedCount(rows)
      set({ error: null, phase: { kind: 'sending', count } })
      const e = epoch
      let outcome: SendOutcome
      try {
        outcome = step.oneByOne
          ? await performOneByOne(addLogged, rows, modality, (at, total) => set({ phase: { kind: 'sending', count, progress: { at, total } } }))
          : await performSend(addLogged, rows, modality)
      } catch (err) {
        // The run reports its own failures; this is only a net so the guard is never left taken.
        log('kroger-send', err)
        outcome = { phase: { kind: 'uncertain' }, rows: [...rows] }
      }
      // Settled even when the screen has been left, so the guard never stays taken.
      deps.guard.settle(outcome.phase.kind === 'added' ? 'added' : outcome.phase.kind === 'uncertain' ? 'uncertain' : 'rejected')
      finish(outcome, e)
    },

    acknowledge() {
      deps.guard.acknowledge()
      set({ phase: acknowledgeUncertain(state.phase) })
    },

    background() {
      epoch++
      search?.abort()
      for (const c of retries) c.abort()
      pending = null
      let phase = state.phase
      // A stale tap on the open confirmation must stop at beginSend, and a rejected banner would offer
      // a one-at-a-time send of rows that are gone. A banner saying some items were added stays: opening
      // the cart leaves the app, and the result must still be there on the way back.
      if (phase.kind === 'confirming') phase = cancelConfirm(phase)
      if (phase.kind === 'rejected' && !phase.confirmed) phase = IDLE
      set({ searching: false, searched: false, error: null, rows: wipeRows(state.rows), phase })
    },

    dispose() {
      search?.abort()
      for (const c of retries) c.abort()
    },
  }
}
