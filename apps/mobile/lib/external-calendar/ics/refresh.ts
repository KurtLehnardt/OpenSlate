/**
 * Keeping subscriptions current (R6). Pure logic over an injected store and an
 * injected fetch, so it is tested on Node; the app binds the real ones in
 * components/external-calendar/.
 *
 * - A subscription is stale when it has no successful update or the last one is
 *   30 minutes old. The time recorded is when the attempt STARTED, and the
 *   automatic triggers allow a minute of slack, so the 30-minute timer always
 *   finds the subscription stale (it used to wait for the next tick, 60 minutes).
 * - Automatic refreshes (foreground, every 30 minutes) go through refreshStale,
 *   which retries a failing subscription at most every 5 minutes.
 * - A refresh of one subscription is never started twice at once: callers share
 *   the request in flight. The request stops only when every caller that is
 *   waiting for it has cancelled, and a caller that cancels hears "cancelled"
 *   while the others still get the real answer.
 * - A cancelled request (the screen went away) is not a failure: it records no
 *   error and does not start the retry pause.
 * - A download is parsed before it replaces the saved copy. It must be a whole
 *   calendar (END:VCALENDAR near its end). An automatic refresh also refuses a
 *   download with no events when the saved copy had some (a glitch on the
 *   server); a manual "Refresh now" accepts it, since the user asked and the
 *   calendar may really be empty. A refused download leaves the last good copy
 *   and records the reason.
 * - The time recorded for every subscription of one automatic run is the start
 *   of the whole run, so the ones queued behind a slow feed are not late for the
 *   next 30-minute tick.
 * - Refreshes run one subscription at a time, so a 5 MB feed does not multiply
 *   memory use, and one failure never stops the rest.
 * - A failure keeps the cached copy and the last success time, and stores a plain
 *   reason (never the address).
 */
import type { FetchFeedResult } from './fetch-feed'
import { looksLikeCalendar, parseCalendar } from './parse'
import type { IcsFeedCache, IcsFeedDownload, IcsSubscription } from './types'

export const STALE_AFTER_MS = 30 * 60_000
export const RETRY_AFTER_ERROR_MS = 5 * 60_000

/** The automatic triggers treat a subscription as stale this much before 30 minutes, so a timer that fires a little early still refreshes. */
export const AUTO_REFRESH_SLACK_MS = 60_000

export const INVALID_CALENDAR_MESSAGE = 'that address did not return a valid calendar'
export const TRUNCATED_CALENDAR_MESSAGE = 'the calendar download was cut off, so the saved copy was kept'
export const EMPTY_CALENDAR_MESSAGE = 'the calendar came back with no events, so the saved copy was kept'

/** True when the last successful update is missing, unreadable, or 30 minutes (less `slackMs`) old or more. */
export function isStale(lastSuccessAt: string | null, now: Date, slackMs = 0): boolean {
  if (!lastSuccessAt) return true
  const at = Date.parse(lastSuccessAt)
  if (!Number.isFinite(at)) return true
  const age = now.getTime() - at
  return age >= STALE_AFTER_MS - slackMs
}

/** How much of the end of a download is searched for END:VCALENDAR (a feed may be followed by blank space or stray bytes). */
const END_WINDOW_CHARS = 4096

/** True when END:VCALENDAR is near the end of the text, so a download that was cut off is not mistaken for a whole one. */
export function endsLikeCalendar(text: string): boolean {
  return text.slice(-END_WINDOW_CHARS).toLowerCase().includes('end:vcalendar')
}

const hasEvents = (text: string) => /BEGIN:VEVENT/i.test(text)

export interface RefreshStore {
  list(): Promise<IcsSubscription[]>
  get(id: string): Promise<IcsSubscription | null>
  loadCache(id: string): Promise<IcsFeedCache | null>
  saveSuccess(id: string, result: { feed: IcsFeedDownload | null; at: string }): Promise<void>
  saveError(id: string, message: string): Promise<void>
}

/** `cancelled` is set when the caller (or everyone waiting) cancelled: not a failure of the feed, and not recorded. */
export type RefreshResult = { id: string; ok: true } | { id: string; ok: false; message: string; cancelled?: true }

export interface RefresherDeps {
  store: RefreshStore
  fetch: (url: string, opts: { cache: { etag: string | null; lastModified: string | null } | null; signal?: AbortSignal }) => Promise<FetchFeedResult>
  now: () => Date
}

