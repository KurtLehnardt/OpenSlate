/**
 * The address of the family's own AI service (docs/specs/recipe-ideas.md, 10.4): which ones may be used, and how one is
 * written down. Pure. An address that is not on this short list of forms is refused, never put right by guessing.
 *
 * - `https` may go anywhere. `http` is not encrypted, so it may go only to this device and to the home network: the private
 *   and link-local ranges of IPv4 (RFC 1918, RFC 3927) and IPv6 (RFC 4193, RFC 4291), and names that end in `.local`
 *   (RFC 6762), which no public name server answers. A name is never looked up here, so a public name that leads to a
 *   private number is a public name.
 * - No user name, no question mark and no `#`: a key in one of them would be shown on the screens and kept in the settings.
 * - An IPv4 number has four plain decimal parts. `010.0.0.1`, `0x0a000001`, `167772161` and `10.1` are read differently by
 *   different programs, so all of them are refused, and so is IPv4 inside IPv6.
 *
 * The same function reads the address again when it is taken from the settings and right before a request
 * (settings.ts, openai-compatible.ts), so a stored value that was changed by something else is not trusted.
 */

export interface OwnAddress {
  provider: 'compatible'
  /** Where the requests go, without a slash at the end: `https://ai.example.org/v1`. */
  base: string
  /** Scheme, host and port. The consent and the key are for this. */
  origin: string
  /** Host and port, for the screens. */
  host: string
  /** True when the address is on this device or on the home network by its form. */
  local: boolean
  encrypted: boolean
}

export const ADDRESS_PROBLEMS = {
  scheme: 'Start the address with https:// or, for a computer at home, with http://.',
  secret: 'Leave out user names, keys and everything after a question mark. A key has its own field below.',
  form: 'This address cannot be used. Copy it again, for example https://ai.example.org/v1.',
  not_home: 'An address with http:// has to be on your home network, such as 192.168.1.20 or my-computer.local. Use https:// for every other one.',
} as const
export type AddressProblem = keyof typeof ADDRESS_PROBLEMS

const MAX_CHARS = 300
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const SEGMENT = /^[A-Za-z0-9._~-]+$/
/** What people copy along from an example. */
const KNOWN_ENDINGS = /\/(?:chat\/completions|models)$/

interface Host {
  text: string
  /** Whether http may be used. */
  home: boolean
}

/** Four decimal parts without a zero in front, or null. */
function readIpv4(text: string): Host | null {
  const parts = text.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^(?:0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return null
  const [a, b] = parts.map(Number)
  const home = a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  return { text, home }
}

/** The eight groups of an IPv6 number, or null. IPv4 inside it is not read. */
function groupsOf(text: string): number[] | null {
  const halves = text.split('::')
  if (halves.length > 2) return null
  const [head, tail] = halves.map((half) => (half === '' ? [] : half.split(':')))
  const given = [...head, ...(tail ?? [])]
  if (!given.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null
  const missing = 8 - given.length
  if (tail ? missing < 1 : missing !== 0) return null
  return [...head, ...(tail ? Array<string>(missing).fill('0') : []), ...(tail ?? [])].map((g) => parseInt(g, 16))
}

/** The short form of RFC 5952: the longest run of two or more zeros becomes `::`. */
function shortIpv6(groups: readonly number[]): string {
  let start = -1
  let length = 1
  for (let i = 0; i < 8; i++) {
    let n = 0
    while (i + n < 8 && groups[i + n] === 0) n++
    if (n > length) [start, length] = [i, n]
  }
  const hex = (from: number, to: number) => groups.slice(from, to).map((g) => g.toString(16)).join(':')
  return start < 0 ? hex(0, 8) : `${hex(0, start)}::${hex(start + length, 8)}`
}

function readIpv6(text: string): Host | null {
  const groups = groupsOf(text)
  if (!groups) return null
  // IPv4 written as IPv6 (::ffff:0:0/96) and the unspecified address.
  if (groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups.slice(5).every((g) => g === 0))) return null
  const loopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1
  const home = loopback || (groups[0] & 0xfe00) === 0xfc00 || (groups[0] & 0xffc0) === 0xfe80
  return { text: `[${shortIpv6(groups)}]`, home }
}

function readName(text: string): Host | null {
  const labels = text.split('.')
  if (text.length > 253 || !labels.every((l) => LABEL.test(l))) return null
  const last = labels[labels.length - 1]
  // Programs read a name whose last part is a number as an IPv4 number, in one of several notations.
  if (/^(?:\d+|0x[0-9a-f]*)$/.test(last)) return readIpv4(text)
  return { text, home: text === 'localhost' || (labels.length > 1 && last === 'local') }
}

/** True when the platform's own reading of the address is the same, so that a request goes where this file says. */
function platformAgrees(base: string, scheme: string, host: string, port: string): boolean {
  try {
    const url = new URL(base)
    return url.protocol === `${scheme}:` && url.hostname === host && url.port === port && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
  } catch {
    return false
  }
}

export type ReadAddress = { ok: true; address: OwnAddress } | { ok: false; problem: AddressProblem }

/** Reads what a person typed or what is stored. */
export function readAddress(typed: string): ReadAddress {
  const refuse = (problem: AddressProblem): ReadAddress => ({ ok: false, problem })
  const text = typed.trim()
  const parts = /^(https?):\/\/([^/?#\\]*)([^?#]*)([?#]?)/i.exec(text)
  if (!parts) return refuse('scheme')
  const [, writtenScheme, authority, path, rest] = parts
  if (authority.includes('@') || rest !== '') return refuse('secret')
  // Spaces, control characters, percent signs, backslashes and other alphabets.
  if (text.length > MAX_CHARS || !/^[A-Za-z0-9._~:/[\]-]+$/.test(text)) return refuse('form')

  const scheme = writtenScheme.toLowerCase()
  const found = /^(?:\[([^[\]]+)\]|([^:[\]]+))(?::(\d{1,5}))?$/.exec(authority.toLowerCase())
  const host = found && (found[1] !== undefined ? readIpv6(found[1]) : readName(found[2]))
  if (!found || !host) return refuse('form')
  const number = found[3] === undefined ? null : Number(found[3])
  if (number !== null && (number < 1 || number > 65_535)) return refuse('form')
  const port = number === null || number === (scheme === 'https' ? 443 : 80) ? '' : String(number)

  const plainPath = path.replace(/\/$/, '').replace(KNOWN_ENDINGS, '')
  const segments = plainPath === '' ? ['v1'] : plainPath.slice(1).split('/')
  if (!segments.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) return refuse('form')

  if (scheme === 'http' && !host.home) return refuse('not_home')
  const withPort = port === '' ? host.text : `${host.text}:${port}`
  const origin = `${scheme}://${withPort}`
  const base = `${origin}/${segments.join('/')}`
  if (!platformAgrees(base, scheme, host.text, port)) return refuse('form')
  return { ok: true, address: { provider: 'compatible', base, origin, host: withPort, local: host.home, encrypted: scheme === 'https' } }
}
