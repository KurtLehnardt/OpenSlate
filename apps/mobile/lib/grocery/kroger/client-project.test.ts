/**
 * The client in "Sign in with Kroger" mode: tokens on file, no saved credentials of the user's own,
 * and the project's token server configured. Store search, product search and the cart go straight
 * to Kroger with the user's token. Only the refresh goes to the token server.
 */
import { describe, expect, it } from 'vitest'
import { createKrogerClient } from './client'
import { BROKER_TOKEN_PATH } from './broker'
import { LOCATIONS_RESPONSE, PRODUCTS_RESPONSE, REFRESHED_TOKEN_RESPONSE } from './testing/fixtures'
import { memoryStorage, scriptedFetch } from './testing/fake-fetch'

const NOW = 10_000_000
const ORIGIN = 'https://broker.example.test'
const PROJECT_ID = 'openslate-project-client-id'
const PROJECT = { mode: 'project', clientId: PROJECT_ID } as const
const fresh = { accessToken: 'AT-1', refreshToken: 'RT-1', expiresAt: NOW + 20 * 60_000, issuer: PROJECT }
const stale = { ...fresh, expiresAt: NOW + 30_000 }

function setup(kroger: Parameters<typeof scriptedFetch>[0], broker: Parameters<typeof scriptedFetch>[0], tokens = fresh) {
  const k = scriptedFetch(kroger)
  const b = scriptedFetch(broker)
  const mem = memoryStorage({ tokens })
  const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW, broker: { fetchImpl: b.fetchImpl, origin: ORIGIN, clientId: PROJECT_ID } })
  return { k, b, mem, client }
}

describe('M5: searches use the user token in Sign in with Kroger mode', () => {
  it('lists stores with the user token and asks for no app token', async () => {
    const { k, b, client } = setup([{ status: 200, body: LOCATIONS_RESPONSE }], [])
    await client.searchStores('45039')
    expect(k.calls).toHaveLength(1)
    expect(k.calls[0].url).toBe('https://api.kroger.com/v1/locations?filter.zipCode.near=45039&filter.limit=10')
    expect(k.calls[0].init.headers.Authorization).toBe('Bearer AT-1')
    expect(b.calls).toHaveLength(0)
  })

  it('searches products with the user token, straight to Kroger', async () => {
    const { k, b, client } = setup([{ status: 200, body: PRODUCTS_RESPONSE }], [])
    await client.searchProducts('whole milk', '01400376')
    expect(k.calls[0].url).toBe('https://api.kroger.com/v1/products?filter.term=whole%20milk&filter.locationId=01400376&filter.limit=10')
    expect(k.calls[0].init.headers.Authorization).toBe('Bearer AT-1')
    expect(b.calls).toHaveLength(0)
  })

  it('adds to the cart straight to Kroger', async () => {
    const { k, b, client } = setup([{ status: 204 }], [])
    await client.addToCart([{ upc: '0001111041700', quantity: 2 }], 'PICKUP')
    expect(k.calls[0].url).toBe('https://api.kroger.com/v1/cart/add')
    expect(b.calls).toHaveLength(0)
  })

  it('never sends a list item, store, ZIP, product or quantity to the token server', async () => {
    const { k, b, client } = setup(
      [{ status: 401 }, { status: 200, body: PRODUCTS_RESPONSE }, { status: 200, body: LOCATIONS_RESPONSE }, { status: 204 }],
      [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }]
    )
    await client.searchProducts('secret pickles', '01400376')
    await client.searchStores('45039')
    await client.addToCart([{ upc: '0001111041700', quantity: 7 }], 'DELIVERY')
    expect(k.calls).toHaveLength(4)
    expect(b.calls).toHaveLength(1)
    const sent = JSON.stringify(b.calls)
    for (const s of ['pickles', '01400376', '45039', '0001111041700', 'DELIVERY', 'products', 'cart']) expect(sent).not.toContain(s)
    expect(Object.keys(JSON.parse(b.calls[0].init.body ?? '{}')).sort()).toEqual(['grant_type', 'refresh_token'])
  })

  it('says the daily limit is shared when Kroger answers 429', async () => {
    const { client } = setup([{ status: 429 }], [])
    await expect(client.searchProducts('milk', '01400376')).rejects.toMatchObject({ code: 'shared_limit' })
  })

  it('is not connected without saved credentials and without a token server', async () => {
    const k = scriptedFetch([])
    const mem = memoryStorage({ tokens: stale })
    const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW })
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    expect(k.calls).toHaveLength(0)
  })
})

