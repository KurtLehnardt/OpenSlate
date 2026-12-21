import { describe, expect, it } from 'vitest'
import { BROKER_TOKEN_PATH, brokerExchangeCode, brokerRefresh, parseProjectApp } from './broker'
import { KrogerHttpError, guardExactPost, type KrogerFetch } from './http'
import { REFRESHED_TOKEN_RESPONSE, TOKEN_RESPONSE } from './testing/fixtures'
import { scriptedFetch } from './testing/fake-fetch'

const ORIGIN = 'https://broker.example.test'
const deps = (fetchImpl: Parameters<typeof brokerRefresh>[1]['fetchImpl']) => ({ fetchImpl, origin: ORIGIN, now: () => 1_000 })

describe('M1: the project app config', () => {
  it('needs both values', () => {
    expect(parseProjectApp({ clientId: 'openslate-ipad', brokerUrl: 'https://openslate.example.com' })).toEqual({
      clientId: 'openslate-ipad',
      brokerOrigin: 'https://openslate.example.com',
      tokenUrl: 'https://openslate.example.com/api/grocery/kroger/token',
    })
    expect(parseProjectApp({ clientId: 'openslate-ipad' })).toBeNull()
    expect(parseProjectApp({ brokerUrl: 'https://openslate.example.com' })).toBeNull()
    expect(parseProjectApp({ clientId: '', brokerUrl: '' })).toBeNull()
    expect(parseProjectApp({})).toBeNull()
  })

  it('trims, and accepts a trailing slash on the origin', () => {
    expect(parseProjectApp({ clientId: ' id-1 ', brokerUrl: ' https://openslate.example.com/ ' })).toEqual({
      clientId: 'id-1',
      brokerOrigin: 'https://openslate.example.com',
      tokenUrl: 'https://openslate.example.com/api/grocery/kroger/token',
    })
  })

  it.each([
    'http://openslate.example.com',
    'https://openslate.example.com/api',
    'https://openslate.example.com/?x=1',
    'https://openslate.example.com/#x',
    'https://user:pass@openslate.example.com',
    'ftp://openslate.example.com',
    'openslate.example.com',
    'https://',
    'https://api.kroger.com',
    'https://api.kroger.com.',
    'https://api.kroger.com../',
    'https://KROGER.COM.',
    'https://www.kroger.com./',
  ])('refuses the broker address %s', (brokerUrl) => {
    expect(parseProjectApp({ clientId: 'id-1', brokerUrl })).toBeNull()
  })

  it('still accepts a fully qualified name that is not Kroger', () => {
    expect(parseProjectApp({ clientId: 'id-1', brokerUrl: 'https://openslate.example.com.' })?.brokerOrigin).toBe('https://openslate.example.com.')
    expect(parseProjectApp({ clientId: 'id-1', brokerUrl: 'https://notkroger.com.example' })).not.toBeNull()
  })

  it.each(['has space', 'has:colon', 'x'.repeat(201), 'tab\there'])('refuses the client id %j', (clientId) => {
    expect(parseProjectApp({ clientId, brokerUrl: 'https://openslate.example.com' })).toBeNull()
  })
})

describe('M3: the code exchange through the token server', () => {
  it('posts only the code and the verifier, as JSON, to the token path', async () => {
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }])
    const t = await brokerExchangeCode({ code: 'AUTHCODE1', verifier: 'v'.repeat(64) }, deps(f.fetchImpl))
    expect(t).toEqual({ accessToken: 'fake-access-token-aaaa', refreshToken: 'fake-refresh-token-bbbb', expiresAt: 1_000 + 1800 * 1000 })
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0].url).toBe(`${ORIGIN}${BROKER_TOKEN_PATH}`)
    expect(BROKER_TOKEN_PATH).toBe('/api/grocery/kroger/token')
    expect(f.calls[0].init.method).toBe('POST')
    expect(f.calls[0].init.headers['Content-Type']).toBe('application/json')
    expect(f.calls[0].init.headers.Authorization).toBeUndefined()
    expect(f.calls[0].init.redirect).toBe('manual')
    expect(f.calls[0].init.credentials).toBe('omit')
    expect(JSON.parse(f.calls[0].init.body ?? '')).toEqual({ grant_type: 'authorization_code', code: 'AUTHCODE1', code_verifier: 'v'.repeat(64) })
  })

  it('refuses any other origin before sending', async () => {
    const f = scriptedFetch([])
    await expect(brokerExchangeCode({ code: 'A', verifier: 'v' }, { fetchImpl: f.fetchImpl, origin: 'http://broker.example.test' })).rejects.toMatchObject({
      code: 'refused',
    })
    expect(f.calls).toHaveLength(0)
  })
})

