/**
 * Which web addresses the recipe import will fetch. Pure: no network, no URL
 * class (React Native's is partial), so Node tests and Hermes behave the same.
 *
 * The policy is deliberately simple and strict, even though the request comes
 * from the user's own device:
 * - https only (no http, file, data, ftp, javascript...);
 * - no user name or password in the address;
 * - port 443 only;
 * - no IP address at all (IPv4 in any spelling, IPv6), because a private or
 *   loopback address cannot be told apart from a public one by text alone once
 *   decimal, octal and hex spellings are counted;
 * - no `localhost`, `.local`, `.localhost`, `.internal`, `.lan`, `.home.arpa`,
 *   `.corp` or single-label host names.
 *
 * Limit: the name is checked, not what it resolves to. A public name that points
 * at a private address (DNS rebinding) is not caught here.
 */

export type UrlRejection = 'bad_url' | 'pinterest'

export type UrlCheck =
  | { ok: true; url: string; host: string }
  | { ok: false; reason: UrlRejection; message: string }

export const MAX_URL_CHARS = 2048

export const PINTEREST_MESSAGE =
  'Pinterest support is coming. For now, open the pin and share the original recipe link instead.'

const BLOCKED_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home.arpa', '.corp', '.intranet', '.private']

function bad(message: string): UrlCheck {
  return { ok: false, reason: 'bad_url', message }
}

/** pinterest.com, pinterest.co.uk, www.pinterest.fr, pin.it and their subdomains. */
export function isPinterestHost(host: string): boolean {
  const h = host.toLowerCase()
  if (h === 'pin.it' || h.endsWith('.pin.it')) return true
  const labels = h.split('.')
  for (let i = 0; i < labels.length - 1; i++) if (labels[i] === 'pinterest') return true
  return false
}

function looksLikeIpv4OrNumber(host: string): boolean {
  // Any host whose last label is numeric or hex ("127.1", "2130706433", "0x7f.1", "010.1.1.1") is an IP in some spelling.
  const last = host.slice(host.lastIndexOf('.') + 1)
  if (last === '') return false
  if (/^\d+$/.test(last)) return true
  return /^0x[0-9a-f]*$/i.test(last)
}

/**
 * Turns what the user typed into an address to check. A missing scheme gets
 * `https://`. `http://` and every other scheme stay as typed so the check
 * rejects them with a clear message.
 */
export function normalizeWebUrlInput(input: string): string {
  const t = (input ?? '').trim()
  if (t === '') return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/?#:]+:\d+(?:[/?#]|$)/.test(t)) return t
  if (t.startsWith('//')) return `https:${t}`
  return `https://${t}`
}

/** Checks one address. On success `url` is the address to request (fragment removed). */
export function checkWebUrl(input: string): UrlCheck {
  if (typeof input !== 'string') return bad('Enter a web address.')
  const raw = input.trim()
  if (raw === '') return bad('Enter a web address.')
  if (raw.length > MAX_URL_CHARS) return bad('That web address is too long.')
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i)
    if (c <= 32 || c === 127) return bad('That web address has a space or a hidden character in it.')
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)
  if (!scheme) return bad('That does not look like a web address.')
  if (scheme[1].toLowerCase() !== 'https') {
    return bad(scheme[1].toLowerCase() === 'http' ? 'Only secure (https) links can be imported.' : 'Only https web addresses can be imported.')
  }
  if (!raw.slice(6, 8).startsWith('//')) return bad('That does not look like a web address.')
  const rest = raw.slice(8)
  const end = rest.search(/[/?#]/)
  const authority = end < 0 ? rest : rest.slice(0, end)
  const tail = end < 0 ? '' : rest.slice(end)
  if (authority === '') return bad('That web address has no site name.')
  if (authority.indexOf('@') >= 0) return bad('Web addresses with a user name or password are not supported.')
  if (authority.charAt(0) === '[') return bad('Addresses made of numbers are not supported. Use the site name.')
  let host = authority
  const colon = authority.lastIndexOf(':')
  if (colon >= 0) {
    const port = authority.slice(colon + 1)
    host = authority.slice(0, colon)
    if (port !== '' && port !== '443') return bad('Only the standard secure port is supported.')
  }
  host = host.toLowerCase()
  while (host.endsWith('.')) host = host.slice(0, -1)
  if (host === '' || host.indexOf('..') >= 0 || host.charAt(0) === '.') return bad('That web address has no valid site name.')
  // Letters, digits, dots and hyphens; non-ASCII letters (internationalised names) are allowed.
  if (/[^a-z0-9.\-\u0080-\uffff]/.test(host)) return bad('That web address has no valid site name.')
  if (looksLikeIpv4OrNumber(host)) return bad('Addresses made of numbers are not supported. Use the site name.')
  if (host === 'localhost' || host.indexOf('.') < 0) return bad('That address points at this device or a private network, so it cannot be imported.')
  for (const suffix of BLOCKED_SUFFIXES) {
    if (host.endsWith(suffix)) return bad('That address points at this device or a private network, so it cannot be imported.')
  }
  if (isPinterestHost(host)) return { ok: false, reason: 'pinterest', message: PINTEREST_MESSAGE }
  const hashAt = tail.indexOf('#')
  const clean = hashAt >= 0 ? tail.slice(0, hashAt) : tail
  return { ok: true, url: `https://${authority.toLowerCase().replace(/:443$/, '')}${clean}`, host }
}
