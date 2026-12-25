/**
 * The Kroger API client: locations, products and the cart, with token refresh.
 *
 * - The customer token (cart) is refreshed when it expires in under 60 seconds, and once after a
 *   401, then the request is retried once. Refreshes share one request, because Kroger kills a
 *   refresh token the moment it is used.
 * - Locations and Products are app level calls in Kroger's docs. With the user's own developer app
 *   (credentials saved) they use a client credentials token that is kept in memory only. In
 *   "Sign in with Kroger" mode (no credentials saved, the token server configured) they use the
 *   user's token, which Kroger allows for both, so no app level token is ever needed.
 * - The refresh goes to Kroger with the user's credentials, or, in "Sign in with Kroger" mode, to
 *   the OpenSlate token server (broker.ts) with the refresh token only.
 * - Only the origin in oauth.ts is requested. Errors carry fixed text, never a token, a secret or a body.
 */
import { brokerRefresh } from './broker'
import { KROGER_CART_ADD_TIMEOUT_MS, KrogerHttpError, codeForStatus, hardenedFetch, parseJson, type KrogerFetch } from './http'
import { normalizeChain } from './links'
import { MAX_SEARCH_START, SEARCH_PAGE_SIZE, nextPageStart, parseProducts, type ProductPage } from './match'
import { KROGER_API_ORIGIN, clientCredentialsToken, refreshTokens, tokenMode, type KrogerCredentials, type KrogerTokens, type TokenIssuer } from './oauth'
import type { KrogerStorage } from './storage'

export const REFRESH_MARGIN_MS = 60_000
/** The shared token refresh has its own timeout, longer than a normal request, because it cannot be repeated safely. */
export const REFRESH_TIMEOUT_MS = 30_000

/** The store the app keeps: its id, name and banner chain. The address is never saved. */
export interface KrogerStore {
  locationId: string
  name: string
  /** The Locations API `chain` value (e.g. "SMITHS"). Absent on a store saved by an earlier build. */
  chain?: string
  /** True once Kroger has been asked for the banner (or the store came from Kroger's own list), so it is not asked again. */
  chainChecked?: boolean
}

/** A store in a list of search results, with its address shown while the user chooses. Not saved. */
export interface KrogerStoreChoice extends KrogerStore {
  addressLine: string
}

export type Modality = 'PICKUP' | 'DELIVERY'

export interface CartLine {
  upc: string
  quantity: number
}

export interface ClientDeps {
  fetchImpl: KrogerFetch
  storage: KrogerStorage
  now?: () => number
  timeoutMs?: number
  /** The limit for the cart add only (KROGER_CART_ADD_TIMEOUT_MS). */
  cartAddTimeoutMs?: number
  refreshTimeoutMs?: number
  /**
   * The token server for "Sign in with Kroger" mode, with a fetch pinned to its token route and the
   * project client id it serves. Absent when the build has none.
   */
  broker?: { fetchImpl: KrogerFetch; origin: string; clientId: string } | null
}

export interface KrogerClient {
  searchStores(zip: string, signal?: AbortSignal): Promise<KrogerStoreChoice[]>
  /** One store by id (to learn its banner chain). Null when the answer has no valid store with that id. */
  getStore(locationId: string, signal?: AbortSignal): Promise<KrogerStoreChoice | null>
  /** One page of products. `start` is the number of products to skip (a page's `nextStart`). */
  searchProducts(term: string, locationId: string, signal?: AbortSignal, start?: number): Promise<ProductPage>
  addToCart(lines: readonly CartLine[], modality: Modality, signal?: AbortSignal): Promise<void>
}

const ZIP = /^[0-9]{5}$/
const LOCATION_ID = /^[0-9A-Za-z]{8}$/

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

/** The stores in a Locations API answer, with the fields as Kroger returned them. */
export function parseStores(body: unknown): KrogerStoreChoice[] {
  const data = obj(body)?.data
  if (!Array.isArray(data)) return []
  const out: KrogerStoreChoice[] = []
  for (const entry of data) {
    const s = obj(entry)
    if (!s) continue
    const locationId = text(s.locationId)
    const name = text(s.name)
    if (!locationId || !name || !LOCATION_ID.test(locationId)) continue
    const a = obj(s.address)
    const parts = [text(a?.addressLine1), text(a?.city), [text(a?.state), text(a?.zipCode)].filter(Boolean).join(' ') || null].filter(
      (p): p is string => p !== null
    )
    const chain = normalizeChain(s.chain)
    out.push({ locationId, name, ...(chain ? { chain } : {}), addressLine: parts.join(', ') })
  }
  return out
}

/** The store in a Locations API answer for one location (`data` is one object, not a list). */
export function parseStore(body: unknown): KrogerStoreChoice | null {
  const data = obj(body)?.data
  return parseStores({ data: [data] })[0] ?? null
}

