import { describe, expect, it } from 'vitest'
import {
  KROGER_TOKEN_URL,
  MAX_BODY_BYTES,
  REDIRECT_URI,
  clientKeyFrom,
  createBrokerLimiter,
  handleTokenRequest,
  readBodyLimited,
  type BrokerDeps,
  type BrokerLogLine,
  type BrokerRequest,
  type UpstreamFetch,
  type UpstreamInit,
} from './broker'

// Made-up values. They are long and distinctive so the leak tests can search for them.
const CLIENT_ID = 'openslate-broker-test-client-id-7a1c'
const CLIENT_SECRET = 'broker-secret-must-never-appear-4b9d'
const CODE = 'AuthCodeSecretValue0123456789zzzz'
const VERIFIER = 'VerifierSecret-0123456789abcdefghijklmnopqrstuvwxyz-ABCDEFG'
const REFRESH = 'RefreshTokenSecretValue0123456789yyyy'
const ACCESS = 'AccessTokenSecretValue0123456789xxxx'
const NEW_REFRESH = 'NewRefreshTokenSecret0123456789wwww'

interface Call {
  url: string
  init: UpstreamInit
}

function upstream(reply: { status: number; text?: string } | (() => Promise<{ status: number; text?: string }>)) {
  const calls: Call[] = []
  const fetchImpl: UpstreamFetch = async (url, init) => {
    calls.push({ url, init })
    const r = typeof reply === 'function' ? await reply() : reply
    return { status: r.status, text: async () => r.text ?? '' }
  }
  return { fetchImpl, calls }
}

const OK_ANSWER = JSON.stringify({
  expires_in: 1800,
  access_token: ACCESS,
  token_type: 'bearer',
  refresh_token: NEW_REFRESH,
  scope: 'product.compact cart.basic:write',
  id_token: 'should-be-dropped',
  extra: { nested: true },
})

function deps(over: Partial<BrokerDeps> = {}, fetchImpl?: UpstreamFetch) {
  const logs: BrokerLogLine[] = []
  const d: BrokerDeps = {
    env: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
    fetchImpl: fetchImpl ?? upstream({ status: 200, text: OK_ANSWER }).fetchImpl,
    limiter: createBrokerLimiter(),
    log: (line) => logs.push(line),
    now: () => 1_000_000,
    ...over,
  }
  return { d, logs }
}

function req(body: unknown, over: Partial<BrokerRequest> = {}): BrokerRequest {
  return {
    method: 'POST',
    contentType: 'application/json',
    forwardedProto: 'https',
    clientKey: '203.0.113.7',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...over,
  }
}

const exchange = { grant_type: 'authorization_code', code: CODE, code_verifier: VERIFIER }
const refresh = { grant_type: 'refresh_token', refresh_token: REFRESH }

function form(body: string | undefined) {
  return Object.fromEntries(new URLSearchParams(body ?? ''))
}

describe('B1: two grants only', () => {
  it('sends the code exchange with PKCE, the fixed redirect address and Basic auth from the environment', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(exchange), d)
    expect(res.status).toBe(200)
    expect(u.calls).toHaveLength(1)
    expect(u.calls[0].url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(u.calls[0].init.method).toBe('POST')
    expect(u.calls[0].init.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(u.calls[0].init.headers.Authorization).toBe(`Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`)
    expect(form(u.calls[0].init.body)).toEqual({
      grant_type: 'authorization_code',
      code: CODE,
      redirect_uri: 'skylite://kroger/callback',
      code_verifier: VERIFIER,
    })
    expect(REDIRECT_URI).toBe('skylite://kroger/callback')
  })

  it('sends the refresh with only the refresh token', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res.status).toBe(200)
    expect(form(u.calls[0].init.body)).toEqual({ grant_type: 'refresh_token', refresh_token: REFRESH })
    expect(u.calls[0].init.headers.Authorization).toMatch(/^Basic /)
  })

  it.each(['client_credentials', 'password', 'implicit', 'urn:ietf:params:oauth:grant-type:device_code', '', 'AUTHORIZATION_CODE'])(
    'refuses grant_type %j without contacting Kroger',
    async (grant) => {
      const u = upstream({ status: 200, text: OK_ANSWER })
      const { d } = deps({}, u.fetchImpl)
      const res = await handleTokenRequest(req({ grant_type: grant, scope: 'product.compact' }), d)
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'invalid_request' })
      expect(u.calls).toHaveLength(0)
    }
  )

  it('does not let the caller choose the redirect address or the scope', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    for (const extra of [{ redirect_uri: 'https://evil.example/cb' }, { scope: 'profile.full' }, { client_id: 'other' }]) {
      const res = await handleTokenRequest(req({ ...exchange, ...extra }), d)
      expect(res.status).toBe(400)
    }
    expect(u.calls).toHaveLength(0)
  })
})

