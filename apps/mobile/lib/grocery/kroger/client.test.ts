import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKrogerClient, parseStore, parseStores, REFRESH_MARGIN_MS } from './client'
import { KROGER_CART_ADD_TIMEOUT_MS, KROGER_TIMEOUT_MS, KrogerHttpError } from './http'
import {
  API_ERROR_403,
  APP_TOKEN_RESPONSE,
  AUTH_ERROR_INVALID_GRANT,
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  LOCATIONS_RESPONSE,
  PRODUCTS_RESPONSE,
  REFRESHED_TOKEN_RESPONSE,
} from './testing/fixtures'
import { memoryStorage, scriptedFetch } from './testing/fake-fetch'

const creds = { clientId: FAKE_CLIENT_ID, clientSecret: FAKE_CLIENT_SECRET }
const NOW = 10_000_000
const fresh = { accessToken: 'AT-1', refreshToken: 'RT-1', expiresAt: NOW + 20 * 60_000 }
const setup = (replies: Parameters<typeof scriptedFetch>[0], tokens: typeof fresh | null = fresh) => {
  const f = scriptedFetch(replies)
  const mem = memoryStorage({ creds, tokens: tokens ?? undefined })
  const client = createKrogerClient({ fetchImpl: f.fetchImpl, storage: mem.storage, now: () => NOW })
  return { f, mem, client }
}

describe('locations', () => {
  it('lists up to 10 stores near a ZIP using an app level token', async () => {
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: LOCATIONS_RESPONSE }])
    const stores = await client.searchStores('45039')
    expect(stores[0]).toEqual({ locationId: '01400376', name: 'Kroger Landen', chain: 'KROGER', addressLine: '2900 W. St. Rt. 22 & 3, Maineville, OH 45039' })
    expect(stores).toHaveLength(2)
    expect(f.calls[1].url).toBe('https://api.kroger.com/v1/locations?filter.zipCode.near=45039&filter.limit=10')
    expect(f.calls[1].init.headers.Authorization).toBe('Bearer fake-app-token-eeee')
  })
  it('refuses a ZIP that is not 5 digits without a request', async () => {
    const { f, client } = setup([])
    await expect(client.searchStores('4503')).rejects.toMatchObject({ code: 'bad_request' })
    await expect(client.searchStores('45039&x=1')).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(0)
  })
  it('skips entries without an id or name or with a malformed id', () => {
    expect(parseStores({ data: [{ name: 'A' }, { locationId: '1', name: 'B' }, { locationId: '01400376' }] })).toEqual([])
    expect(parseStores(null)).toEqual([])
  })
})

describe('store chain', () => {
  // Chain values seen in Kroger Locations answers: KROGER (Kroger's own docs), QFC and FRED (seen in
  // location data by an open-source client). The rest are not confirmed; see the PR.
  const loc = (chain: unknown) => ({ data: [{ locationId: '70100123', name: 'Some Store', chain }] })
  it.each([
    ['KROGER', 'KROGER'],
    ['QFC', 'QFC'],
    ['FRED', 'FRED'],
    ['FREDMEYER', 'FREDMEYER'],
    [' smiths ', 'SMITHS'],
    ["Pick 'n Save", 'PICKNSAVE'],
  ])('keeps chain %j as %j', (chain, want) => {
    expect(parseStores(loc(chain))[0].chain).toBe(want)
  })
  it.each([[undefined], [''], ['   '], [7], [null], [{}], [['SMITHS']], ['://'], ['A'.repeat(33)]])('leaves out a chain of %j', (chain) => {
    const [store] = parseStores(loc(chain))
    expect(store).toBeDefined()
    expect('chain' in store).toBe(false)
  })
  it('reads a single location answer', () => {
    expect(parseStore({ data: { locationId: '70100123', name: "Smith's", chain: 'SMITHS' } })).toMatchObject({ locationId: '70100123', chain: 'SMITHS' })
    expect(parseStore({ data: [] })).toBeNull()
    expect(parseStore(null)).toBeNull()
  })
  it('looks one store up by id with an app level token', async () => {
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: { data: { locationId: '01400376', name: 'Kroger Landen', chain: 'KROGER' } } }])
    expect(await client.getStore('01400376')).toMatchObject({ locationId: '01400376', chain: 'KROGER' })
    expect(f.calls[1].url).toBe('https://api.kroger.com/v1/locations/01400376')
  })
  it('returns null for an answer about another store, and refuses a bad id without a request', async () => {
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: { data: { locationId: '01400943', name: 'Other', chain: 'KROGER' } } }])
    expect(await client.getStore('01400376')).toBeNull()
    await expect(client.getStore('../v1/cart')).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(2)
  })
})

