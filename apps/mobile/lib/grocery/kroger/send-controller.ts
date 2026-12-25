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
import { rankProducts, searchTermFor, type KrogerProduct } from './match'
import type { ChoiceMemory } from './session'
import type { GuardState, SendGuard } from './send-guard'
import {
  IDLE,
  acknowledgeUncertain,
  beginConfirm,
  beginSend,
  blockIfAdded,
  cancelConfirm,
  describeCartFailure,
  describeSent,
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
  unmarked,
  withEarlier,
  type EarlierAdds,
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
  // A screen opened again while a result still waits for the user's check starts from that result. Its rows
  // are the whole list again, so a partly added send is blocked like an unknown outcome.
  const held = deps.guard.state() === 'unsure' && deps.guard.list() === deps.listId ? deps.guard.result() : null
  let state: SendControllerState = { rows: [], skipped: 0, searched: false, searching: false, error: null, phase: held ? blockIfAdded(held) : IDLE }
  const listeners = new Set<() => void>()
  let epoch = 0
  let search: AbortController | null = null
  const retries = new Set<AbortController>()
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

  /** A send from another screen ended while this one was showing its progress. */
  function adopt() {
    const result = deps.guard.result()
    // Another list's send: its counts say nothing about these rows. The guard still blocks adding if it must.
    if (!result || deps.guard.list() !== deps.listId) return
    pending = null
    if (result.kind === 'added') {
      search?.abort()
      for (const c of retries) c.abort()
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
      patchRow(itemId, (r) => {
        const next = toggleSelect(r, upc)
        const p = selectedProduct(next)
        if (p) deps.memory.set(r.text, p.upc)
        return next
      })
    },
    setQuantity: (itemId, quantity) => patchRow(itemId, (r) => setQuantity(r, quantity)),

    requestConfirm(oneByOne, modality) {
      const r = beginConfirm(state.phase, includedCount(state.rows), oneByOne, guardState())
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

    background() {
      epoch++
      search?.abort()
      for (const c of retries) c.abort()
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
      set({ searching: false, searched: false, error: null, rows: wipeRows(state.rows), phase })
    },

    dispose() {
      search?.abort()
      for (const c of retries) c.abort()
      // A screen opened again lists every item, so the same rule as background() applies to it. No effect
      // while a check is already due or a send is in flight (that send carries the count itself).
      if (leftOut) deps.guard.hold({ kind: 'partly', ...leftOut }, deps.listId)
    },
  }
}