describe('B2: input checks', () => {
  async function status(r: BrokerRequest) {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(r, d)
    return { status: res.status, calls: u.calls.length, body: res.body }
  }

  it('refuses a body over the limit (413)', async () => {
    expect(await status(req(exchange, { body: null }))).toMatchObject({ status: 413, calls: 0 })
  })

  it('refuses a content type other than JSON (415)', async () => {
    for (const ct of [null, 'application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data']) {
      expect(await status(req(exchange, { contentType: ct }))).toMatchObject({ status: 415, calls: 0 })
    }
    expect(await status(req(exchange, { contentType: 'application/json; charset=utf-8' }))).toMatchObject({ status: 200 })
  })

  it.each([
    ['not JSON', '{nope'],
    ['an array', '[1,2]'],
    ['null', 'null'],
    ['a string', '"authorization_code"'],
    ['a missing verifier', JSON.stringify({ grant_type: 'authorization_code', code: CODE })],
    ['a missing code', JSON.stringify({ grant_type: 'authorization_code', code_verifier: VERIFIER })],
    ['a number code', JSON.stringify({ ...exchange, code: 12345678 })],
    ['a short code', JSON.stringify({ ...exchange, code: 'abc' })],
    ['a code with a space', JSON.stringify({ ...exchange, code: 'abc def ghi jkl' })],
    ['a code with a newline', JSON.stringify({ ...exchange, code: 'abcdefgh\nijkl' })],
    ['a code with an ampersand', JSON.stringify({ ...exchange, code: 'abcdefgh&grant_type=client_credentials' })],
    ['a too long code', JSON.stringify({ ...exchange, code: 'a'.repeat(1025) })],
    ['a short verifier', JSON.stringify({ ...exchange, code_verifier: 'a'.repeat(42) })],
    ['a long verifier', JSON.stringify({ ...exchange, code_verifier: 'a'.repeat(129) })],
    ['a verifier with +', JSON.stringify({ ...exchange, code_verifier: 'a'.repeat(42) + '+' })],
    ['a refresh token with a code', JSON.stringify({ ...refresh, code: CODE })],
    ['a refresh token that is an object', JSON.stringify({ grant_type: 'refresh_token', refresh_token: { a: 1 } })],
    ['an extra key', JSON.stringify({ ...refresh, foo: 'bar' })],
  ])('refuses %s (400) without contacting Kroger', async (_name, body) => {
    expect(await status(req(body))).toEqual({ status: 400, calls: 0, body: { error: 'invalid_request' } })
  })

  it('reads at most the limit from a body stream', async () => {
    const small = new Blob([JSON.stringify(exchange)]).stream()
    expect(await readBodyLimited(small, MAX_BODY_BYTES)).toBe(JSON.stringify(exchange))
    const big = new Blob(['x'.repeat(MAX_BODY_BYTES + 1)]).stream()
    expect(await readBodyLimited(big, MAX_BODY_BYTES)).toBeNull()
    expect(await readBodyLimited(null, MAX_BODY_BYTES)).toBe('')
    expect(MAX_BODY_BYTES).toBe(4096)
  })
})

describe('B3: fixed upstream', () => {
  it('only ever contacts the Kroger token address, whatever the input', async () => {
    const hostile = [
      exchange,
      refresh,
      { ...exchange, code: 'https://evil.example/' },
      { grant_type: 'refresh_token', refresh_token: '..%2F..%2Fv1%2Fcart%2Fadd' },
      { grant_type: 'refresh_token', refresh_token: '@evil.example/x' },
      { grant_type: 'client_credentials', url: 'https://evil.example' },
      { grant_type: 'authorization_code', code: CODE, code_verifier: VERIFIER, redirect_uri: 'http://169.254.169.254/' },
    ]
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    for (const body of hostile) await handleTokenRequest(req(body, { clientKey: Math.random().toString() }), d)
    expect(u.calls.length).toBeGreaterThan(0)
    for (const c of u.calls) {
      expect(c.url).toBe(KROGER_TOKEN_URL)
      expect(c.init.redirect).toBe('manual')
      expect(c.init.credentials).toBe('omit')
      expect(Object.keys(c.init.headers).sort()).toEqual(['Accept', 'Authorization', 'Content-Type'])
    }
    expect(KROGER_TOKEN_URL).toBe('https://api.kroger.com/v1/connect/oauth2/token')
  })

  it('gives up after the timeout', async () => {
    let signal: AbortSignal | undefined
    const fetchImpl: UpstreamFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        signal = init.signal
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const { d } = deps({ timeoutMs: 5 }, fetchImpl)
    const res = await handleTokenRequest(req(exchange), d)
    expect(signal?.aborted).toBe(true)
    expect(res).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
  })
})

