/**
 * The Kroger token server for the iPad app's "Sign in with Kroger" mode
 * (docs/specs/kroger-token-broker.md).
 *
 * It holds the OpenSlate project's Kroger client secret and does exactly two things for the app:
 * it trades a sign-in code (with its PKCE verifier) for tokens, and it trades a refresh token for
 * new tokens. It never forwards a product, store or cart call, it never mints an app level
 * (client_credentials) token, and it keeps nothing.
 *
 * This module is framework free: the Next.js route in app/api/grocery/kroger/token is a thin
 * adapter, and every dependency (fetch, clock, limiter, logger, environment) is passed in so the
 * rules are tested without a network.
 *
 * Rules:
 * - Only POST, only application/json, at most MAX_BODY_BYTES, an object with exactly the keys of
 *   one of the two grants, each value matching a strict pattern.
 * - The upstream address is the constant KROGER_TOKEN_URL. Nothing from the request is used to
 *   build a URL or a header. Redirects are not followed.
 * - The answer carries only the token fields, or a fixed error word. Never Kroger's body.
 * - The log line is built from a fixed set of fields. Never a code, verifier, token, secret,
 *   header, address or body. On an upstream_scope refusal it also carries the scope's shape
 *   (scopeShapeOf): its type, the separators seen and the scope names, each name checked against a
 *   strict pattern and against every secret value of the request and the answer.
 * - A token answer is passed back only when its scope, when present, is a subset of
 *   ALLOWED_SCOPES, so the broker never hands out a token with more access than the iPad app asks
 *   for. An answer that leaves the scope out is accepted on both grants (see grantedScopeAllowed).
 * - It uses its own Kroger app (KROGER_BROKER_CLIENT_ID and KROGER_BROKER_CLIENT_SECRET), never
 *   the web app's, because anyone holding a refresh token for the broker's client id can redeem it
 *   here without the secret.
 */
import { createRateLimiter } from '@/lib/rate-limit'

/** The one address this server ever contacts. */
export const KROGER_TOKEN_URL = 'https://api.kroger.com/v1/connect/oauth2/token'
/** The redirect address registered for the project's Kroger app. The caller cannot choose another. */
export const REDIRECT_URI = 'skylite://kroger/callback'
export const MAX_BODY_BYTES = 4096
/**
 * How long the broker waits for Kroger, per grant. The refresh gets the longer time: Kroger retires
 * the old refresh token as soon as it answers, so giving up early can lose the new one. Each stays
 * below the app's own timeout for that call (15 s for the code exchange, 30 s for the refresh), so
 * the app never gives up while the broker is still waiting.
 */
export const UPSTREAM_TIMEOUT_MS: Record<Grant, number> = { authorization_code: 10_000, refresh_token: 25_000 }
/** The only scopes a token passed back may carry: what the iPad app asks for at sign-in. */
export const ALLOWED_SCOPES: ReadonlySet<string> = new Set(['product.compact', 'cart.basic:write'])

const TOKEN_VALUE = /^[A-Za-z0-9._~+/=-]{8,1024}$/
/** RFC 7636 section 4.1. */
const CODE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/

export type Grant = 'authorization_code' | 'refresh_token'

export interface UpstreamInit {
  method: 'POST'
  headers: Record<string, string>
  body: string
  redirect: 'manual'
  credentials: 'omit'
  signal: AbortSignal
}

export type UpstreamFetch = (url: string, init: UpstreamInit) => Promise<{ status: number; text(): Promise<string> }>

export interface BrokerRequest {
  method: string
  contentType: string | null
  /** The `x-forwarded-proto` the platform set, when any. */
  forwardedProto: string | null
  /** The client address, used only as a rate limit key in memory (see clientKeyFrom). */
  clientKey: string
  /** The body text, or why it could not be read. */
  body: string | BodyProblem
}

/** A body that was not read: larger than MAX_BODY_BYTES, or not complete within the read deadline. */
export interface BodyProblem {
  problem: 'too_large' | 'timeout'
}