describe('products', () => {
  it('searches by term and location with limit 10', async () => {
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: PRODUCTS_RESPONSE }])
    const { products, nextStart } = await client.searchProducts('whole milk', '01400376')
    expect(nextStart).toBeNull()
    expect(products.map((p) => p.upc)).toEqual(['0001111041700', '0001111042210', '0001111060903', '0001111099999'])
    expect(f.calls[1].url).toBe('https://api.kroger.com/v1/products?filter.term=whole%20milk&filter.locationId=01400376&filter.limit=10')
  })
  it('asks for a further page with the number of products to skip', async () => {
    const full = { data: Array.from({ length: 10 }, () => PRODUCTS_RESPONSE.data[0]), meta: { pagination: { total: 25, start: 0, limit: 10 } } }
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: full }, { status: 200, body: full }, { status: 200, body: full }])
    expect((await client.searchProducts('milk', '01400376')).nextStart).toBe(10)
    expect((await client.searchProducts('milk', '01400376', undefined, 10)).nextStart).toBe(20)
    expect((await client.searchProducts('milk', '01400376', undefined, 20)).nextStart).toBeNull()
    expect(f.calls.slice(1).map((c) => c.url.split('filter.limit=10')[1])).toEqual(['', '&filter.start=10', '&filter.start=20'])
  })
  it('refuses a start outside what Kroger documents, without a request', async () => {
    const { f, client } = setup([])
    for (const start of [-10, 251, 2.5]) await expect(client.searchProducts('milk', '01400376', undefined, start)).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(0)
  })
  it('reuses the app token for later calls and gets a new one after a 401', async () => {
    const { f, client } = setup([
      { status: 200, body: APP_TOKEN_RESPONSE },
      { status: 200, body: PRODUCTS_RESPONSE },
      { status: 200, body: PRODUCTS_RESPONSE },
      { status: 401, body: {} },
      { status: 200, body: { ...APP_TOKEN_RESPONSE, access_token: 'fake-app-token-ffff' } },
      { status: 200, body: PRODUCTS_RESPONSE },
    ])
    await client.searchProducts('milk', '01400376')
    await client.searchProducts('eggs', '01400376')
    await client.searchProducts('bread', '01400376')
    expect(f.calls.map((c) => c.url.includes('/token'))).toEqual([true, false, false, false, true, false])
    expect(f.calls[5].init.headers.Authorization).toBe('Bearer fake-app-token-ffff')
  })
  it('refuses a short term or a bad location id without a request', async () => {
    const { f, client } = setup([])
    await expect(client.searchProducts('ab', '01400376')).rejects.toMatchObject({ code: 'bad_request' })
    await expect(client.searchProducts('milk', '1')).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(0)
  })
  it('maps 429 to the daily limit message', async () => {
    const { client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 429 }])
    await expect(client.searchProducts('milk', '01400376')).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('cart', () => {
  it('puts the items with upc, quantity and modality, with the customer token, and accepts 204', async () => {
    const { f, client } = setup([{ status: 204 }])
    await client.addToCart([{ upc: '0001111041700', quantity: 2 }], 'PICKUP')
    expect(f.calls[0].url).toBe('https://api.kroger.com/v1/cart/add')
    expect(f.calls[0].init.method).toBe('PUT')
    expect(f.calls[0].init.headers.Authorization).toBe('Bearer AT-1')
    expect(JSON.parse(f.calls[0].init.body ?? '')).toEqual({ items: [{ upc: '0001111041700', quantity: 2, modality: 'PICKUP' }] })
  })
  it('sends nothing for an empty list', async () => {
    const { f, client } = setup([])
    await expect(client.addToCart([], 'PICKUP')).rejects.toMatchObject({ code: 'bad_request' })
    expect(f.calls).toHaveLength(0)
  })
  it('never asks for the cart before sign-in', async () => {
    const { f, client } = setup([], null)
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    expect(f.calls).toHaveLength(0)
  })
  it('reports a missing scope as forbidden and does not retry', async () => {
    const { f, client } = setup([{ status: 403, body: API_ERROR_403 }])
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'forbidden' })
    expect(f.calls).toHaveLength(1)
  })
  it('does not call the cart twice after a success', async () => {
    const { f, client } = setup([{ status: 204 }])
    await client.addToCart([{ upc: '1', quantity: 1 }], 'DELIVERY')
    expect(f.remaining()).toBe(0)
    expect(f.calls.filter((c) => c.url.endsWith('/cart/add'))).toHaveLength(1)
  })
})