describe('B4: token fields only', () => {
  it('passes back only the token fields, with no-store', async () => {
    const { d } = deps()
    const res = await handleTokenRequest(req(exchange), d)
    expect(res.body).toEqual({
      access_token: ACCESS,
      refresh_token: NEW_REFRESH,
      expires_in: 1800,
      token_type: 'bearer',
      scope: 'product.compact cart.basic:write',
    })
    expect(res.headers['Cache-Control']).toBe('no-store')
    expect(res.headers['Content-Type']).toBe('application/json')
  })

  it('drops fields of the wrong type and keeps a missing refresh token missing', async () => {
    const u = upstream({ status: 200, text: JSON.stringify({ access_token: ACCESS, expires_in: '1800', refresh_token: 5, token_type: null }) })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res).toMatchObject({ status: 200, body: { access_token: ACCESS } })
    expect(Object.keys(res.body)).toEqual(['access_token'])
  })

  it.each([
    ['no access token', JSON.stringify({ refresh_token: NEW_REFRESH })],
    ['an empty access token', JSON.stringify({ access_token: '' })],
    ['not JSON', '<html>'],
    ['an empty body', ''],
  ])('is a 502 when the answer has %s', async (_n, text) => {
    const u = upstream({ status: 200, text })
    const { d } = deps({}, u.fetchImpl)
    expect(await handleTokenRequest(req(exchange), d)).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
  })
})