describe('M4: refresh goes through the token server and keeps the PR #263 rules', () => {
  it('refreshes an expiring token through the token server and stores the new one before the call', async () => {
    const { k, b, mem, client } = setup([{ status: 204 }], [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }], stale)
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(b.calls[0].url).toBe(`${ORIGIN}${BROKER_TOKEN_PATH}`)
    expect(JSON.parse(b.calls[0].init.body ?? '')).toEqual({ grant_type: 'refresh_token', refresh_token: 'RT-1' })
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-dddd')
    expect(k.calls[0].init.headers.Authorization).toBe('Bearer fake-access-token-cccc')
  })

  it('refreshes once after a 401 and retries once', async () => {
    const { k, b, client } = setup([{ status: 401 }, { status: 200, body: PRODUCTS_RESPONSE }], [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    await client.searchProducts('milk', '01400376')
    expect(b.calls).toHaveLength(1)
    expect(k.calls[1].init.headers.Authorization).toBe('Bearer fake-access-token-cccc')
  })

  it('shares one refresh between two requests made at the same time', async () => {
    const { b, client } = setup(
      [
        { status: 200, body: PRODUCTS_RESPONSE },
        { status: 200, body: PRODUCTS_RESPONSE },
      ],
      [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }],
      stale
    )
    await Promise.all([client.searchProducts('milk', '01400376'), client.searchProducts('eggs', '01400376')])
    expect(b.calls).toHaveLength(1)
  })

  it('disconnects on invalid_grant for the refresh token on file', async () => {
    const { mem, client } = setup([], [{ status: 400, body: { error: 'invalid_grant' } }], stale)
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'invalid_grant' })
    expect(mem.peek().tokens).toBeNull()
  })

  it('wipes nothing when the token server is down or busy', async () => {
    for (const status of [502, 503, 429]) {
      const { mem, client } = setup([], [{ status, body: { error: 'x' } }], stale)
      await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toBeTruthy()
      expect(mem.peek().tokens).toEqual(stale)
    }
  })

  it('keeps the old refresh token when the answer has none', async () => {
    const { mem, client } = setup([{ status: 204 }], [{ status: 200, body: { access_token: 'AT-2', expires_in: 1800 } }], stale)
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(mem.peek().tokens).toMatchObject({ accessToken: 'AT-2', refreshToken: 'RT-1' })
  })

  it('does not spend the refresh token when the secure storage cannot be written', async () => {
    const k = scriptedFetch([])
    const b = scriptedFetch([])
    const mem = memoryStorage({
      tokens: stale,
      ensureWritable: async () => {
        throw new Error('locked')
      },
    })
    const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW, broker: { fetchImpl: b.fetchImpl, origin: ORIGIN, clientId: PROJECT_ID } })
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toBeTruthy()
    expect(b.calls).toHaveLength(0)
  })
})

