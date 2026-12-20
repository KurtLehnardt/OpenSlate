/**
 * Downloads a calendar feed on the device. It reuses the recipe web-link import's
 * hardened pieces (the address policy, hand-followed redirects, the streaming
 * body reader, charset decoding; lib/recipe-import/) with calendar rules:
 *
 * - https only, checked again for every redirect (at most 5, followed by hand);
 * - 15 seconds in total, redirects and body included; the caller can cancel;
 * - the body is read as a stream and stops at 5 MB;
 * - a calendar content type (or none, or plain text) and a body that starts
 *   with BEGIN:VCALENDAR; a web page is refused;
 * - a conditional GET (If-None-Match, If-Modified-Since) only while the caller
 *   holds a cached copy;
 * - no cookies or credentials, and nothing from the household: a GET with the
 *   User-Agent, an Accept header and the conditional headers.
 *
 * The address may be a secret, so no message or result ever contains it.
 */
import { resolveWebUrl } from '@skylite/shared'
import { decodePage, readBody, type PageFetch, type PageResponse } from '../../recipe-import/fetch-page'
import { checkWebUrl } from '../../recipe-import/url-policy'
import { looksLikeCalendar } from './parse'
import { normalizeFeedUrl } from './url'

export const FEED_TIMEOUT_MS = 15_000
export const FEED_MAX_REDIRECTS = 5
export const FEED_MAX_BYTES = 5 * 1024 * 1024

export type FetchFeedErrorCode =
  | 'bad_url'
  | 'offline'
  | 'timeout'
  | 'cancelled'
  | 'too_large'
  | 'not_a_feed'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'server_error'
  | 'too_many_redirects'

export type FetchFeedResult =
  | { ok: true; notModified: false; text: string; etag: string | null; lastModified: string | null }
  | { ok: true; notModified: true }
  | { ok: false; code: FetchFeedErrorCode; message: string }

export interface FetchFeedOptions {
  fetchImpl: PageFetch
  userAgent: string
  /** The user's cancel. */
  signal?: AbortSignal
  timeoutMs?: number
  maxBytes?: number
  /** The validators of the cached copy; null or absent when there is no copy (nothing conditional is sent). */
  cache?: { etag: string | null; lastModified: string | null } | null
}

/** The reasons, written to follow "Couldn't update: " or "Couldn't subscribe: ", so they start in lower case. */
export const FEED_ERROR_MESSAGES: Record<Exclude<FetchFeedErrorCode, 'bad_url'>, string> = {
  offline: 'you appear to be offline, or the server could not be reached',
  timeout: 'the calendar server took too long to answer (over 15 seconds)',
  cancelled: 'cancelled',
  too_large: 'that calendar file is too large (over 5 MB)',
  not_a_feed: 'that address did not return a calendar feed',
  forbidden: 'the calendar owner has not shared this address, or it has been reset',
  not_found: 'that calendar address was not found. It may have been reset or deleted',
  rate_limited: 'the calendar server says there were too many requests. Try again later',
  server_error: 'the calendar server had a problem. Try again later',
  too_many_redirects: 'that calendar address redirected too many times',
}

export const NOT_A_PAGE_MESSAGE = 'that address is a web page, not a calendar feed'

const fail = (code: FetchFeedErrorCode, message?: string): FetchFeedResult => ({
  ok: false,
  code,
  message: message ?? (code === 'bad_url' ? 'that address cannot be used' : FEED_ERROR_MESSAGES[code]),
})

const ACCEPTED_TYPES = new Set(['text/calendar', 'application/ics', 'text/x-vcalendar', 'application/calendar', 'text/plain', 'application/octet-stream', 'application/x-ical'])
const WEB_PAGE_TYPES = new Set(['text/html', 'application/xhtml+xml'])

/**
 * A calendar is UTF-8 (RFC 5545) unless the HTTP Content-Type header names a
 * charset. A charset hint inside the body is a web page convention and is ignored,
 * so a calendar whose text happens to contain "charset=..." is not misread.
 */
export function decodeFeed(bytes: Uint8Array, contentType: string | null): string {
  return decodePage(bytes, /charset\s*=/i.test(contentType ?? '') ? contentType : 'text/calendar; charset=utf-8')
}

async function discard(resp: PageResponse): Promise<void> {
  try {
    await resp.body?.getReader().cancel('not needed')
  } catch {
    // ignore
  }
}

