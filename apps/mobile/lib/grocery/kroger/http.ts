/**
 * The one hardened request function for the Kroger calls. It has no host name of its own: the
 * caller passes the single allowed origin (oauth.ts owns it), and any other address is refused
 * before a request is made.
 *
 * Rules: https only; the address must start with the allowed origin; a 15 second timeout that
 * also covers the body (the cart add has its own, longer limit and reads no body); redirects are
 * not followed; no cookies or credentials; nothing is logged here. Failures become a KrogerHttpError whose message is fixed text, never the request or the
 * response, so a token or secret cannot leak through an error.
 */

export const KROGER_TIMEOUT_MS = 15_000

/**
 * The limit for the cart add (PUT /v1/cart/add), which alone cannot be repeated: the add is additive, and
 * giving up early leaves the person to check their cart by hand and risk adding everything twice, while
 * waiting longer only costs a progress indicator. 60 seconds is the usual default request timeout on iOS.
 */
export const KROGER_CART_ADD_TIMEOUT_MS = 60_000

export type KrogerErrorCode =
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'bad_request'
  | 'invalid_grant'
  | 'bad_credentials'
  | 'signed_out'
  | 'server'
  | 'bad_response'
  | 'not_connected'
  | 'refused'
  | 'storage_not_ready'
  | 'token_server'
  | 'token_server_busy'
  | 'shared_limit'

const MESSAGES: Record<KrogerErrorCode, string> = {
  network: 'Could not reach Kroger. Check your internet connection and try again.',
  timeout: 'Kroger took too long to answer. Try again later.',
  cancelled: 'Cancelled.',
  unauthorized: 'Kroger did not accept the sign-in. Connect again in More > Tasks & meals > Grocery store.',
  forbidden: 'Kroger refused this request. Check that your Kroger app has the Cart, Products and Locations APIs selected.',
  rate_limited: 'Kroger says the daily limit for your Kroger app was reached. Try again tomorrow.',
  bad_request: 'Kroger did not accept the request.',
  invalid_grant: 'Kroger no longer accepts this sign-in. Connect again in More > Tasks & meals > Grocery store.',
  bad_credentials: 'Kroger did not accept your client id or secret. Check them in More > Tasks & meals > Grocery store.',
  signed_out: 'Kroger signed you out. Connect again in More > Tasks & meals > Grocery store.',
  server: 'Kroger reported a problem. Try again later.',
  bad_response: 'Kroger sent an answer the app could not read.',
  not_connected: 'Connect your Kroger account in More > Tasks & meals > Grocery store.',
  refused: 'The app refused to send that request.',
  storage_not_ready: 'Secure storage on this device is not ready yet. Unlock the device and try again in a moment.',
  token_server: "OpenSlate's Kroger sign-in server could not be reached or could not finish the sign-in. Try again later.",
  token_server_busy: "OpenSlate's Kroger sign-in server is busy. Wait a minute and try again.",
  shared_limit:
    'Kroger says the daily limit shared by everyone who signs in with Kroger through OpenSlate was reached. Try again tomorrow, or use your own Kroger developer app (More > Tasks & meals > Grocery store, Advanced).',
}

export class KrogerHttpError extends Error {
  readonly code: KrogerErrorCode
  readonly status?: number
  /**
   * True when a state-changing request (the cart add) was sent and its outcome is unknown: it
   * timed out, the connection dropped, or Kroger answered with a 5xx. Kroger may have applied it.
   */
  readonly mayHaveApplied: boolean
  constructor(code: KrogerErrorCode, status?: number, mayHaveApplied = false) {
    super(MESSAGES[code])
    this.name = 'KrogerHttpError'
    this.code = code
    this.status = status
    this.mayHaveApplied = mayHaveApplied
  }
}

/** The slice of a fetch Response the Kroger code uses. */
export interface KrogerResponse {
  status: number
  text(): Promise<string>
}

export interface KrogerRequestInit {
  method: 'GET' | 'POST' | 'PUT'
  headers: Record<string, string>
  body?: string
  redirect: 'manual'
  credentials: 'omit'
  signal: AbortSignal
}

export type KrogerFetch = (url: string, init: KrogerRequestInit) => Promise<KrogerResponse>

export interface HardenedRequest {
  url: string
  method: KrogerRequestInit['method']
  headers: Record<string, string>
  body?: string
}

export interface HardenedOptions {
  fetchImpl: KrogerFetch
  /** The only origin that may be requested, for example https://host (no trailing slash). */
  allowedOrigin: string
  timeoutMs?: number
  /**
   * The caller needs the status only (the cart add, which answers 204 with no body). The body is not read,
   * so an answer Kroger already gave is not turned into an unknown outcome by a body that fails or never ends.
   */
  statusOnly?: boolean
  /** The user's Cancel. */
  signal?: AbortSignal
}

