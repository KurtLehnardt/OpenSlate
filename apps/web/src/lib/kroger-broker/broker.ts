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
 *   header, address or body.
 */
import { createRateLimiter } from '@/lib/rate-limit'

/** The one address this server ever contacts. */
export const KROGER_TOKEN_URL = 'https://api.kroger.com/v1/connect/oauth2/token'
/** The redirect address registered for the project's Kroger app. The caller cannot choose another. */
export const REDIRECT_URI = 'skylite://kroger/callback'
export const MAX_BODY_BYTES = 4096
export const UPSTREAM_TIMEOUT_MS = 10_000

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
  /** The client address, used only as a rate limit key in memory. */
  clientKey: string
  /** The body text, or null when it was larger than MAX_BODY_BYTES. */
  body: string | null
}

export type ErrorWord = 'invalid_request' | 'invalid_grant' | 'rate_limited' | 'server_error' | 'upstream_unavailable' | 'not_configured' | 'method_not_allowed' | 'too_large' | 'unsupported_media_type'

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
  | 'invalid'
  | 'not_configured'
  | 'invalid_grant'
  | 'upstream_rejected'
  | 'upstream_credentials'
  | 'upstream_rate_limited'
  | 'upstream_error'
  | 'upstream_unreadable'
  | 'upstream_unreachable'

/** The whole log line. Every field is a fixed word or a number. */
export interface BrokerLogLine {
  event: 'kroger_token'
  grant: Grant | 'invalid'
  outcome: Outcome
  status: number
  upstreamStatus: number | null
  ms: number
}

export interface BrokerLimiter {
  take(key: string, now: number): { ok: true } | { ok: false; retryAfterMs: number }
}

export interface BrokerDeps {
  env: { clientId?: string; clientSecret?: string }
  fetchImpl: UpstreamFetch
  limiter: BrokerLimiter
  log: (line: BrokerLogLine) => void
  now: () => number
  timeoutMs?: number
}

/** Per client address: 10 a minute and 60 an hour. Per instance: 600 an hour. In memory only. */
export function createBrokerLimiter(): BrokerLimiter {
  const perClient = createRateLimiter([
    { limit: 10, windowMs: 60_000 },
    { limit: 60, windowMs: 3_600_000 },
  ])
  const perInstance = createRateLimiter([{ limit: 600, windowMs: 3_600_000 }])
  return {
    take(key, now) {
      const a = perClient.take(`c:${key}`, now)
      if (!a.ok) return a
      return perInstance.take('all', now)
    },
  }
}

/** The client address Vercel reports, as a short opaque key. It is never logged. */
export function clientKeyFrom(headers: { get(name: string): string | null }): string {
  const real = headers.get('x-real-ip')?.trim()
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const key = real || forwarded || 'unknown'
  return key.slice(0, 64)
}

/** Reads a body stream, giving up (null) as soon as it passes `max` bytes. */
export async function readBodyLimited(stream: ReadableStream<Uint8Array> | null, max: number): Promise<string | null> {
  if (!stream) return ''
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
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

/** Only the token fields, each with the right type. Null without an access token. */
export function tokenFields(text: string): TokenFields | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const o = json as Record<string, unknown>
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
  const done = (res: BrokerResponse, outcome: Outcome): BrokerResponse => {
    deps.log({ event: 'kroger_token', grant, outcome, status: res.status, upstreamStatus, ms: Math.max(0, deps.now() - started) })
    return res
  }

  if (req.method !== 'POST') return done(answer(405, { error: 'method_not_allowed' }, { Allow: 'POST' }), 'method')
  if (req.forwardedProto !== null && req.forwardedProto.toLowerCase() !== 'https') return done(answer(400, { error: 'invalid_request' }), 'insecure')

  const limit = deps.limiter.take(req.clientKey, deps.now())
  if (!limit.ok) {
    return done(answer(429, { error: 'rate_limited' }, { 'Retry-After': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))) }), 'rate_limited')
  }

  const type = (req.contentType ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return done(answer(415, { error: 'unsupported_media_type' }), 'media_type')
  if (req.body === null) return done(answer(413, { error: 'too_large' }), 'too_large')

  const parsed = parseGrant(req.body)
  if (!parsed) return done(answer(400, { error: 'invalid_request' }), 'invalid')
  grant = parsed.grant

  const { clientId, clientSecret } = deps.env
  if (!clientId || !clientSecret) return done(answer(503, { error: 'not_configured' }), 'not_configured')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS)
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
    return fields ? done(answer(200, fields), 'ok') : done(answer(502, { error: 'upstream_unavailable' }), 'upstream_unreadable')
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
