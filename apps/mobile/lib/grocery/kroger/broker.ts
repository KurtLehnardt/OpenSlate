/**
 * "Sign in with Kroger": the two calls the app makes to the OpenSlate token server, and the
 * build-time settings that turn the mode on (docs/specs/kroger-token-broker.md).
 *
 * The project registers one Kroger app. Its client secret lives only on the token server, so the
 * app sends the server exactly two things, and nothing else ever:
 *   - the sign-in code and its PKCE verifier, to get the first tokens;
 *   - the refresh token, to get new tokens.
 * Store search, product search and the cart go straight to Kroger with the user's token
 * (client.ts). No list item, store, ZIP code, product or quantity reaches the token server.
 *
 * This is the only file that reads EXPO_PUBLIC_KROGER_CLIENT_ID and EXPO_PUBLIC_KROGER_BROKER_URL
 * or names the token path, and it imports only ./http and ./oauth (lib/no-cloud-code.test.ts).
 * Both values are public once built into the app; neither is a secret. When either is unset or
 * malformed, the mode is off and only the bring-your-own-credentials mode is offered.
 */
import { KrogerHttpError, codeForStatus, hardenedFetch, parseJson, type KrogerFetch } from './http'
import { parseTokenAnswer, type KrogerTokens } from './oauth'

/** The token route on the server (apps/web/src/app/api/grocery/kroger/token). */
export const BROKER_TOKEN_PATH = '/api/grocery/kroger/token'

export interface ProjectApp {
  /** The project's Kroger client id (public: it is in the sign-in address). */
  clientId: string
  /** The token server's https origin, with no path. */
  brokerOrigin: string
  /** The one address the app may send to on the token server: the origin plus BROKER_TOKEN_PATH. */
  tokenUrl: string
}

/** Kroger hosts can never be the token server: the secret must not be sent anywhere but the server. */
const KROGER_HOST = /(^|\.)kroger\.com$/i

/** The project app settings, or null when the mode is off. */
export function parseProjectApp(raw: { clientId?: string; brokerUrl?: string }): ProjectApp | null {
  const clientId = (raw.clientId ?? '').trim()
  const brokerUrl = (raw.brokerUrl ?? '').trim()
  if (!clientId || !brokerUrl) return null
  if (!/^[\x21-\x7e]{1,200}$/.test(clientId) || clientId.includes(':')) return null
  // An https origin and nothing else: no path, query, fragment or user info (no '@').
  if (!/^https:\/\/[^/?#@\s]+\/?$/.test(brokerUrl)) return null
  let url: URL
  try {
    url = new URL(brokerUrl)
  } catch {
    return null
  }
  // A fully qualified name ends in '.', and 'api.kroger.com.' is still Kroger: test it without the dots.
  const host = url.hostname.replace(/\.+$/, '')
  if (url.protocol !== 'https:' || !host || KROGER_HOST.test(host)) return null
  return { clientId, brokerOrigin: url.origin, tokenUrl: `${url.origin}${BROKER_TOKEN_PATH}` }
}

/** Read once at build time: Expo inlines EXPO_PUBLIC_ values into the bundle. */
export const projectApp: ProjectApp | null = parseProjectApp({
  clientId: process.env.EXPO_PUBLIC_KROGER_CLIENT_ID,
  brokerUrl: process.env.EXPO_PUBLIC_KROGER_BROKER_URL,
})

/**
 * The exact token server address this build may send to, or null when the mode is off. The platform
 * fetch for the token server is pinned to this one address, POST only (krogerRuntime.ts), and
 * lib/no-cloud-code.test.ts allows no other second argument to that guard.
 */
export const BROKER_TOKEN_URL: string | null = projectApp?.tokenUrl ?? null

export interface BrokerDeps {
  /** A fetch limited to the token server's origin (components/grocery/krogerRuntime.ts). */
  fetchImpl: KrogerFetch
  origin: string
  now?: () => number
  timeoutMs?: number
  signal?: AbortSignal
}

type BrokerBody = { grant_type: 'authorization_code'; code: string; code_verifier: string } | { grant_type: 'refresh_token'; refresh_token: string }

async function post(body: BrokerBody, deps: BrokerDeps): Promise<KrogerTokens> {
  const res = await hardenedFetch(
    {
      url: `${deps.origin}${BROKER_TOKEN_PATH}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    },
    { fetchImpl: deps.fetchImpl, allowedOrigin: deps.origin, signal: deps.signal, timeoutMs: deps.timeoutMs }
  )
  if (res.status >= 200 && res.status < 300) return parseTokenAnswer(res.text, (deps.now ?? Date.now)())
  if (res.status === 400) {
    let err: unknown = null
    try {
      const json = parseJson(res.text)
      err = json && typeof json === 'object' ? (json as { error?: unknown }).error : null
    } catch {
      err = null
    }
    throw new KrogerHttpError(err === 'invalid_grant' ? 'invalid_grant' : 'bad_request', 400)
  }
  if (res.status === 429) throw new KrogerHttpError('token_server_busy', 429)
  if (res.status >= 300) throw new KrogerHttpError('token_server', res.status)
  throw new KrogerHttpError(codeForStatus(res.status), res.status)
}

/** Trades the sign-in code and its verifier for the first tokens. */
export function brokerExchangeCode(input: { code: string; verifier: string }, deps: BrokerDeps): Promise<KrogerTokens> {
  return post({ grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier }, deps)
}

/** Trades the refresh token for new tokens. Kroger retires the old refresh token when it answers. */
export function brokerRefresh(refreshToken: string, deps: BrokerDeps): Promise<KrogerTokens> {
  return post({ grant_type: 'refresh_token', refresh_token: refreshToken }, deps)
}