/** Maps a failed HTTP status to an error code. */
export function codeForStatus(status: number): KrogerErrorCode {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  if (status >= 300 && status < 400) return 'refused'
  return 'bad_request'
}

export function isAllowedUrl(url: string, allowedOrigin: string): boolean {
  if (!allowedOrigin.startsWith('https://') || allowedOrigin.endsWith('/')) return false
  if (!url.startsWith(allowedOrigin + '/')) return false
  // No user name or password, no fragment, no control characters or spaces.
  const rest = url.slice(allowedOrigin.length)
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i)
    if (c <= 0x20 || c === 0x7f || url[i] === '#' || url[i] === '\\') return false
  }
  return !rest.startsWith('//')
}

/**
 * Wraps a raw fetch so it can only reach the allowed origin. The platform fetch is bound once, in
 * components/grocery/krogerRuntime.ts, and only this wrapped version leaves that file, so no caller
 * can use it to reach another address, even by mistake.
 */
export function guardFetch(raw: KrogerFetch, allowedOrigin: string): KrogerFetch {
  return (url, init) => (isAllowedUrl(url, allowedOrigin) ? raw(url, init) : Promise.reject(new KrogerHttpError('refused')))
}

/** The exact keys of the two token server requests (lib/grocery/kroger/broker.ts). */
const TOKEN_GRANT_KEYS: Record<string, readonly string[]> = {
  authorization_code: ['grant_type', 'code', 'code_verifier'],
  refresh_token: ['grant_type', 'refresh_token'],
}

/**
 * True when a body is a JSON object with exactly the keys of one of the two token grants, each value
 * a string. Anything else (a list item, a search term, a cart line, an extra key) is not.
 */
export function isTokenGrantBody(body: string | undefined): boolean {
  if (body === undefined) return false
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return false
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false
  const o = json as Record<string, unknown>
  const keys = typeof o.grant_type === 'string' && Object.prototype.hasOwnProperty.call(TOKEN_GRANT_KEYS, o.grant_type) ? TOKEN_GRANT_KEYS[o.grant_type] : null
  if (!keys) return false
  const own = Object.keys(o)
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k) && typeof o[k] === 'string')
}

/**
 * Wraps a raw fetch so it can reach exactly one address, with POST only, and only with the body of
 * one of the two token grants: the token server's token route. Unlike guardFetch it allows no other
 * path, query or method on that origin, and no other body, so a fetch handed out for the token server
 * cannot be used to send anything else to the same server or anywhere else.
 */
export function guardExactPost(raw: KrogerFetch, exactUrl: string): KrogerFetch {
  const allowed = (url: string, init: KrogerRequestInit) =>
    exactUrl.startsWith('https://') && url === exactUrl && init.method === 'POST' && isTokenGrantBody(init.body)
  return (url, init) => (allowed(url, init) ? raw(url, init) : Promise.reject(new KrogerHttpError('refused')))
}

/** Sends one request and returns the status and the body text. Throws only KrogerHttpError. */
export async function hardenedFetch(req: HardenedRequest, options: HardenedOptions): Promise<{ status: number; text: string }> {
  if (!isAllowedUrl(req.url, options.allowedOrigin)) throw new KrogerHttpError('refused')
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMs ?? KROGER_TIMEOUT_MS)
  const onUserAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer)
      throw new KrogerHttpError('cancelled')
    }
    options.signal.addEventListener('abort', onUserAbort)
  }
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('aborted')))
  })
  aborted.catch(() => undefined)
  try {
    const resp = await Promise.race([
      options.fetchImpl(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      }),
      aborted,
    ])
    if (options.statusOnly) {
      const status = resp.status
      // A body nobody reads, and that may never end, would keep the native request open. Aborting is safe
      // here: the status is already read, the request has reached Kroger, and in Expo's fetch an abort after
      // the response only cancels the URL task and the unread body. This function still returns the status.
      controller.abort()
      return { status, text: '' }
    }
    const text = await Promise.race([resp.text(), aborted])
    return { status: resp.status, text }
  } catch (err) {
    if (err instanceof KrogerHttpError) throw err
    throw new KrogerHttpError(controller.signal.aborted ? (timedOut ? 'timeout' : 'cancelled') : 'network')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onUserAbort)
  }
}

/** Parses a JSON body; an empty body is null. Throws bad_response on malformed JSON. */
export function parseJson(text: string): unknown {
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new KrogerHttpError('bad_response')
  }
}