/** Downloads one feed by hand-followed redirects. Never throws. */
export async function fetchFeed(rawUrl: string, options: FetchFeedOptions): Promise<FetchFeedResult> {
  const timeoutMs = options.timeoutMs ?? FEED_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? FEED_MAX_BYTES
  const first = normalizeFeedUrl(rawUrl)
  if (!first.ok) return fail('bad_url', first.message)

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onUserAbort = () => controller.abort()
  // Rejects when the request is aborted, so a stalled read cannot outlive the timeout.
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('aborted')))
  })
  aborted.catch(() => undefined)
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer)
      return fail('cancelled')
    }
    options.signal.addEventListener('abort', onUserAbort)
  }

  const stopped = () => fail(timedOut ? 'timeout' : 'cancelled')
  // The feed address may be a secret and the text is kept in the database, so the request asks that no copy be kept (Cache-Control: no-store).
  // expo/fetch passes on only credentials, headers, method and redirect, so a `cache` option would be dropped, and the header is a request,
  // not a guarantee that the system's URL cache holds nothing (see item 18 of the device checklist in docs/specs/ics-subscriptions.md).
  const headers: Record<string, string> = { 'User-Agent': options.userAgent, Accept: 'text/calendar, text/plain;q=0.8, */*;q=0.1', 'Cache-Control': 'no-store' }
  if (options.cache?.etag) headers['If-None-Match'] = options.cache.etag
  if (options.cache?.lastModified) headers['If-Modified-Since'] = options.cache.lastModified

  try {
    let current = first.url
    for (let hop = 0; hop <= FEED_MAX_REDIRECTS; hop++) {
      if (hop > 0) {
        const check = checkWebUrl(current)
        if (!check.ok) {
          const insecure = /^http:/i.test(current)
          return fail('bad_url', insecure ? 'that calendar redirected to an insecure (http) address, so it was not followed' : 'that calendar redirected to an address that cannot be used')
        }
        current = check.url
      }
      let resp: PageResponse
      try {
        resp = await Promise.race([
          options.fetchImpl(current, { method: 'GET', headers: { ...headers }, redirect: 'manual', credentials: 'omit', signal: controller.signal }),
          aborted,
        ])
      } catch {
        return controller.signal.aborted ? stopped() : fail('offline')
      }
      const status = resp.status
      if (status >= 300 && status < 400 && status !== 304) {
        const location = resp.headers.get('location')
        await discard(resp)
        if (!location) return fail('server_error')
        const next = resolveWebUrl(location, current)
        if (!next) return fail('bad_url', 'that calendar redirected to an address that cannot be used')
        current = next
        continue
      }
      if (status === 304) {
        await discard(resp)
        return { ok: true, notModified: true }
      }
      if (status === 401 || status === 403) return (await discard(resp), fail('forbidden'))
      if (status === 404 || status === 410) return (await discard(resp), fail('not_found'))
      if (status === 429) return (await discard(resp), fail('rate_limited'))
      if (status >= 500) return (await discard(resp), fail('server_error'))
      if (status < 200 || status >= 300 || status === 204) return (await discard(resp), fail('server_error', 'the calendar server did not send a calendar'))

      const type = resp.headers.get('content-type')
      const base = type ? type.split(';')[0].trim().toLowerCase() : ''
      if (WEB_PAGE_TYPES.has(base)) return (await discard(resp), fail('not_a_feed', NOT_A_PAGE_MESSAGE))
      if (base !== '' && !ACCEPTED_TYPES.has(base)) return (await discard(resp), fail('not_a_feed'))

      let bytes: Uint8Array | 'too_large'
      try {
        bytes = await Promise.race([readBody(resp, maxBytes, maxBytes), aborted])
      } catch {
        return controller.signal.aborted ? stopped() : fail('offline')
      }
      if (bytes === 'too_large') return fail('too_large')
      if (controller.signal.aborted) return stopped()
      const text = decodeFeed(bytes, type).replace(/^\uFEFF/, '')
      if (!looksLikeCalendar(text)) return fail('not_a_feed')
      return { ok: true, notModified: false, text, etag: resp.headers.get('etag'), lastModified: resp.headers.get('last-modified') }
    }
    return fail('too_many_redirects')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onUserAbort)
  }
}