describe('token refresh', () => {
  it('refreshes before the call when the token expires within 60 seconds, and stores the new tokens first', async () => {
    const almost = { ...fresh, expiresAt: NOW + REFRESH_MARGIN_MS - 1 }
    const { f, mem, client } = setup([{ status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 204 }], almost)
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(f.calls[0].url).toContain('/token')
    expect(f.calls[0].init.body).toBe('grant_type=refresh_token&refresh_token=RT-1')
    expect(f.calls[1].init.headers.Authorization).toBe('Bearer fake-access-token-cccc')
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-dddd')
  })

  it('does not refresh a token with more than 60 seconds left', async () => {
    const ok = { ...fresh, expiresAt: NOW + REFRESH_MARGIN_MS + 1000 }
    const { f, client } = setup([{ status: 204 }], ok)
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(f.calls).toHaveLength(1)
  })

  it('refreshes once after a 401 and retries once', async () => {
    const { f, client } = setup([{ status: 401, body: {} }, { status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 204 }])
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(f.calls.map((c) => c.url.split('/v1/')[1])).toEqual(['cart/add', 'connect/oauth2/token', 'cart/add'])
    expect(f.calls[2].init.headers.Authorization).toBe('Bearer fake-access-token-cccc')
  })

  it('gives up after a second 401 and asks to connect again', async () => {
    const { f, client } = setup([{ status: 401, body: {} }, { status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 401, body: {} }])
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'unauthorized' })
    expect(f.calls).toHaveLength(3)
  })

  it('shares one refresh between two requests made at the same time', async () => {
    const almost = { ...fresh, expiresAt: NOW + 1000 }
    const { f, client } = setup([{ status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 204 }, { status: 204 }], almost)
    await Promise.all([client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP'), client.addToCart([{ upc: '2', quantity: 1 }], 'PICKUP')])
    expect(f.calls.filter((c) => c.url.includes('/token'))).toHaveLength(1)
  })

  it('removes the tokens and asks to connect again when Kroger rejects the refresh token', async () => {
    const { mem, client } = setup([{ status: 401, body: {} }, { status: 400, body: AUTH_ERROR_INVALID_GRANT }])
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'invalid_grant' })
    expect(mem.peek().tokens).toBeNull()
    expect(mem.peek().creds).not.toBeNull()
  })
})

describe('cart: when the outcome is unknown', () => {
  const line = [{ upc: '1', quantity: 1 }]
  it('flags a PUT whose connection dropped, and does not retry it', async () => {
    let calls = 0
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({
      fetchImpl: async () => {
        calls++
        throw new Error('offline')
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ code: 'network', mayHaveApplied: true })
    expect(calls).toBe(1)
  })
  it('flags a PUT that timed out', async () => {
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({ fetchImpl: () => new Promise(() => undefined), storage: mem.storage, now: () => NOW, cartAddTimeoutMs: 20 })
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ code: 'timeout', mayHaveApplied: true })
  })
  it('flags a 5xx answer to the PUT', async () => {
    const { f, client } = setup([{ status: 503, body: {} }])
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ code: 'server', mayHaveApplied: true })
    expect(f.calls).toHaveLength(1)
  })
  it.each([[400], [403], [429]])('does not flag a %i answer, which says nothing was added', async (status) => {
    const { client } = setup([{ status, body: {} }])
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ mayHaveApplied: false })
  })
  it('does not flag a failed search, which changes nothing', async () => {
    const { client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 503, body: {} }])
    await expect(client.searchProducts('milk', '01400376')).rejects.toMatchObject({ code: 'server', mayHaveApplied: false })
  })
})

