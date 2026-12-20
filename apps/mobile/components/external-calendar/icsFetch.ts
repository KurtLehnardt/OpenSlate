/**
 * The real network piece of calendar subscriptions: expo's streaming fetch and the
 * app version for the User-Agent. The rules (address policy, redirects, limits,
 * errors) are pure and live in lib/external-calendar/ics/fetch-feed.ts. This is
 * the only file of the feature that imports expo/fetch, and it only ever requests
 * an address the user typed.
 */
import { fetch as expoFetch } from 'expo/fetch'
import { getAppVersionInfo } from '../../lib/app-info'
import type { PageFetch } from '../../lib/recipe-import/fetch-page'
import { fetchFeed, type FetchFeedResult } from '../../lib/external-calendar/ics/fetch-feed'
import { buildFeedUserAgent } from '../../lib/external-calendar/user-agent'

const feedFetch: PageFetch = (url, init) => expoFetch(url, init) as unknown as ReturnType<PageFetch>

/** Downloads one feed. Never throws. */
export function downloadFeed(url: string, opts: { cache: { etag: string | null; lastModified: string | null } | null; signal?: AbortSignal }): Promise<FetchFeedResult> {
  return fetchFeed(url, { fetchImpl: feedFetch, userAgent: buildFeedUserAgent(getAppVersionInfo().version), signal: opts.signal, cache: opts.cache })
}
