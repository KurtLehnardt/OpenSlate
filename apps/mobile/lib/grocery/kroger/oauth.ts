/**
 * The Kroger OAuth2 calls: the authorize address, the callback check and the three token
 * requests (authorization code with PKCE, refresh, client credentials). Pure apart from the
 * injected fetch, so Node tests drive it.
 *
 * The client secret goes only to the token endpoint below, in an Authorization: Basic header, as
 * Kroger's guide shows. Nothing here logs, and no error message carries a request or a response.
 */
import { base64 } from './pkce'
import {
  KrogerHttpError,
  codeForStatus,
  hardenedFetch,
  parseJson,
  type HardenedOptions,
  type KrogerFetch,
} from './http'

/** The only origin the app sends Kroger requests to (production; the certification host is not used). */
export const KROGER_API_ORIGIN = 'https://api.kroger.com'
const OAUTH_BASE = `${KROGER_API_ORIGIN}/v1/connect/oauth2`

/** Registered by the user at developer.kroger.com; shown in Settings so they can copy it. */
export const KROGER_REDIRECT_URI = 'skylite://kroger/callback'
/** The scheme ASWebAuthenticationSession listens for. */
export const KROGER_CALLBACK_SCHEME = 'skylite'
/** Products and the cart. No profile scope: the profile id must not be stored. */
export const KROGER_SCOPES = 'product.compact cart.basic:write'

export interface KrogerCredentials {
  clientId: string
  clientSecret: string
}

export interface KrogerTokens {
  accessToken: string
  /** Null for a client credentials token, which has no refresh token. */
  refreshToken: string | null
  /** Epoch milliseconds. */
  expiresAt: number
  /**
   * Which Kroger app issued a customer token, saved next to it: the user's own developer app ('byo')
   * or the project's app through the token server ('project'), with that app's client id. A refresh
   * goes only to the issuer: a project token is never refreshed with the user's own credentials, and
   * a token of the user's own app never through the token server. Absent on tokens saved by builds
   * before the token server, which had only the user's own developer app.
   */
  issuer?: TokenIssuer
}

export interface TokenIssuer {
  mode: 'byo' | 'project'
  clientId: string
}

/**
 * Which way saved tokens may be refreshed, decided by the issuer saved with them, never by whether
 * credentials happen to be on file:
 * - 'project': issued through the token server. Refreshed only there.
 * - 'byo': issued to the user's own developer app, and the credentials on file are that app's.
 *   Refreshed only with them.
 * - null: no usable way (the credentials on file belong to another app, or are gone).
 * Tokens without an issuer come from builds that had only the user's own developer app.
 */
export function tokenMode(tokens: Pick<KrogerTokens, 'issuer'>, creds: KrogerCredentials | null): 'byo' | 'project' | null {
  const issuer = tokens.issuer
  if (issuer?.mode === 'project') return 'project'
  if (!creds) return null
  return !issuer || issuer.clientId === creds.clientId ? 'byo' : null
}

export interface OAuthDeps {
  fetchImpl: KrogerFetch
  now?: () => number
  signal?: AbortSignal
  timeoutMs?: number
}

function enc(v: string): string {
  return encodeURIComponent(v)
}

/** The address that opens Kroger's sign-in and consent page. */
export function buildAuthorizeUrl(input: { clientId: string; state: string; challenge: string; redirectUri?: string }): string {
  const q = [
    ['scope', KROGER_SCOPES],
    ['response_type', 'code'],
    ['client_id', input.clientId],
    ['redirect_uri', input.redirectUri ?? KROGER_REDIRECT_URI],
    ['state', input.state],
    ['code_challenge', input.challenge],
    ['code_challenge_method', 'S256'],
  ]
  return `${OAUTH_BASE}/authorize?${q.map(([k, v]) => `${k}=${enc(v)}`).join('&')}`
}

export type CallbackResult =
  | { ok: true; code: string }
  | { ok: false; reason: 'cancelled' | 'denied' | 'state' | 'no_code'; message: string }

function queryOf(url: string): Record<string, string> {
  const hash = url.indexOf('#')
  const noHash = hash >= 0 ? url.slice(0, hash) : url
  const at = noHash.indexOf('?')
  const out: Record<string, string> = {}
  if (at < 0) return out
  for (const pair of noHash.slice(at + 1).split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const rawK = eq < 0 ? pair : pair.slice(0, eq)
    const rawV = eq < 0 ? '' : pair.slice(eq + 1)
    try {
      const k = decodeURIComponent(rawK.replace(/\+/g, ' '))
      if (!(k in out)) out[k] = decodeURIComponent(rawV.replace(/\+/g, ' '))
    } catch {
      // A malformed pair is ignored.
    }
  }
  return out
}

/**
 * Reads the address the sign-in came back to. The state must match the one sent, and a code must
 * be present. `url` is null when the user closed the sign-in sheet.
 */