export type ErrorWord =
  | 'invalid_request'
  | 'invalid_grant'
  | 'rate_limited'
  | 'server_error'
  | 'upstream_unavailable'
  | 'not_configured'
  | 'method_not_allowed'
  | 'too_large'
  | 'request_timeout'
  | 'unsupported_media_type'

export interface TokenFields {
  access_token: string
  refresh_token?: string
  expires_in?: number
  token_type?: string
  scope?: string
}

export interface BrokerResponse {
  status: number
  headers: Record<string, string>
  body: TokenFields | { error: ErrorWord }
}

export type Outcome =
  | 'ok'
  | 'method'
  | 'insecure'
  | 'rate_limited'
  | 'media_type'
  | 'too_large'
  | 'body_timeout'
  | 'invalid'
  | 'not_configured'
  | 'invalid_grant'
  | 'upstream_rejected'
  | 'upstream_credentials'
  | 'upstream_rate_limited'
  | 'upstream_error'
  | 'upstream_unreadable'
  | 'upstream_scope'
  | 'upstream_unreachable'

/**
 * Which kind of rate limit key a request was counted under: its own address ('ip'), or a key that
 * many callers share ('shared': every request on a self-hosted server, or a request on Vercel without
 * a usable address). Logged in place of the key, so the owner can see when the per-client limit is
 * really a limit for everyone.
 */
export type KeyKind = 'ip' | 'shared'

/** The whole log line. Every field is a fixed word or a number. */
export interface BrokerLogLine {
  event: 'kroger_token'
  grant: Grant | 'invalid'
  outcome: Outcome
  status: number
  upstreamStatus: number | null
  ms: number
  key: KeyKind
  /** Only on an upstream_scope refusal: the shape of the scope Kroger answered with, never its raw text. */
  scopeShape?: ScopeShape
}

/** A separator seen between the scope names in Kroger's answer. */
export type ScopeSeparator = 'space' | 'tab_or_newline' | 'comma' | 'plus' | 'semicolon' | 'other'

/**
 * The shape of the `scope` in a refused token answer, for the log. Scope names are not secrets,
 * but the answer is not trusted, so a name is logged only when it matches SCOPE_NAME_LOGGABLE and
 * shares no text with a secret value of the request or the answer; any other name is logged as
 * REDACTED_NAME. At most MAX_LOGGED_SCOPE_NAMES names are listed; `count` is the full number.
 */
export interface ScopeShape {
  present: boolean
  /** The JSON type of `scope`, or 'missing'. */
  type: 'missing' | 'string' | 'number' | 'boolean' | 'null' | 'array' | 'object'
  /** Distinct separators seen in a string scope, in a fixed order. */
  separators: ScopeSeparator[]
  /** The names, split on every separator, empty ones dropped (a string or an array of strings). */
  names: string[]
  count: number
}

export interface BrokerLimiter {
  /** Counts every request from one client key, whatever it holds. */
  takeClient(key: string, now: number): { ok: true } | { ok: false; retryAfterMs: number }
  /** Counts only well-formed requests that are about to be sent to Kroger. */
  takeInstance(now: number): { ok: true } | { ok: false; retryAfterMs: number }
}

export interface BrokerDeps {
  env: { clientId?: string; clientSecret?: string }
  fetchImpl: UpstreamFetch
  limiter: BrokerLimiter
  log: (line: BrokerLogLine) => void
  now: () => number
  /** Overrides UPSTREAM_TIMEOUT_MS for both grants (tests). */
  timeoutMs?: number
}

/**
 * Per client key: 10 a minute and 60 an hour, counting every request. Per instance: 600 an hour,
 * counting only requests that passed every check and are about to go to Kroger, so junk cannot use
 * up the instance's share. In memory only: each warm instance keeps its own counts, so this is a
 * burst limit, not a global quota. The global limit is the Vercel Firewall rule in the owner steps.
 */
export function createBrokerLimiter(): BrokerLimiter {
  const perClient = createRateLimiter([
    { limit: 10, windowMs: 60_000 },
    { limit: 60, windowMs: 3_600_000 },
  ])
  const perInstance = createRateLimiter([{ limit: 600, windowMs: 3_600_000 }])
  return {
    takeClient: (key, now) => perClient.take(`c:${key}`, now),
    takeInstance: (now) => perInstance.take('all', now),
  }
}

