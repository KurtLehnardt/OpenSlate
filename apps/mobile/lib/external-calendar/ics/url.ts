/**
 * The address of a calendar feed, as the user types or pastes it.
 *
 * The address may be a secret (Google's "secret address in iCal format" gives
 * read access to anyone who has it), so nothing in this file puts the address
 * into a message. Lists show only the host (feedHost) and the edit form shows a
 * masked form (maskFeedUrl).
 *
 * The address policy itself is the recipe web-link import's (checkWebUrl): https
 * only, port 443 only, no user name or password, no IP address, no localhost or
 * internal names.
 */
import { MAX_URL_CHARS, checkWebUrl } from '../../recipe-import/url-policy'

export const HTTP_REFUSED_MESSAGE = 'Plain http:// addresses are not allowed. Use the https:// address of the calendar.'

export type FeedUrlCheck = { ok: true; url: string; host: string } | { ok: false; message: string }

/** The recipe import's wording talks about importing; say it for a calendar. */
const forCalendar = (message: string) => message.replace(/\bcannot be imported\b/g, 'cannot be used').replace(/\bcan be imported\b/g, 'can be used')

/** Removes the quotes or angle brackets a pasted address is often wrapped in. */
function unwrap(input: string): string {
  let t = input.trim()
  const pairs: [string, string][] = [['<', '>'], ['"', '"'], ["'", "'"], ['“', '”']]
  for (const [open, close] of pairs) {
    if (t.length >= 2 && t.startsWith(open) && t.endsWith(close)) t = t.slice(1, -1).trim()
  }
  return t
}

/**
 * Turns what the user typed into the address to store and fetch: `webcal://` and
 * `webcals://` become `https://`, `http://` is refused, everything else must pass
 * the address policy.
 */
export function normalizeFeedUrl(input: unknown): FeedUrlCheck {
  if (typeof input !== 'string') return { ok: false, message: 'Enter the calendar address.' }
  let text = unwrap(input)
  if (text === '') return { ok: false, message: 'Enter the calendar address.' }
  if (text.length > MAX_URL_CHARS) return { ok: false, message: 'That address is too long.' }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)
  if (!scheme) return { ok: false, message: 'Enter the full address, starting with https:// or webcal://.' }
  const name = scheme[1].toLowerCase()
  if (name === 'webcal' || name === 'webcals') text = `https:${text.slice(scheme[0].length)}`
  else if (name === 'http') return { ok: false, message: HTTP_REFUSED_MESSAGE }
  else if (name !== 'https') return { ok: false, message: 'Only https:// and webcal:// addresses can be used.' }
  const check = checkWebUrl(text)
  if (!check.ok) return { ok: false, message: forCalendar(check.message) }
  return { ok: true, url: check.url, host: check.host }
}

/** True when `candidate` names a feed that `existing` already holds (compared after normalising). */
export function isDuplicateFeed(existing: readonly string[], candidate: string): boolean {
  const c = normalizeFeedUrl(candidate)
  if (!c.ok) return false
  return existing.some((e) => {
    const n = normalizeFeedUrl(e)
    return n.ok && n.url === c.url
  })
}

/** The host of an address, lower case; '' when there is none. Safe to show. */
export function feedHost(url: string): string {
  const m = /^https?:\/\/([^/?#:@]+)/i.exec(typeof url === 'string' ? url.trim() : '')
  return m ? m[1].toLowerCase() : ''
}

const MASK = '••••••'

/** `https://host/••••••`: enough to recognise the calendar, nothing that grants access. */
export function maskFeedUrl(url: string): string {
  const host = feedHost(url)
  return host === '' ? MASK : `https://${host}/${MASK}`
}

/** True for an address the database may hold: https, within the length limit, no control characters. */
export function isStorableFeedUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length < 9 || url.length > MAX_URL_CHARS) return false
  if (!/^https:\/\//i.test(url)) return false
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i)
    if (c <= 32 || c === 127) return false
  }
  return true
}

/** The key two addresses of one feed share (scheme and host are case-insensitive). */
export function feedUrlKey(url: string): string {
  const m = /^(https):\/\/([^/?#]*)(.*)$/is.exec(url)
  return m ? `https://${m[2].toLowerCase()}${m[3]}` : url
}