describe('cart: the time limit and the status (issue #412)', () => {
  const line = [{ upc: '1', quantity: 1 }]
  afterEach(() => void vi.useRealTimers())

  /** A client whose Kroger answers only when told to, on a fake clock. */
  function slow() {
    vi.useFakeTimers()
    let answer!: () => void
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({
      fetchImpl: () => new Promise((resolve) => (answer = () => resolve({ status: 204, text: async () => '' }))),
      storage: mem.storage,
      now: () => NOW,
    })
    return { client, answer: () => answer() }
  }

  it('still waits for the cart add after 15 seconds, and takes the answer', async () => {
    const { client, answer } = slow()
    const sent = client.addToCart(line, 'PICKUP')
    await vi.advanceTimersByTimeAsync(KROGER_CART_ADD_TIMEOUT_MS - 1)
    answer()
    await expect(sent).resolves.toBeUndefined()
  })

  it('gives up on the cart add after 60 seconds', async () => {
    const { client } = slow()
    const result = client.addToCart(line, 'PICKUP').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(KROGER_CART_ADD_TIMEOUT_MS)
    await expect(result).resolves.toMatchObject({ code: 'timeout', mayHaveApplied: true })
    expect(KROGER_CART_ADD_TIMEOUT_MS).toBe(60_000)
  })

  it.each<[string, (c: ReturnType<typeof createKrogerClient>) => Promise<unknown>]>([
    ['the store search', (c) => c.searchStores('45039')],
    ['one store', (c) => c.getStore('01400376')],
    ['the product search', (c) => c.searchProducts('milk', '01400376')],
  ])('leaves %s at 15 seconds', async (_name, call) => {
    vi.useFakeTimers()
    let requests = 0
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({
      // The token answers at once, so the time limit that runs out is the one of the request itself.
      fetchImpl: async (url) => {
        if (url.endsWith('/token')) return { status: 200, text: async () => JSON.stringify(APP_TOKEN_RESPONSE) }
        requests++
        return new Promise(() => undefined)
      },
      storage: mem.storage,
      now: () => NOW,
    })
    let failed: unknown = null
    void call(client).catch((e: unknown) => (failed = e))
    await vi.advanceTimersByTimeAsync(KROGER_TIMEOUT_MS)
    expect(requests).toBe(1)
    expect(failed).toMatchObject({ code: 'timeout' })
  })

  it.each([301, 302, 307])('does not count a %i answer to the cart add as added', async (status) => {
    const { f, client } = setup([{ status }])
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ code: 'refused', status, mayHaveApplied: false })
    expect(f.calls).toHaveLength(1)
  })

  const bodies: Array<[string, () => Promise<string>]> = [
    ['fails', () => Promise.reject(new Error('connection lost'))],
    ['never ends', () => new Promise<string>(() => undefined)],
  ]
  it.each(bodies)('counts a 2xx as added when the body %s', async (_name, text) => {
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({ fetchImpl: async () => ({ status: 200, text }), storage: mem.storage, now: () => NOW, cartAddTimeoutMs: 20 })
    await expect(client.addToCart(line, 'PICKUP')).resolves.toBeUndefined()
  })

  it.each(bodies)('a 400 whose body %s is still a clear refusal', async (_name, text) => {
    const mem = memoryStorage({ creds, tokens: fresh })
    const client = createKrogerClient({ fetchImpl: async () => ({ status: 400, text }), storage: mem.storage, now: () => NOW, cartAddTimeoutMs: 20 })
    await expect(client.addToCart(line, 'PICKUP')).rejects.toMatchObject({ code: 'bad_request', mayHaveApplied: false })
  })
})