/** The 16 bit groups of an IPv6 address, or null when it is not one. Accepts :: and a dotted IPv4 tail. */
function ipv6Groups(text: string): number[] | null {
  let a = text
  const v4 = /(?:^|:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a)
  if (v4) {
    const b = v4.slice(1, 5).map(Number)
    if (b.some((x) => x > 255)) return null
    const tail = `${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`
    a = a.slice(0, a.length - v4[0].length + (v4[0].startsWith(':') ? 1 : 0)) + tail
  }
  const halves = a.split('::')
  if (halves.length > 2) return null
  const part = (h: string) => (h === '' ? [] : h.split(':'))
  const head = part(halves[0])
  const tail = halves.length === 2 ? part(halves[1]) : []
  const all = [...head, ...tail]
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null
  if (halves.length === 1 ? all.length !== 8 : all.length > 7) return null
  const zeros = new Array<string>(8 - all.length).fill('0')
  return [...head, ...(halves.length === 2 ? zeros : []), ...tail].map((g) => parseInt(g, 16))
}

/**
 * The rate limit key for one client address. An IPv4 address is its own key. An IPv6 address is
 * keyed by its /64 network, because one home or phone is usually given a whole /64 and can pick any
 * address in it. An IPv4-mapped IPv6 address is keyed as its IPv4 address.
 */