describe('B5: errors are generic', () => {
  it.each([
    [400, JSON.stringify({ error: 'invalid_grant', error_description: `token ${REFRESH} expired` }), 400, 'invalid_grant'],
    [400, JSON.stringify({ error: 'invalid_request', error_description: `bad ${CODE}` }), 400, 'invalid_request'],
    [400, 'not json', 400, 'invalid_request'],
    [401, JSON.stringify({ error: 'unauthorized', error_description: 'invalid credentials' }), 502, 'server_error'],
    [403, '', 502, 'upstream_unavailable'],
    [429, '', 429, 'rate_limited'],
    [302, '', 502, 'upstream_unavailable'],
    [500, `oops ${ACCESS}`, 502, 'upstream_unavailable'],
    [503, '', 502, 'upstream_unavailable'],
  ])('Kroger %i becomes %i %s', async (up, text, status, error) => {
    const u = upstream({ status: up, text })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res.status).toBe(status)
    expect(res.body).toEqual({ error })
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('maps a network failure to 502', async () => {
    const fetchImpl: UpstreamFetch = async () => {
      throw new Error(`connect ECONNREFUSED ${CLIENT_SECRET}`)
    }
    const { d } = deps({}, fetchImpl)
    expect(await handleTokenRequest(req(exchange), d)).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
  })

  it('is a 503 and contacts nobody when the server has no Kroger credentials', async () => {
    for (const env of [{}, { clientId: CLIENT_ID }, { clientSecret: CLIENT_SECRET }, { clientId: '', clientSecret: '' }]) {
      const u = upstream({ status: 200, text: OK_ANSWER })
      const { d } = deps({ env }, u.fetchImpl)
      expect(await handleTokenRequest(req(exchange), d)).toMatchObject({ status: 503, body: { error: 'not_configured' } })
      expect(u.calls).toHaveLength(0)
    }
  })
})

describe('B6: rate limits', () => {
  it('allows 10 a minute per address, then 429 with Retry-After, without contacting Kroger', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    let t = 0
    const { d } = deps({ now: () => t }, u.fetchImpl)
    for (let i = 0; i < 10; i++) expect((await handleTokenRequest(req(refresh), d)).status).toBe(200)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res).toMatchObject({ status: 429, body: { error: 'rate_limited' } })
    expect(Number(res.headers['Retry-After'])).toBeGreaterThan(0)
    expect(u.calls).toHaveLength(10)
    // Another address is not affected.
    expect((await handleTokenRequest(req(refresh, { clientKey: '198.51.100.9' }), d)).status).toBe(200)
    // A minute later the first address may try again.
    t += 60_000
    expect((await handleTokenRequest(req(refresh), d)).status).toBe(200)
  })

  it('allows 60 an hour per address', async () => {
    let t = 0
    const { d } = deps({ now: () => t })
    let ok = 0
    for (let i = 0; i < 80; i++) {
      if ((await handleTokenRequest(req(refresh), d)).status === 200) ok++
      t += 6_100
    }
    expect(ok).toBe(60)
  })

  it('caps one instance at 600 an hour across addresses', async () => {
    const { d } = deps()
    let ok = 0
    for (let i = 0; i < 620; i++) if ((await handleTokenRequest(req(refresh, { clientKey: `k${i}` }), d)).status === 200) ok++
    expect(ok).toBe(600)
  })

  it('counts invalid requests too', async () => {
    const { d } = deps()
    for (let i = 0; i < 10; i++) await handleTokenRequest(req('{nope'), d)
    expect((await handleTokenRequest(req(refresh), d)).status).toBe(429)
  })

  it('takes the client address from x-real-ip, then the first x-forwarded-for entry', () => {
    const h = (o: Record<string, string>) => new Headers(o)
    expect(clientKeyFrom(h({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' }))).toBe('203.0.113.7')
    expect(clientKeyFrom(h({ 'x-forwarded-for': ' 198.51.100.2 , 10.0.0.1' }))).toBe('198.51.100.2')
    expect(clientKeyFrom(h({}))).toBe('unknown')
    expect(clientKeyFrom(h({ 'x-real-ip': 'x'.repeat(500) })).length).toBeLessThanOrEqual(64)
  })
})

describe('B7: no secrets in logs', () => {
  it('logs one line per request with only the allowed fields', async () => {
    const { d, logs } = deps()
    await handleTokenRequest(req(exchange), d)
    expect(logs).toHaveLength(1)
    expect(Object.keys(logs[0]).sort()).toEqual(['event', 'grant', 'ms', 'outcome', 'status', 'upstreamStatus'])
    expect(logs[0]).toMatchObject({ event: 'kroger_token', grant: 'authorization_code', outcome: 'ok', status: 200, upstreamStatus: 200 })
  })

  it('never logs or answers with a code, verifier, token, secret or address on any path', async () => {
    const secrets = [CLIENT_ID, CLIENT_SECRET, CODE, VERIFIER, REFRESH, ACCESS, NEW_REFRESH, '203.0.113.7']
    const replies = [
      { status: 200, text: OK_ANSWER },
      { status: 400, text: JSON.stringify({ error: 'invalid_grant', error_description: REFRESH }) },
      { status: 401, text: CLIENT_SECRET },
      { status: 500, text: ACCESS },
      { status: 200, text: `not json ${CODE}` },
    ]
    const throwing: UpstreamFetch = async () => {
      throw new Error(`${CODE} ${VERIFIER} ${CLIENT_SECRET}`)
    }
    const fetches = [...replies.map((r) => upstream(r).fetchImpl), throwing]
    const output: string[] = []
    for (const fetchImpl of fetches) {
      for (const body of [exchange, refresh, { ...exchange, code: `${CODE} ` }, `{"code":"${CODE}"`]) {
        const { d, logs } = deps({}, fetchImpl)
        const res = await handleTokenRequest(req(body), d)
        output.push(JSON.stringify(logs))
        // A successful answer carries the new tokens by design; every other answer carries none.
        if (res.status !== 200) output.push(JSON.stringify(res))
        else output.push(JSON.stringify(res.headers))
      }
    }
    const all = output.join('\n')
    for (const s of secrets) expect(all).not.toContain(s)
  })
})

describe('B8: closed to browsers', () => {
  it.each(['GET', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'HEAD'])('refuses %s with 405 and no CORS headers', async (method) => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(exchange, { method }), d)
    expect(res.status).toBe(405)
    expect(res.headers.Allow).toBe('POST')
    expect(Object.keys(res.headers).some((h) => h.toLowerCase().startsWith('access-control-'))).toBe(false)
    expect(u.calls).toHaveLength(0)
  })

  it('never sends a CORS header on a successful answer either', async () => {
    const { d } = deps()
    const res = await handleTokenRequest(req(exchange), d)
    expect(Object.keys(res.headers).some((h) => h.toLowerCase().startsWith('access-control-'))).toBe(false)
  })

  it('refuses a request that reached the server over http', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    expect((await handleTokenRequest(req(exchange, { forwardedProto: 'http' }), d)).status).toBe(400)
    expect(u.calls).toHaveLength(0)
  })
})