describe('BYO mode is unchanged when a token server is also configured', () => {
  it('uses the saved credentials and the app token, and never the token server', async () => {
    const k = scriptedFetch([
      { status: 200, body: { access_token: 'fake-app-token-eeee', expires_in: 1800 } },
      { status: 200, body: PRODUCTS_RESPONSE },
      { status: 200, body: REFRESHED_TOKEN_RESPONSE },
      { status: 204 },
    ])
    const b = scriptedFetch([])
    const mem = memoryStorage({ creds: { clientId: 'own-id', clientSecret: 'own-secret' }, tokens: { ...stale, issuer: { mode: 'byo', clientId: 'own-id' } } })
    const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW, broker: { fetchImpl: b.fetchImpl, origin: ORIGIN, clientId: PROJECT_ID } })
    await client.searchProducts('milk', '01400376')
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(k.calls[0].url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(k.calls[1].init.headers.Authorization).toBe('Bearer fake-app-token-eeee')
    expect(k.calls[2].url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(b.calls).toHaveLength(0)
  })

  it('keeps the BYO 429 message', async () => {
    const k = scriptedFetch([{ status: 200, body: { access_token: 'fake-app-token-eeee', expires_in: 1800 } }, { status: 429 }])
    const mem = memoryStorage({ creds: { clientId: 'own-id', clientSecret: 'own-secret' }, tokens: { ...fresh, issuer: { mode: 'byo', clientId: 'own-id' } } })
    const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW, broker: { fetchImpl: scriptedFetch([]).fetchImpl, origin: ORIGIN, clientId: PROJECT_ID } })
    await expect(client.searchProducts('milk', '01400376')).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('the issuer saved with the tokens decides how they are refreshed', () => {
  const own = { clientId: 'own-id', clientSecret: 'own-secret' }
  const make = (tokens: Parameters<typeof memoryStorage>[0], kroger: Parameters<typeof scriptedFetch>[0], broker: Parameters<typeof scriptedFetch>[0], brokerId = PROJECT_ID) => {
    const k = scriptedFetch(kroger)
    const b = scriptedFetch(broker)
    const mem = memoryStorage(tokens)
    const client = createKrogerClient({ fetchImpl: k.fetchImpl, storage: mem.storage, now: () => NOW, broker: { fetchImpl: b.fetchImpl, origin: ORIGIN, clientId: brokerId } })
    return { k, b, mem, client }
  }

  it('never refreshes a project token with BYO credentials that happen to be on file', async () => {
    const { k, b, mem, client } = make({ creds: own, tokens: stale }, [{ status: 204 }], [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(b.calls).toHaveLength(1)
    // Kroger saw only the cart add, never a token request with the user's own credentials.
    expect(k.calls.map((c) => c.url)).toEqual(['https://api.kroger.com/v1/cart/add'])
    expect(mem.peek().tokens).toMatchObject({ refreshToken: 'fake-refresh-token-dddd', issuer: PROJECT })
  })

  it('uses the user token, not an app token, for searches with project tokens even when BYO credentials are on file', async () => {
    const { k, b, client } = make({ creds: own, tokens: fresh }, [{ status: 200, body: PRODUCTS_RESPONSE }], [])
    await client.searchProducts('milk', '01400376')
    expect(k.calls).toHaveLength(1)
    expect(k.calls[0].init.headers.Authorization).toBe('Bearer AT-1')
    expect(b.calls).toHaveLength(0)
  })

  it('never refreshes a BYO token through the token server, even when its credentials are gone', async () => {
    const byo = { ...stale, issuer: { mode: 'byo', clientId: 'own-id' } } as const
    const { k, b, client } = make({ tokens: byo }, [], [])
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    expect(b.calls).toHaveLength(0)
    expect(k.calls).toHaveLength(0)
  })

  it('never refreshes a BYO token with the credentials of another developer app', async () => {
    const byo = { ...stale, issuer: { mode: 'byo', clientId: 'old-app-id' } } as const
    const { k, b, client } = make({ creds: own, tokens: byo }, [], [])
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    expect(b.calls).toHaveLength(0)
    expect(k.calls).toHaveLength(0)
  })

  it('never sends a project token of another client id to this build\'s token server', async () => {
    const { k, b, client } = make({ tokens: stale }, [], [], 'a-different-project-id')
    await expect(client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')).rejects.toMatchObject({ code: 'not_connected' })
    expect(b.calls).toHaveLength(0)
    expect(k.calls).toHaveLength(0)
  })

  it('refreshes a BYO token saved before issuers existed with its credentials, and records the issuer', async () => {
    const legacy = { accessToken: 'AT-1', refreshToken: 'RT-1', expiresAt: NOW + 30_000 }
    const { k, b, mem, client } = make({ creds: own, tokens: legacy }, [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }, { status: 204 }], [])
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(k.calls[0].url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(b.calls).toHaveLength(0)
    expect(mem.peek().tokens?.issuer).toEqual({ mode: 'byo', clientId: 'own-id' })
  })

  it('keeps the project issuer on a refreshed token', async () => {
    const { mem, client } = make({ tokens: stale }, [{ status: 204 }], [{ status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    await client.addToCart([{ upc: '0001111041700', quantity: 1 }], 'PICKUP')
    expect(mem.peek().tokens?.issuer).toEqual(PROJECT)
  })
})