describe('token refresh: what survives a bad refresh', () => {
  const stale = { ...fresh, expiresAt: NOW + 1000 }

  it('keeps the old refresh token when the answer has none (RFC 6749 section 6)', async () => {
    const { mem, client } = setup([{ status: 200, body: { access_token: 'AT-2', expires_in: 1800, token_type: 'bearer' } }, { status: 204 }], stale)
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(mem.peek().tokens?.accessToken).toBe('AT-2')
    expect(mem.peek().tokens?.refreshToken).toBe('RT-1')
  })

  it('a refresh that takes too long is a timeout and wipes nothing', async () => {
    const mem = memoryStorage({ creds, tokens: stale })
    const client = createKrogerClient({ fetchImpl: () => new Promise(() => undefined), storage: mem.storage, now: () => NOW, refreshTimeoutMs: 20 })
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'timeout', mayHaveApplied: false })
    expect(mem.peek().tokens).toEqual(stale)
  })

  it('the caller cancelling does not cancel the shared refresh, which finishes and is stored', async () => {
    const mem = memoryStorage({ creds, tokens: stale })
    let seenSignal: AbortSignal | undefined
    let release: (() => void) | undefined
    const gate = new Promise<void>((r) => (release = r))
    const client = createKrogerClient({
      fetchImpl: async (url, init) => {
        if (url.includes('/token')) {
          seenSignal = init.signal
          await gate
          return { status: 200, text: async () => JSON.stringify(REFRESHED_TOKEN_RESPONSE) }
        }
        return { status: 204, text: async () => '' }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    const ctl = new AbortController()
    const call = client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP', ctl.signal)
    await new Promise((r) => setTimeout(r, 10))
    ctl.abort()
    expect(seenSignal?.aborted).toBe(false)
    release?.()
    await call.catch(() => undefined)
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-dddd')
  })

  it('does not wipe the tokens when the token endpoint answers 401 on a refresh, and says Kroger signed the user out', async () => {
    const { mem, client } = setup([{ status: 401, body: {} }], stale)
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({
      code: 'signed_out',
      message: 'Kroger signed you out. Connect again in More > Tasks & meals > Grocery store.',
    })
    expect(mem.peek().tokens).toEqual(stale)
    expect(mem.writes).not.toContain('clearTokens')
  })

  it('wipes on invalid_grant when the refresh token on file is still the one that was used', async () => {
    const { mem, client } = setup([{ status: 400, body: AUTH_ERROR_INVALID_GRANT }], stale)
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'invalid_grant' })
    expect(mem.peek().tokens).toBeNull()
  })

  it('does not wipe on invalid_grant when a newer refresh token was stored in the meantime', async () => {
    const mem = memoryStorage({ creds, tokens: stale })
    const newer = { accessToken: 'AT-9', refreshToken: 'RT-9', expiresAt: NOW + 600_000 }
    const client = createKrogerClient({
      fetchImpl: async () => {
        // While Kroger answers, another refresh stores a newer token.
        await mem.storage.saveTokens(newer)
        return { status: 400, text: async () => JSON.stringify(AUTH_ERROR_INVALID_GRANT) }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'unauthorized' })
    expect(mem.peek().tokens).toEqual(newer)
  })

  it('treats an answer with neither a new nor an old refresh token as unreadable and keeps what is stored', async () => {
    const mem = memoryStorage({ creds, tokens: { ...stale, refreshToken: '' } })
    const client = createKrogerClient({
      fetchImpl: async () => ({ status: 200, text: async () => JSON.stringify({ access_token: 'AT-2', expires_in: 1800 }) }),
      storage: mem.storage,
      now: () => NOW,
    })
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'bad_response' })
  })
})