export function createKrogerClient(deps: ClientDeps): KrogerClient {
  const now = deps.now ?? Date.now
  let appToken: KrogerTokens | null = null
  let refreshing: Promise<KrogerTokens> | null = null
  let appTokenRequest: Promise<KrogerTokens> | null = null

  const base = (signal?: AbortSignal) => ({
    fetchImpl: deps.fetchImpl,
    allowedOrigin: KROGER_API_ORIGIN,
    signal,
    timeoutMs: deps.timeoutMs,
  })

  async function credentials(): Promise<KrogerCredentials> {
    const creds = await deps.storage.getCredentials()
    if (!creds) throw new KrogerHttpError('not_connected')
    return creds
  }

  /** True when project tokens from this issuer can be refreshed by this build's token server. */
  function brokerServes(issuer: TokenIssuer | undefined): boolean {
    return !!deps.broker && issuer?.mode === 'project' && issuer.clientId === deps.broker.clientId
  }

  /**
   * The mode comes from the issuer saved with the tokens (oauth.ts, tokenMode), not from whether
   * credentials are on file. Before any sign-in, saved credentials allow the app level searches.
   */
  async function mode(): Promise<'byo' | 'project'> {
    const tokens = await deps.storage.getTokens()
    const creds = await deps.storage.getCredentials()
    if (!tokens) {
      if (creds) return 'byo'
      throw new KrogerHttpError('not_connected')
    }
    const m = tokenMode(tokens, creds)
    if (m === 'byo') return 'byo'
    if (m === 'project' && brokerServes(tokens.issuer)) return 'project'
    throw new KrogerHttpError('not_connected')
  }

  /**
   * One refresh at a time, shared by every caller. It does not take a caller's abort signal: one
   * caller cancelling must not cancel the refresh for the others, and Kroger kills the old refresh
   * token the moment the new one is issued, so the call has to be allowed to finish and be stored.
   * It has its own, longer timeout.
   */
  function refresh(): Promise<KrogerTokens> {
    if (refreshing) return refreshing
    const run = (async () => {
      const current = await deps.storage.getTokens()
      if (!current) throw new KrogerHttpError('not_connected')
      const creds = await deps.storage.getCredentials()
      const broker = deps.broker ?? null
      const used = current.refreshToken ?? ''
      const timeoutMs = deps.refreshTimeoutMs ?? REFRESH_TIMEOUT_MS
      // Only the issuer refreshes: the user's own developer app at Kroger with its own credentials,
      // "Sign in with Kroger" through the token server. Never one with the other's.
      const m = tokenMode(current, creds)
      const issuer: TokenIssuer | null =
        m === 'byo' && creds ? { mode: 'byo', clientId: creds.clientId } : m === 'project' && brokerServes(current.issuer) && current.issuer ? current.issuer : null
      const call =
        issuer?.mode === 'byo' && creds
          ? () => refreshTokens(used, creds, { fetchImpl: deps.fetchImpl, now, timeoutMs })
          : issuer?.mode === 'project' && broker
            ? () => brokerRefresh(used, { fetchImpl: broker.fetchImpl, origin: broker.origin, now, timeoutMs })
            : null
      if (!call || !issuer) throw new KrogerHttpError('not_connected')
      // Kroger kills the old refresh token on use, so be sure the new one can be written before spending it.
      await deps.storage.ensureWritable()
      try {
        const next = await call()
        // RFC 6749 section 6: when the answer has no new refresh token, the old one stays valid.
        const refreshToken = next.refreshToken ?? used
        if (refreshToken === '') throw new KrogerHttpError('bad_response')
        const saved = { ...next, refreshToken, issuer }
        // The user may have disconnected, saved new credentials, turned Labs off with removal or erased
        // all data while Kroger was answering. The storage saves only while the refresh token on file is
        // still the one that was used (checked right before the write); otherwise the result is dropped,
        // so a removed sign-in is not written back.
        if (await deps.storage.saveTokens(saved, used)) return saved
        // A sign-in made meanwhile is newer than this refresh: use it. Nothing on file means the user removed it.
        const onFile = await deps.storage.getTokens()
        if (onFile) return onFile
        throw new KrogerHttpError('not_connected')
      } catch (err) {
        // Only an invalid_grant for the refresh token still on file means the sign-in is dead. Another
        // refresh may already have replaced it, and a 401 from the token endpoint may only be the way the
        // credentials are sent (unverified until the spike, #90), so neither of those wipes anything.
        if (err instanceof KrogerHttpError && err.code === 'invalid_grant') {
          const onFile = await deps.storage.getTokens()
          if (!onFile || onFile.refreshToken === used) {
            await deps.storage.clearTokens()
            throw new KrogerHttpError('invalid_grant')
          }
          throw new KrogerHttpError('unauthorized')
        }
        throw err
      }
    })()
    refreshing = run
    const clear = () => {
      if (refreshing === run) refreshing = null
    }
    run.then(clear, clear)
    return run
  }

  async function customerToken(): Promise<KrogerTokens> {
    const t = await deps.storage.getTokens()
    if (!t) throw new KrogerHttpError('not_connected')
    return t.expiresAt - now() < REFRESH_MARGIN_MS ? refresh() : t
  }

  /**
   * The app level token for Locations and Products, in memory only. Searches run three at a time, so
   * callers that find no usable token at the same moment share one token request.
   */
  function appLevelToken(force: boolean): Promise<KrogerTokens> {
    if (!force && appToken && appToken.expiresAt - now() >= REFRESH_MARGIN_MS) return Promise.resolve(appToken)
    if (appTokenRequest) return appTokenRequest
    const run = (async () => {
      appToken = await clientCredentialsToken(await credentials(), { fetchImpl: deps.fetchImpl, now, timeoutMs: deps.timeoutMs })
      return appToken
    })()
    appTokenRequest = run
    const clear = () => {
      if (appTokenRequest === run) appTokenRequest = null
    }
    run.then(clear, clear)
    return run
  }

  async function send(
    path: string,
    method: 'GET' | 'PUT',
    body: string | undefined,
    kind: 'customer' | 'app',
    signal?: AbortSignal,
    options?: { timeoutMs: number; statusOnly: boolean }
  ): Promise<{ status: number; text: string }> {
    const current = await mode()
    // In "Sign in with Kroger" mode there is no app level token: the user's token serves the searches too.
    const useCustomer = kind === 'customer' || current === 'project'
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = useCustomer ? await customerToken() : await appLevelToken(attempt > 0)
      let res: { status: number; text: string }
      try {
        res = await hardenedFetch(
          {
            url: `${KROGER_API_ORIGIN}${path}`,
            method,
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token.accessToken}`,
              ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            body,
          },
          { ...base(signal), ...options }
        )
      } catch (err) {
        // A PUT that timed out or lost its connection may still have been applied (the cart add is additive).
        if (method === 'PUT' && err instanceof KrogerHttpError && ['timeout', 'network', 'cancelled'].includes(err.code)) {
          throw new KrogerHttpError(err.code, err.status, true)
        }
        throw err
      }
      if (res.status === 401 && attempt === 0) {
        if (useCustomer) await refresh()
        continue
      }
      // The daily limits are per Kroger app, so in "Sign in with Kroger" mode they are shared by every household.
      if (res.status === 429 && current === 'project') throw new KrogerHttpError('shared_limit', 429)
      if (res.status < 200 || res.status >= 300) throw new KrogerHttpError(codeForStatus(res.status), res.status, method === 'PUT' && res.status >= 500)
      return res
    }
    throw new KrogerHttpError('unauthorized', 401)
  }

  return {
    async searchStores(zip, signal) {
      if (!ZIP.test(zip)) throw new KrogerHttpError('bad_request')
      const res = await send(`/v1/locations?filter.zipCode.near=${zip}&filter.limit=10`, 'GET', undefined, 'app', signal)
      return parseStores(parseJson(res.text))
    },
    async getStore(locationId, signal) {
      if (!LOCATION_ID.test(locationId)) throw new KrogerHttpError('bad_request')
      const res = await send(`/v1/locations/${locationId}`, 'GET', undefined, 'app', signal)
      const store = parseStore(parseJson(res.text))
      return store && store.locationId === locationId ? store : null
    },
    async searchProducts(term, locationId, signal, start = 0) {
      if (!LOCATION_ID.test(locationId) || term.trim().length < 3) throw new KrogerHttpError('bad_request')
      if (!Number.isInteger(start) || start < 0 || start > MAX_SEARCH_START) throw new KrogerHttpError('bad_request')
      // filter.start is documented from 1, so the first page leaves it out.
      const skip = start > 0 ? `&filter.start=${start}` : ''
      const q = `filter.term=${encodeURIComponent(term)}&filter.locationId=${locationId}&filter.limit=${SEARCH_PAGE_SIZE}${skip}`
      const res = await send(`/v1/products?${q}`, 'GET', undefined, 'app', signal)
      const body = parseJson(res.text)
      return { products: parseProducts(body), nextStart: nextPageStart(body, start) }
    },
    async addToCart(lines, modality, signal) {
      if (lines.length === 0) throw new KrogerHttpError('bad_request')
      const items = lines.map((l) => ({ upc: l.upc, quantity: Math.max(1, Math.floor(l.quantity)), modality }))
      await send('/v1/cart/add', 'PUT', JSON.stringify({ items }), 'customer', signal, {
        timeoutMs: deps.cartAddTimeoutMs ?? KROGER_CART_ADD_TIMEOUT_MS,
        statusOnly: true,
      })
    },
  }
}