export function rateKeyForAddress(raw: string): string {
  let a = raw.trim().toLowerCase()
  if (a.startsWith('[')) a = a.slice(1, a.includes(']') ? a.indexOf(']') : undefined)
  const zone = a.indexOf('%')
  if (zone >= 0) a = a.slice(0, zone)
  if (!a.includes(':')) return a.slice(0, 64) || 'unknown'
  const g = ipv6Groups(a)
  if (!g) return 'invalid'
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(':')}::/64`
}

/**
 * The rate limit key for a request. It is never logged.
 *
 * - On Vercel (`onVercel`), the client address is Vercel's `x-real-ip`, which Vercel sets itself
 *   and does not take from the client.
 * - Anywhere else (a self-hosted `next start`), no forwarding header is trusted, because a client
 *   can send any `x-real-ip` or `x-forwarded-for` it likes. Every request then shares the one key
 *   'self-hosted', so the per-client limit becomes a limit for the whole server. A self-hoster who
 *   wants per-client limits puts the route behind a proxy that rate-limits it.
 */
export function clientKeyFrom(headers: { get(name: string): string | null }, onVercel: boolean): string {
  if (!onVercel) return 'self-hosted'
  const real = headers.get('x-real-ip')?.trim()
  return real ? rateKeyForAddress(real) : 'unknown'
}

/** The keys that clientKeyFrom and rateKeyForAddress give to every request without a usable address. */
const SHARED_KEYS: ReadonlySet<string> = new Set(['self-hosted', 'unknown', 'invalid'])

/** Whether a rate limit key is one client's address or a key many callers share. */
export function keyKind(clientKey: string): KeyKind {
  return SHARED_KEYS.has(clientKey) ? 'shared' : 'ip'
}

/**
 * Reads a body stream, giving up as soon as it passes `max` bytes, or when it is not complete
 * within `deadlineMs` (a client that sends a body slowly cannot hold the function open).
 */
export async function readBodyLimited(stream: ReadableStream<Uint8Array> | null, max: number, deadlineMs: number): Promise<string | BodyProblem> {
  if (!stream) return ''
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), deadlineMs)
  })
  try {
    for (;;) {
      const step = await Promise.race([reader.read(), deadline])
      if (step === 'timeout') {
        await reader.cancel().catch(() => undefined)
        return { problem: 'timeout' }
      }
      const { done, value } = step
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel().catch(() => undefined)
        return { problem: 'too_large' }
      }
      chunks.push(value)
    }
  } finally {
    clearTimeout(timer)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

const BASE_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }

function answer(status: number, body: BrokerResponse['body'], extra: Record<string, string> = {}): BrokerResponse {
  return { status, headers: { ...BASE_HEADERS, ...extra }, body }
}

type Parsed = { grant: 'authorization_code'; code: string; verifier: string } | { grant: 'refresh_token'; refreshToken: string }

function hasExactly(o: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(o)
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k))
}

function str(v: unknown, re: RegExp): string | null {
  return typeof v === 'string' && re.test(v) ? v : null
}

/** The request body as one of the two grants, or null. */
export function parseGrant(body: string): Parsed | null {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return null
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const o = json as Record<string, unknown>
  if (o.grant_type === 'authorization_code' && hasExactly(o, ['grant_type', 'code', 'code_verifier'])) {
    const code = str(o.code, TOKEN_VALUE)
    const verifier = str(o.code_verifier, CODE_VERIFIER)
    return code && verifier ? { grant: 'authorization_code', code, verifier } : null
  }
  if (o.grant_type === 'refresh_token' && hasExactly(o, ['grant_type', 'refresh_token'])) {
    const refreshToken = str(o.refresh_token, TOKEN_VALUE)
    return refreshToken ? { grant: 'refresh_token', refreshToken } : null
  }
  return null
}

function formOf(p: Parsed): string {
  const pairs: Array<[string, string]> =
    p.grant === 'authorization_code'
      ? [
          ['grant_type', 'authorization_code'],
          ['code', p.code],
          ['redirect_uri', REDIRECT_URI],
          ['code_verifier', p.verifier],
        ]
      : [
          ['grant_type', 'refresh_token'],
          ['refresh_token', p.refreshToken],
        ]
  return new URLSearchParams(pairs).toString()
}

/** True when `scope` names at least one scope and every one is in ALLOWED_SCOPES. */
/**
 * The names in a scope list, or null when the list is empty or malformed.
 *
 * RFC 6749 section 3.3 separates scope names with spaces; a list separated by commas (as some
 * servers send it), or by a comma and spaces, is accepted too. Whitespace around the whole list is
 * ignored. An empty or whitespace-only list, and a list with an empty name (a leading, trailing or
 * doubled comma), is malformed.
 */
export function parseScopeList(scope: string): string[] | null {
  const trimmed = scope.trim()
  if (trimmed === '') return null
  const names = trimmed.split(/\s*,\s*|\s+/)
  return names.every((n) => n !== '') ? names : null
}

/** True when `scope` is a well-formed list naming at least one scope, every one in ALLOWED_SCOPES. */
export function scopeAllowed(scope: string | undefined): boolean {
  if (scope === undefined) return false
  const names = parseScopeList(scope)
  return names !== null && names.every((n) => ALLOWED_SCOPES.has(n))
}

/**
 * Whether the scope in Kroger's token answer lets the broker pass the tokens back.
 *
 * A scope that is present must be a string listing at least one scope (separated by spaces and/or
 * commas, see parseScopeList), every one in ALLOWED_SCOPES; an empty, malformed, non-string or wider
 * scope is refused on both grants.
 *
 * A missing scope is accepted on both grants. RFC 6749 section 5.1 makes `scope` in a token answer
 * optional "if identical to the scope requested by the client", and requires it when it differs, so
 * a missing scope means the token carries what was asked for:
 * - On the code exchange, what was asked for is the authorize URL's scope. The broker cannot set
 *   it, but the OpenSlate app always sends KROGER_SCOPES there (`product.compact
 *   cart.basic:write`), and the code exchange request to the broker carries no scope at all, so the
 *   caller cannot choose one here. Someone who builds their own authorize URL with the public
 *   client id can ask Kroger for more; what bounds that is the Kroger app's registration (Cart,
 *   Products and Locations only, no Identity), which limits what Kroger can grant through this app
 *   at all, not this check.
 * - On a refresh, RFC 6749 section 6 does not let the new token be wider than the original grant.
 */
export function grantedScopeAllowed(answer: Record<string, unknown>): boolean {
  if (!Object.prototype.hasOwnProperty.call(answer, 'scope')) return true
  return typeof answer.scope === 'string' && scopeAllowed(answer.scope)
}

/** A scope name that may be logged as it is: lowercase, starts with a letter, at most 64 characters. */
const SCOPE_NAME_LOGGABLE = /^[a-z][a-z0-9._:-]{0,63}$/
export const REDACTED_NAME = '[redacted]'
export const MAX_LOGGED_SCOPE_NAMES = 16

const SEPARATORS: ReadonlyArray<[ScopeSeparator, RegExp]> = [
  ['space', / /],
  ['tab_or_newline', /[\t\n\r\f\v]/],
  ['comma', /,/],
  ['plus', /\+/],
  ['semicolon', /;/],
  // Anything else that cannot be part of a loggable name (other whitespace, quotes, slashes, ...).
  ['other', /[^a-z0-9._:\- \t\n\r\f\v,+;]/i],
]

function jsonType(v: unknown): ScopeShape['type'] {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  const t = typeof v
  return t === 'string' || t === 'number' || t === 'boolean' ? t : 'object'
}

/**
 * The shape of the `scope` in a token answer, safe to log: never the raw text.
 *
 * `secrets` are every secret value the broker knows for this request (the code, verifier or refresh
 * token sent, the client id and secret, and every other string in Kroger's answer). A name that
 * contains one of them, or is part of one of them, is redacted, as is any name that does not match
 * SCOPE_NAME_LOGGABLE, so a token cannot reach the log through the scope even if Kroger put one there.
 */
export function scopeShapeOf(answer: Record<string, unknown>, secrets: readonly string[]): ScopeShape {
  const present = Object.prototype.hasOwnProperty.call(answer, 'scope')
  const value = answer.scope
  const type = present ? jsonType(value) : 'missing'
  let raw: string[] = []
  let separators: ScopeSeparator[] = []
  if (typeof value === 'string') {
    separators = SEPARATORS.filter(([, re]) => re.test(value)).map(([name]) => name)
    raw = value.split(/[\s,+;]+/).filter((n) => n !== '')
  } else if (Array.isArray(value)) {
    raw = value.filter((n): n is string => typeof n === 'string' && n !== '')
  }
  const known = secrets.filter((s) => s !== '')
  const safe = (n: string) => SCOPE_NAME_LOGGABLE.test(n) && !known.some((s) => s.includes(n) || n.includes(s))
  return {
    present,
    type,
    separators,
    names: raw.slice(0, MAX_LOGGED_SCOPE_NAMES).map((n) => (safe(n) ? n : REDACTED_NAME)),
    count: raw.length,
  }
}

/** Every top-level string in Kroger's answer other than `scope`: tokens and anything else it sent. */
function answerStrings(answer: Record<string, unknown>): string[] {
  return Object.entries(answer)
    .filter(([k, v]) => k !== 'scope' && typeof v === 'string')
    .map(([, v]) => v as string)
}

/** The answer as a plain JSON object, or null. */
function jsonObject(text: string): Record<string, unknown> | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null
}

/** Only the token fields, each with the right type. Null without an access token. */
export function tokenFields(text: string): TokenFields | null {
  const o = jsonObject(text)
  if (!o) return null
  if (typeof o.access_token !== 'string' || o.access_token === '') return null
  const out: TokenFields = { access_token: o.access_token }
  if (typeof o.refresh_token === 'string' && o.refresh_token !== '') out.refresh_token = o.refresh_token
  if (typeof o.expires_in === 'number' && Number.isFinite(o.expires_in) && o.expires_in > 0) out.expires_in = o.expires_in
  if (typeof o.token_type === 'string') out.token_type = o.token_type
  if (typeof o.scope === 'string') out.scope = o.scope
  return out
}

function upstreamError(text: string): string | null {
  try {
    const json = JSON.parse(text) as unknown
    const err = json && typeof json === 'object' ? (json as { error?: unknown }).error : null
    return typeof err === 'string' ? err : null
  } catch {
    return null
  }
}

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`, 'utf8').toString('base64')}`
}

/** Handles one request to the token route. Never throws. */
export async function handleTokenRequest(req: BrokerRequest, deps: BrokerDeps): Promise<BrokerResponse> {
  const started = deps.now()
  let grant: BrokerLogLine['grant'] = 'invalid'
  let upstreamStatus: number | null = null
  const done = (res: BrokerResponse, outcome: Outcome, scopeShape?: ScopeShape): BrokerResponse => {
    const line: BrokerLogLine = { event: 'kroger_token', grant, outcome, status: res.status, upstreamStatus, ms: Math.max(0, deps.now() - started), key: keyKind(req.clientKey) }
    if (scopeShape) line.scopeShape = scopeShape
    deps.log(line)
    return res
  }

  if (req.method !== 'POST') return done(answer(405, { error: 'method_not_allowed' }, { Allow: 'POST' }), 'method')
  if (req.forwardedProto !== null && req.forwardedProto.toLowerCase() !== 'https') return done(answer(400, { error: 'invalid_request' }), 'insecure')

  const rateLimited = (retryAfterMs: number) =>
    answer(429, { error: 'rate_limited' }, { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))) })

  // Every request counts against its own client's limit, junk included.
  const perClient = deps.limiter.takeClient(req.clientKey, deps.now())
  if (!perClient.ok) return done(rateLimited(perClient.retryAfterMs), 'rate_limited')

  const type = (req.contentType ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return done(answer(415, { error: 'unsupported_media_type' }), 'media_type')
  if (typeof req.body !== 'string') {
    return req.body.problem === 'timeout' ? done(answer(408, { error: 'request_timeout' }), 'body_timeout') : done(answer(413, { error: 'too_large' }), 'too_large')
  }

  const parsed = parseGrant(req.body)
  if (!parsed) return done(answer(400, { error: 'invalid_request' }), 'invalid')
  grant = parsed.grant

  const { clientId, clientSecret } = deps.env
  if (!clientId || !clientSecret) return done(answer(503, { error: 'not_configured' }), 'not_configured')

  // Only a well-formed request that is about to go to Kroger counts against the instance's share.
  const perInstance = deps.limiter.takeInstance(deps.now())
  if (!perInstance.ok) return done(rateLimited(perInstance.retryAfterMs), 'rate_limited')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS[parsed.grant])
  let status: number
  let text: string
  try {
    const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timeout'))))
    aborted.catch(() => undefined)
    const res = await Promise.race([
      deps.fetchImpl(KROGER_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          Authorization: basic(clientId, clientSecret),
        },
        body: formOf(parsed),
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      }),
      aborted,
    ])
    status = res.status
    text = await Promise.race([res.text(), aborted])
  } catch {
    return done(answer(502, { error: 'upstream_unavailable' }), 'upstream_unreachable')
  } finally {
    clearTimeout(timer)
  }
  upstreamStatus = status

  if (status >= 200 && status < 300) {
    const fields = tokenFields(text)
    if (!fields) return done(answer(502, { error: 'upstream_unavailable' }), 'upstream_unreadable')
    // A token with a scope the app never asks for, or with an empty or malformed scope, is not passed back.
    const answerJson = jsonObject(text) ?? {}
    if (!grantedScopeAllowed(answerJson)) {
      const sent = parsed.grant === 'authorization_code' ? [parsed.code, parsed.verifier] : [parsed.refreshToken]
      const shape = scopeShapeOf(answerJson, [...sent, clientId, clientSecret, ...answerStrings(answerJson)])
      return done(answer(502, { error: 'upstream_unavailable' }), 'upstream_scope', shape)
    }
    return done(answer(200, fields), 'ok')
  }
  if (status === 400) {
    return upstreamError(text) === 'invalid_grant'
      ? done(answer(400, { error: 'invalid_grant' }), 'invalid_grant')
      : done(answer(400, { error: 'invalid_request' }), 'upstream_rejected')
  }
  if (status === 401) return done(answer(502, { error: 'server_error' }), 'upstream_credentials')
  if (status === 429) return done(answer(429, { error: 'rate_limited' }), 'upstream_rate_limited')
  return done(answer(502, { error: 'upstream_unavailable' }), 'upstream_error')
}
