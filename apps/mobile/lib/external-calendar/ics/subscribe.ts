/**
 * Subscribing (R1.4): the address is checked, then the feed is downloaded and
 * parsed, and only a feed that works is saved. A failure saves nothing and says
 * why. Pure logic over an injected fetch and store.
 */
import type { FetchFeedResult } from './fetch-feed'
import { resolveName, validateSubscribe } from './form'
import { INVALID_CALENDAR_MESSAGE, endsLikeCalendar } from './refresh'
import { looksLikeCalendar, parseCalendar } from './parse'
import type { IcsSubscription } from './types'

export interface SubscribeInput {
  /** What the user typed. */
  url: string
  /** What the user typed; may be empty. */
  name: string
  color: string
  memberIds: readonly string[]
  /** The stored addresses of the household's subscriptions, for the duplicate and limit checks. */
  existingUrls: readonly string[]
}

export interface SubscribeDeps {
  now: () => Date
  fetch: (url: string, opts: { cache: null; signal?: AbortSignal }) => Promise<FetchFeedResult>
  store: {
    create(
      input: { url: string; name: string; color: string; memberIds: string[] },
      feed: { body: string; etag: string | null; lastModified: string | null; at: string }
    ): Promise<IcsSubscription>
  }
}

export type SubscribeResult = { ok: true; subscription: IcsSubscription } | { ok: false; field: 'url'; message: string }

export async function subscribeToFeed(deps: SubscribeDeps, input: SubscribeInput, opts: { signal?: AbortSignal } = {}): Promise<SubscribeResult> {
  const check = validateSubscribe({ url: input.url, existingUrls: input.existingUrls })
  if (!check.ok) return check
  const cantSubscribe = (reason: string): SubscribeResult => ({ ok: false, field: 'url', message: `Couldn't subscribe: ${reason}` })

  const res = await deps.fetch(check.url, { cache: null, signal: opts.signal })
  if (!res.ok) return cantSubscribe(res.message)
  if (res.notModified || !looksLikeCalendar(res.text)) return cantSubscribe(INVALID_CALENDAR_MESSAGE)

  if (!endsLikeCalendar(res.text)) return cantSubscribe('the calendar download was cut off, so it was not saved')

  const feed = parseCalendar(res.text)
  const name = resolveName({ typed: input.name, feedName: feed.name, host: check.host })
  try {
    const subscription = await deps.store.create(
      { url: check.url, name, color: input.color, memberIds: [...input.memberIds] },
      { body: res.text, etag: res.etag, lastModified: res.lastModified, at: deps.now().toISOString() }
    )
    return { ok: true, subscription }
  } catch (err) {
    return { ok: false, field: 'url', message: err instanceof Error ? err.message : 'Could not save the calendar.' }
  }
}