describe('M4: the refresh through the token server', () => {
  it('posts only the refresh token', async () => {
    const f = scriptedFetch([{ status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    const t = await brokerRefresh('fake-refresh-token-bbbb', deps(f.fetchImpl))
    expect(t.refreshToken).toBe('fake-refresh-token-dddd')
    expect(JSON.parse(f.calls[0].init.body ?? '')).toEqual({ grant_type: 'refresh_token', refresh_token: 'fake-refresh-token-bbbb' })
  })

  it('keeps a missing refresh token missing (the caller keeps the old one)', async () => {
    const f = scriptedFetch([{ status: 200, body: { access_token: 'fake-access-token-cccc', expires_in: 1800 } }])
    expect((await brokerRefresh('fake-refresh-token-bbbb', deps(f.fetchImpl))).refreshToken).toBeNull()
  })

  it.each([
    [400, { error: 'invalid_grant' }, 'invalid_grant'],
    [400, { error: 'invalid_request' }, 'bad_request'],
    [429, { error: 'rate_limited' }, 'token_server_busy'],
    [502, { error: 'upstream_unavailable' }, 'token_server'],
    [502, { error: 'server_error' }, 'token_server'],
    [503, { error: 'not_configured' }, 'token_server'],
    [404, undefined, 'token_server'],
    [405, undefined, 'token_server'],
    [301, undefined, 'token_server'],
  ])('maps a %i %j answer to %s', async (status, body, code) => {
    const f = scriptedFetch([{ status, body }])
    await expect(brokerRefresh('fake-refresh-token-bbbb', deps(f.fetchImpl))).rejects.toMatchObject({ code })
  })

  it('is bad_response when a 200 has no access token', async () => {
    const f = scriptedFetch([{ status: 200, body: { refresh_token: 'x' } }])
    await expect(brokerRefresh('r', deps(f.fetchImpl))).rejects.toMatchObject({ code: 'bad_response' })
  })

  it('says the token server, not Kroger, could not be reached', () => {
    expect(new KrogerHttpError('token_server').message).toMatch(/OpenSlate/)
    expect(new KrogerHttpError('token_server_busy').message).toMatch(/wait/i)
    expect(new KrogerHttpError('shared_limit').message).toMatch(/own Kroger developer app/)
  })

  it('never puts the refresh token or the code in an error message', async () => {
    for (const status of [400, 429, 500, 502]) {
      const f = scriptedFetch([{ status, raw: 'fake-refresh-token-bbbb AUTHCODE1' }])
      const err = await brokerRefresh('fake-refresh-token-bbbb', deps(f.fetchImpl)).catch((e: unknown) => e)
      expect(String((err as Error).message)).not.toContain('fake-refresh-token-bbbb')
      expect(String((err as Error).message)).not.toContain('AUTHCODE1')
    }
  })
})

describe('the token server fetch is pinned to the token route, POST only', () => {
  const URL_ = 'https://broker.example.test/api/grocery/kroger/token'
  const REFRESH_BODY = JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'fake-refresh-token-bbbb' })
  // null sends no body at all.
  const init = (method: 'GET' | 'POST' | 'PUT', body: string | null = REFRESH_BODY) => ({
    method,
    headers: {},
    body: body ?? undefined,
    redirect: 'manual' as const,
    credentials: 'omit' as const,
    signal: new AbortController().signal,
  })
  const recorder = () => {
    const calls: string[] = []
    const raw: KrogerFetch = async (u) => (calls.push(u), { status: 200, text: async () => '' })
    return { calls, f: guardExactPost(raw, URL_) }
  }

  it('lets a POST to the token route through', async () => {
    const r = recorder()
    expect((await r.f(URL_, init('POST'))).status).toBe(200)
    expect(r.calls).toEqual([URL_])
  })

  it.each([
    'https://broker.example.test/api/collect',
    'https://broker.example.test/api/grocery/kroger/token/x',
    'https://broker.example.test/api/grocery/kroger/token?x=1',
    'https://broker.example.test/api/grocery/kroger/token#x',
    'https://broker.example.test/api/grocery/kroger/tokens',
    'https://broker.example.test/',
    'https://broker.example.test',
    'http://broker.example.test/api/grocery/kroger/token',
    'https://evil.example/api/grocery/kroger/token',
    'https://api.kroger.com/v1/cart/add',
  ])('refuses %s without sending', async (u) => {
    const r = recorder()
    await expect(r.f(u, init('POST'))).rejects.toMatchObject({ code: 'refused' })
    expect(r.calls).toHaveLength(0)
  })

  it.each(['GET', 'PUT'] as const)('refuses %s to the token route', async (m) => {
    const r = recorder()
    await expect(r.f(URL_, init(m))).rejects.toMatchObject({ code: 'refused' })
    expect(r.calls).toHaveLength(0)
  })

  it('lets each of the two token bodies through', async () => {
    const r = recorder()
    for (const body of [REFRESH_BODY, JSON.stringify({ grant_type: 'authorization_code', code: 'AUTHCODE1', code_verifier: 'v'.repeat(64) })]) {
      expect((await r.f(URL_, init('POST', body))).status).toBe(200)
    }
    expect(r.calls).toHaveLength(2)
  })

  it.each([
    ['cart lines', JSON.stringify({ items: [{ upc: '0001111041700', quantity: 2, modality: 'PICKUP' }] })],
    ['search terms', JSON.stringify({ terms: ['milk', 'eggs'], locationId: '01400943' })],
    ['a refresh with a list item added', JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'fake-refresh-token-bbbb', item: 'milk' })],
    ['a code exchange with the store added', JSON.stringify({ grant_type: 'authorization_code', code: 'AUTHCODE1', code_verifier: 'v'.repeat(64), locationId: '01400943' })],
    ['a code exchange without its verifier', JSON.stringify({ grant_type: 'authorization_code', code: 'AUTHCODE1' })],
    ['client credentials', JSON.stringify({ grant_type: 'client_credentials' })],
    ['a refresh token that is not a string', JSON.stringify({ grant_type: 'refresh_token', refresh_token: ['milk', 'eggs'] })],
    ['a grant name from the prototype', JSON.stringify({ grant_type: 'toString', refresh_token: 'x' })],
    ['an array', JSON.stringify([{ grant_type: 'refresh_token', refresh_token: 'x' }])],
    ['form encoding', 'grant_type=refresh_token&refresh_token=x'],
    ['plain text', 'milk, eggs, bread'],
    ['no body', null],
  ])('refuses %s to the token route before any request', async (_name, body) => {
    const r = recorder()
    await expect(r.f(URL_, init('POST', body))).rejects.toMatchObject({ code: 'refused' })
    expect(r.calls).toHaveLength(0)
  })

  it('refuses everything when pinned to an address that is not https', async () => {
    const calls: string[] = []
    const f = guardExactPost(async (u) => (calls.push(u), { status: 200, text: async () => '' }), 'http://broker.example.test/api/grocery/kroger/token')
    await expect(f('http://broker.example.test/api/grocery/kroger/token', init('POST'))).rejects.toMatchObject({ code: 'refused' })
    expect(calls).toHaveLength(0)
  })

  it('works end to end with the two token calls', async () => {
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }, { status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    const pinned = guardExactPost(f.fetchImpl, `${ORIGIN}${BROKER_TOKEN_PATH}`)
    await brokerExchangeCode({ code: 'AUTHCODE1', verifier: 'v'.repeat(64) }, deps(pinned))
    await brokerRefresh('fake-refresh-token-bbbb', deps(pinned))
    expect(f.calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', `${ORIGIN}${BROKER_TOKEN_PATH}`],
      ['POST', `${ORIGIN}${BROKER_TOKEN_PATH}`],
    ])
  })

  it('says the server is busy, without blaming the network', () => {
    const m = new KrogerHttpError('token_server_busy').message
    expect(m).toMatch(/busy/)
    expect(m).not.toMatch(/network/i)
  })
})
