import { describe, expect, it } from 'vitest'
import { createKrogerClient, parseStores, REFRESH_MARGIN_MS } from './client'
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

describe('products', () => {
  it('searches by term and location with limit 10', async () => {
    const { f, client } = setup([{ status: 200, body: APP_TOKEN_RESPONSE }, { status: 200, body: PRODUCTS_RESPONSE }])
    const products = await client.searchProducts('whole milk', '01400376')
    expect(products.map((p) => p.upc)).toEqual(['0001111041700', '0001111042210', '0001111060903', '0001111099999'])
    expect(f.calls[1].url).toBe('https://api.kroger.com/v1/products?filter.term=whole%20milk&filter.locationId=01400376&filter.limit=10')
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
    const client = createKrogerClient({ fetchImpl: () => new Promise(() => undefined), storage: mem.storage, now: () => NOW, timeoutMs: 20 })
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