export function parseCallback(url: string | null, expectedState: string, redirectUri: string = KROGER_REDIRECT_URI): CallbackResult {
  if (!url) return { ok: false, reason: 'cancelled', message: 'Sign-in cancelled.' }
  // The address must be the registered one exactly. A longer path or host that merely starts with it is another address.
  if (url.split(/[?#]/)[0] !== redirectUri) return { ok: false, reason: 'no_code', message: 'Kroger sent you back to an unexpected address.' }
  const q = queryOf(url)
  if (q.state === undefined || q.state !== expectedState) {
    return { ok: false, reason: 'state', message: 'The sign-in could not be checked. Try again.' }
  }
  if (q.error) return { ok: false, reason: 'denied', message: 'Kroger did not allow the sign-in.' }
  if (!q.code) return { ok: false, reason: 'no_code', message: 'Kroger did not send back a sign-in code.' }
  return { ok: true, code: q.code }
}

function options(deps: OAuthDeps): HardenedOptions {
  return { fetchImpl: deps.fetchImpl, allowedOrigin: KROGER_API_ORIGIN, signal: deps.signal, timeoutMs: deps.timeoutMs }
}

async function tokenRequest(
  form: Array<[string, string]>,
  creds: KrogerCredentials,
  deps: OAuthDeps,
  /** What a 401 from the token endpoint means for this grant. */
  unauthorized: 'bad_credentials' | 'signed_out' = 'bad_credentials'
): Promise<KrogerTokens> {
  const body = form.map(([k, v]) => `${k}=${enc(v)}`).join('&')
  const res = await hardenedFetch(
    {
      url: `${OAUTH_BASE}/token`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Authorization: `Basic ${base64(`${creds.clientId}:${creds.clientSecret}`)}`,
      },
      body,
    },
    options(deps)
  )
  if (res.status < 200 || res.status >= 300) {
    // A rejected code or refresh token comes back as 400 invalid_grant.
    if (res.status === 400) {
      let json: unknown = null
      try {
        json = parseJson(res.text)
      } catch {
        json = null
      }
      const err = json && typeof json === 'object' ? (json as { error?: unknown }).error : null
      throw new KrogerHttpError(err === 'invalid_grant' ? 'invalid_grant' : 'bad_request', 400)
    }
    // On the code exchange and the app token, a 401 means the endpoint did not accept the client id and
    // secret sent with Basic auth. On a refresh it may only be the way they are sent (unverified until the
    // spike, #90) or a sign-in Kroger ended, so it is reported as being signed out and nothing is wiped.
    if (res.status === 401) throw new KrogerHttpError(unauthorized, 401)
    throw new KrogerHttpError(codeForStatus(res.status), res.status)
  }
  return parseTokenAnswer(res.text, (deps.now ?? Date.now)())
}

/**
 * Reads a successful token answer (Kroger's, or the same fields passed back by the OpenSlate token
 * server). Throws bad_response without an access token. A missing expiry is taken as Kroger's 1800 seconds.
 */
export function parseTokenAnswer(text: string, now: number): KrogerTokens {
  const json = parseJson(text)
  if (!json || typeof json !== 'object') throw new KrogerHttpError('bad_response')
  const o = json as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }
  if (typeof o.access_token !== 'string' || o.access_token === '') throw new KrogerHttpError('bad_response')
  const expiresIn = typeof o.expires_in === 'number' && Number.isFinite(o.expires_in) && o.expires_in > 0 ? o.expires_in : 1800
  return {
    accessToken: o.access_token,
    refreshToken: typeof o.refresh_token === 'string' && o.refresh_token !== '' ? o.refresh_token : null,
    expiresAt: now + expiresIn * 1000,
  }
}

/** Step 4 of Kroger's guide: trade the sign-in code for tokens. */
export function exchangeCode(
  input: { code: string; verifier: string; redirectUri?: string },
  creds: KrogerCredentials,
  deps: OAuthDeps
): Promise<KrogerTokens> {
  return tokenRequest(
    [
      ['grant_type', 'authorization_code'],
      ['code', input.code],
      ['redirect_uri', input.redirectUri ?? KROGER_REDIRECT_URI],
      ['code_verifier', input.verifier],
    ],
    creds,
    deps
  )
}

/** Kroger returns a new refresh token with every refresh; the old one is then dead. */
export function refreshTokens(refreshToken: string, creds: KrogerCredentials, deps: OAuthDeps): Promise<KrogerTokens> {
  return tokenRequest(
    [
      ['grant_type', 'refresh_token'],
      ['refresh_token', refreshToken],
    ],
    creds,
    deps,
    'signed_out'
  )
}

/** For Locations and Products, which Kroger documents as app level (ClientContext) calls. Held in memory only. */
export function clientCredentialsToken(creds: KrogerCredentials, deps: OAuthDeps): Promise<KrogerTokens> {
  return tokenRequest(
    [
      ['grant_type', 'client_credentials'],
      ['scope', 'product.compact'],
    ],
    creds,
    deps
  )
}
