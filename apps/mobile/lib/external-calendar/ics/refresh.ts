/**
 * Keeping subscriptions current (R6). Pure logic over an injected store and an
 * injected fetch, so it is tested on Node; the app binds the real ones in
 * components/external-calendar/.
 *
 * - A subscription is stale when it has no successful update or the last one is
 *   30 minutes old.
 * - Automatic refreshes (foreground, every 30 minutes) go through refreshStale,
 *   which retries a failing subscription at most every 5 minutes.
 * - A refresh of one subscription is never started twice at once: callers share
 *   the request in flight.
 * - Refreshes run one subscription at a time, so a 5 MB feed does not multiply
 *   memory use, and one failure never stops the rest.
 * - A failure keeps the cached copy and the last success time, and stores a plain
 *   reason (never the address).
 */
import type { FetchFeedResult } from './fetch-feed'
import { looksLikeCalendar } from './parse'
import type { IcsFeedCache, IcsFeedDownload, IcsSubscription } from './types'

export const STALE_AFTER_MS = 30 * 60_000
export const RETRY_AFTER_ERROR_MS = 5 * 60_000

export const INVALID_CALENDAR_MESSAGE = 'that address did not return a valid calendar'

/** True when the last successful update is missing, unreadable, or 30 minutes old or more. */
export function isStale(lastSuccessAt: string | null, now: Date): boolean {
  if (!lastSuccessAt) return true
  const at = Date.parse(lastSuccessAt)
  if (!Number.isFinite(at)) return true
  const age = now.getTime() - at
  return age >= STALE_AFTER_MS
}

export interface RefreshStore {
  list(): Promise<IcsSubscription[]>
  get(id: string): Promise<IcsSubscription | null>
  loadCache(id: string): Promise<IcsFeedCache | null>
  saveSuccess(id: string, result: { feed: IcsFeedDownload | null; at: string }): Promise<void>
  saveError(id: string, message: string): Promise<void>
}

export type RefreshResult = { id: string; ok: true } | { id: string; ok: false; message: string }

export interface RefresherDeps {
  store: RefreshStore
  fetch: (url: string, opts: { cache: { etag: string | null; lastModified: string | null } | null; signal?: AbortSignal }) => Promise<FetchFeedResult>
  now: () => Date
}

export interface Refresher {
  /** Refreshes one subscription now (the manual "Refresh now"); shares a request already in flight. */
  refresh(id: string, opts?: { signal?: AbortSignal }): Promise<RefreshResult>
  /** Every enabled subscription, one at a time. */
  refreshAll(opts?: { signal?: AbortSignal }): Promise<RefreshResult[]>
  /** Enabled subscriptions that are stale and not in their retry pause (the automatic triggers). */
  refreshStale(opts?: { signal?: AbortSignal }): Promise<RefreshResult[]>
}

export function createRefresher(deps: RefresherDeps): Refresher {
  const { store } = deps
  const inFlight = new Map<string, Promise<RefreshResult>>()
  const failedAt = new Map<string, number>()

  async function run(id: string, signal?: AbortSignal): Promise<RefreshResult> {
    const fail = async (message: string): Promise<RefreshResult> => {
      failedAt.set(id, deps.now().getTime())
      try {
        await store.saveError(id, message)
      } catch {
        // the subscription may have been deleted meanwhile
      }
      return { id, ok: false, message }
    }
    try {
      const sub = await store.get(id)
      if (!sub) return { id, ok: false, message: 'that calendar no longer exists' }
      const cached = await store.loadCache(id)
      // Validators only mean something while a copy exists to keep (a restored backup has none).
      const cache = cached ? { etag: sub.etag, lastModified: sub.last_modified } : null
      const res = await deps.fetch(sub.url, { cache, signal })
      if (!res.ok) return await fail(res.message)
      const at = deps.now().toISOString()
      if (res.notModified) {
        if (!cached) return await fail('the calendar server did not send the calendar')
        await store.saveSuccess(id, { feed: null, at })
      } else {
        if (!looksLikeCalendar(res.text)) return await fail(INVALID_CALENDAR_MESSAGE)
        await store.saveSuccess(id, { feed: { body: res.text, etag: res.etag, lastModified: res.lastModified }, at })
      }
      failedAt.delete(id)
      return { id, ok: true }
    } catch {
      return await fail('something went wrong while updating')
    }
  }

  function refresh(id: string, opts: { signal?: AbortSignal } = {}): Promise<RefreshResult> {
    const running = inFlight.get(id)
    if (running) return running
    const p = run(id, opts.signal).finally(() => inFlight.delete(id))
    inFlight.set(id, p)
    return p
  }

  async function each(ids: string[], opts: { signal?: AbortSignal }): Promise<RefreshResult[]> {
    const results: RefreshResult[] = []
    for (const id of ids) {
      if (opts.signal?.aborted) break
      results.push(await refresh(id, opts))
    }
    return results
  }

  return {
    refresh,
    refreshAll: async (opts = {}) => each((await store.list()).filter((s) => s.enabled).map((s) => s.id), opts),
    refreshStale: async (opts = {}) => {
      const now = deps.now()
      const due = (await store.list()).filter((s) => {
        if (!s.enabled || !isStale(s.last_success_at, now)) return false
        const failed = failedAt.get(s.id)
        return failed === undefined || now.getTime() - failed >= RETRY_AFTER_ERROR_MS
      })
      return each(due.map((s) => s.id), opts)
    },
  }
}