export interface RefreshOptions {
  signal?: AbortSignal
  /** An automatic refresh (see the header): refuses a download with no events when the saved copy had some. Default: false. */
  auto?: boolean
  /** The time to record as the update time (default: when this subscription's attempt started). */
  startedAt?: Date
}

export interface Refresher {
  /** Refreshes one subscription now (the manual "Refresh now"); shares a request already in flight. */
  refresh(id: string, opts?: RefreshOptions): Promise<RefreshResult>
  /** Every enabled subscription, one at a time. */
  refreshAll(opts?: { signal?: AbortSignal }): Promise<RefreshResult[]>
  /** Enabled subscriptions that are stale and not in their retry pause (the automatic triggers). */
  refreshStale(opts?: { signal?: AbortSignal }): Promise<RefreshResult[]>
}

interface Flight {
  promise: Promise<RefreshResult>
  controller: AbortController
  /** Callers still waiting; the request is aborted when the last one cancels. */
  waiting: number
}

export function createRefresher(deps: RefresherDeps): Refresher {
  const { store } = deps
  const inFlight = new Map<string, Flight>()
  const failedAt = new Map<string, number>()
  const cancelled = (id: string): RefreshResult => ({ id, ok: false, message: 'cancelled', cancelled: true })

  async function run(id: string, signal: AbortSignal, auto: boolean, began: Date | undefined): Promise<RefreshResult> {
    const startedAt = (began ?? deps.now()).toISOString()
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
      if (!res.ok) return res.code === 'cancelled' || signal.aborted ? cancelled(id) : await fail(res.message)
      if (signal.aborted) return cancelled(id)
      // The time of the attempt's start: the next 30-minute tick then finds the subscription stale.
      if (res.notModified) {
        if (!cached) return await fail('the calendar server did not send the calendar')
        await store.saveSuccess(id, { feed: null, at: startedAt })
      } else {
        if (!looksLikeCalendar(res.text)) return await fail(INVALID_CALENDAR_MESSAGE)
        if (!endsLikeCalendar(res.text)) return await fail(TRUNCATED_CALENDAR_MESSAGE)
        const parsed = parseCalendar(res.text)
        if (auto && parsed.events.length === 0 && cached && hasEvents(cached.body)) return await fail(EMPTY_CALENDAR_MESSAGE)
        await store.saveSuccess(id, { feed: { body: res.text, etag: res.etag, lastModified: res.lastModified }, at: startedAt })
      }
      failedAt.delete(id)
      return { id, ok: true }
    } catch {
      return signal.aborted ? cancelled(id) : await fail('something went wrong while updating')
    }
  }

  function refresh(id: string, opts: RefreshOptions = {}): Promise<RefreshResult> {
    let flight = inFlight.get(id)
    if (!flight) {
      const controller = new AbortController()
      const created: Flight = { controller, waiting: 0, promise: run(id, controller.signal, opts.auto === true, opts.startedAt).finally(() => {
          if (inFlight.get(id) === created) inFlight.delete(id)
        }) }
      inFlight.set(id, created)
      flight = created
    }
    const f = flight
    f.waiting++
    const { signal } = opts
    if (!signal) return f.promise
    const leave = () => {
      if (--f.waiting > 0) return
      // Nobody is waiting any more: stop the request, and let the next caller start a fresh one.
      f.controller.abort()
      if (inFlight.get(id) === f) inFlight.delete(id)
    }
    if (signal.aborted) {
      leave()
      return Promise.resolve(cancelled(id))
    }
    return new Promise<RefreshResult>((resolve) => {
      const onAbort = () => {
        leave()
        resolve(cancelled(id))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void f.promise.then((r) => {
        signal.removeEventListener('abort', onAbort)
        resolve(r)
      })
    })
  }

  async function each(ids: string[], opts: RefreshOptions): Promise<RefreshResult[]> {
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
      const now = deps.now() // the start of the whole run
      const due = (await store.list()).filter((s) => {
        if (!s.enabled || !isStale(s.last_success_at, now, AUTO_REFRESH_SLACK_MS)) return false
        const failed = failedAt.get(s.id)
        return failed === undefined || now.getTime() - failed >= RETRY_AFTER_ERROR_MS
      })
      return each(due.map((s) => s.id), { ...opts, auto: true, startedAt: now })
    },
  }
}