describe('token refresh: the user removes the sign-in while Kroger is answering', () => {
  const stale = { accessToken: 'AT-0', refreshToken: 'RT-1', expiresAt: NOW - 1000 }
  /** A client whose refresh answer is held until `during` has run against the storage. */
  const raced = async (during: (mem: ReturnType<typeof memoryStorage>) => Promise<void>) => {
    const mem = memoryStorage({ creds, tokens: stale })
    const client = createKrogerClient({
      fetchImpl: async () => {
        await during(mem)
        return { status: 200, text: async () => JSON.stringify(REFRESHED_TOKEN_RESPONSE) }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    return mem
  }

  it('Disconnect: the refreshed tokens are not written back', async () => {
    const mem = await raced((m) => m.storage.clearAll())
    expect(mem.peek()).toEqual({ creds: null, tokens: null })
    expect(mem.writes).not.toContain('tokens')
  })
  it('Save credentials (which clears the tokens): the refreshed tokens are not written back', async () => {
    const mem = await raced(async (m) => {
      await m.storage.saveCredentials({ clientId: 'new-id', clientSecret: 'new-secret' })
      await m.storage.clearTokens()
    })
    expect(mem.peek().tokens).toBeNull()
    expect(mem.peek().creds).toEqual({ clientId: 'new-id', clientSecret: 'new-secret' })
  })
  it('Labs off with removal and Erase (everything cleared): nothing is written back', async () => {
    const mem = await raced(async (m) => {
      await m.storage.clearAll()
    })
    expect(mem.peek().tokens).toBeNull()
  })
  it('a new sign-in made meanwhile is not overwritten by the older refresh, and the request goes on with it', async () => {
    const newer = { accessToken: 'AT-9', refreshToken: 'RT-9', expiresAt: NOW + 600_000 }
    const mem = memoryStorage({ creds, tokens: stale })
    const seen: string[] = []
    const client = createKrogerClient({
      fetchImpl: async (url, init) => {
        if (String(url).includes('/connect/oauth2/token')) {
          await mem.storage.saveTokens(newer)
          return { status: 200, text: async () => JSON.stringify(REFRESHED_TOKEN_RESPONSE) }
        }
        seen.push(init.headers.Authorization)
        return { status: 200, text: async () => '{}' }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(mem.peek().tokens).toEqual(newer)
    expect(seen).toEqual(['Bearer AT-9'])
  })
  it('does not spend the refresh token when the secure storage cannot be written', async () => {
    let calls = 0
    const mem = memoryStorage({
      creds,
      tokens: stale,
      ensureWritable: async () => {
        throw new KrogerHttpError('storage_not_ready')
      },
    })
    const client = createKrogerClient({
      fetchImpl: async () => {
        calls++
        return { status: 200, text: async () => JSON.stringify(REFRESHED_TOKEN_RESPONSE) }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await expect(client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'storage_not_ready' })
    expect(calls).toBe(0)
    expect(mem.peek().tokens).toEqual(stale)
  })
  it('still stores the refreshed tokens when nothing changed meanwhile', async () => {
    const { mem, client } = setup([{ status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 200 }], stale)
    await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP')
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-dddd')
  })
})

describe('app level token', () => {
  it('three searches at the same time make one token request', async () => {
    let tokenRequests = 0
    let productRequests = 0
    const mem = memoryStorage({ creds })
    const client = createKrogerClient({
      fetchImpl: async (url) => {
        if (url.includes('/token')) {
          tokenRequests++
          await new Promise((r) => setTimeout(r, 10))
          return { status: 200, text: async () => JSON.stringify(APP_TOKEN_RESPONSE) }
        }
        productRequests++
        return { status: 200, text: async () => JSON.stringify(PRODUCTS_RESPONSE) }
      },
      storage: mem.storage,
      now: () => NOW,
    })
    await Promise.all(['milk', 'eggs', 'bread'].map((t) => client.searchProducts(t, '01400376')))
    expect(tokenRequests).toBe(1)
    expect(productRequests).toBe(3)
    await client.searchProducts('apples', '01400376')
    expect(tokenRequests).toBe(1)
  })

  it('a failed token request is not remembered, so the next search tries again', async () => {
    const replies = [{ status: 500, body: {} }, { status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: PRODUCTS_RESPONSE }]
    const { client } = setup(replies, null)
    await expect(client.searchProducts('milk', '01400376')).rejects.toMatchObject({ code: 'server' })
    await expect(client.searchProducts('milk', '01400376')).resolves.toBeDefined()
  })
})
