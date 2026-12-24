import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_SCOPES,
  KROGER_TOKEN_URL,
  MAX_BODY_BYTES,
  MAX_LOGGED_SCOPE_NAMES,
  REDACTED_NAME,
  REDIRECT_URI,
  UPSTREAM_TIMEOUT_MS,
  clientKeyFrom,
  keyKind,
  rateKeyForAddress,
  createBrokerLimiter,
  handleTokenRequest,
  answerStrings,
  parseScopeList,
  readBodyLimited,
  scopeShapeOf,
  type BrokerDeps,
  type BrokerLogLine,
  type BrokerRequest,
  type UpstreamFetch,
  type UpstreamInit,
} from './broker'
// The wall-clock helper lives with the shared package's tests; the web package has no test helpers of its own.
import { perfBudget } from '../../../../../packages/shared/src/__tests__/perf-budget'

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
    expect(await status(req(exchange, { body: { problem: 'too_large' } }))).toMatchObject({ status: 413, calls: 0, body: { error: 'too_large' } })
  })

  it('refuses a body that did not arrive in time (408)', async () => {
    expect(await status(req(exchange, { body: { problem: 'timeout' } }))).toMatchObject({ status: 408, calls: 0, body: { error: 'request_timeout' } })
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
    expect(await readBodyLimited(small, MAX_BODY_BYTES, 1000)).toBe(JSON.stringify(exchange))
    const big = new Blob(['x'.repeat(MAX_BODY_BYTES + 1)]).stream()
    expect(await readBodyLimited(big, MAX_BODY_BYTES, 1000)).toEqual({ problem: 'too_large' })
    expect(await readBodyLimited(null, MAX_BODY_BYTES, 1000)).toBe('')
    expect(MAX_BODY_BYTES).toBe(4096)
  })

  it('gives up on a body that stops arriving, and cancels the stream', async () => {
    let cancelled = false
    const slow = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"grant_type":'))
        // ...and never sends the rest.
      },
      cancel() {
        cancelled = true
      },
    })
    const started = Date.now()
    expect(await readBodyLimited(slow, MAX_BODY_BYTES, 30)).toEqual({ problem: 'timeout' })
    expect(Date.now() - started).toBeLessThan(perfBudget(1000))
    expect(cancelled).toBe(true)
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

describe('B3: upstream timeouts per grant', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits 25 s for a refresh and 10 s for a code exchange, each below the app timeout for that call', () => {
    expect(UPSTREAM_TIMEOUT_MS.refresh_token).toBe(25_000)
    // The app gives the refresh 30 s (REFRESH_TIMEOUT_MS) and the code exchange 15 s (KROGER_TIMEOUT_MS).
    expect(UPSTREAM_TIMEOUT_MS.refresh_token).toBeLessThan(30_000)
    expect(UPSTREAM_TIMEOUT_MS.authorization_code).toBeLessThan(15_000)
  })

  it.each([
    ['refresh_token', refresh, 25_000],
    ['authorization_code', exchange, 10_000],
  ] as const)('aborts the %s call exactly at its timeout', async (_grant, body, ms) => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const fetchImpl: UpstreamFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        signal = init.signal
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const { d } = deps({}, fetchImpl)
    const pending = handleTokenRequest(req(body), d)
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)
    expect(await pending).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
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
    const u = upstream({ status: 200, text: JSON.stringify({ access_token: ACCESS, expires_in: '1800', refresh_token: 5, token_type: null, scope: 'cart.basic:write' }) })
    const { d } = deps({}, u.fetchImpl)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res).toMatchObject({ status: 200, body: { access_token: ACCESS, scope: 'cart.basic:write' } })
    expect(Object.keys(res.body)).toEqual(['access_token', 'scope'])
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

describe('B4: scope limit', () => {
  const answerWith = (scope: unknown) => JSON.stringify({ access_token: ACCESS, refresh_token: NEW_REFRESH, expires_in: 1800, token_type: 'bearer', ...(scope === undefined ? {} : { scope }) })

  it('allows only the two scopes the app asks for', () => {
    expect([...ALLOWED_SCOPES].sort()).toEqual(['cart.basic:write', 'product.compact'])
  })

  it.each([
    'product.compact cart.basic:write',
    'cart.basic:write product.compact',
    'product.compact',
    'cart.basic:write',
    ' product.compact  cart.basic:write ',
    'product.compact,cart.basic:write',
    'product.compact, cart.basic:write',
    'cart.basic:write , product.compact',
    'product.compact,cart.basic:write product.compact',
  ])(
    'passes back a token with scope %j',
    async (scope) => {
      for (const body of [exchange, refresh]) {
        const { d } = deps({}, upstream({ status: 200, text: answerWith(scope) }).fetchImpl)
        expect(await handleTokenRequest(req(body), d)).toMatchObject({ status: 200, body: { access_token: ACCESS, scope } })
      }
    }
  )

  it.each([
    ['an identity scope added', 'product.compact cart.basic:write profile.compact'],
    ['only an identity scope', 'profile.compact'],
    ['a broader cart scope', 'cart.basic:rw'],
    ['a scope that only looks similar', 'product.compact.extra'],
    ['an empty scope', ''],
    ['a scope that is not a string', ['product.compact']],
    ['a null scope', null],
    ['a whitespace-only scope', '   '],
    ['an identity scope added after a comma', 'product.compact,cart.basic:write,profile.compact'],
    ['a leading comma', ',product.compact'],
    ['a trailing comma', 'product.compact,'],
    ['a doubled comma', 'product.compact,,cart.basic:write'],
    ['a comma-only scope', ','],
    ['a semicolon-separated scope', 'product.compact;cart.basic:write'],
    ['a plus-separated scope', 'product.compact+cart.basic:write'],
    ['a number scope', 7],
    ['an object scope', { 'product.compact': true }],
  ])('refuses a 2xx answer with %s on either grant, and passes back no token', async (_name, scope) => {
    for (const body of [exchange, refresh]) {
      const { d, logs } = deps({}, upstream({ status: 200, text: answerWith(scope) }).fetchImpl)
      const res = await handleTokenRequest(req(body), d)
      expect(res).toEqual({ status: 502, headers: expect.any(Object), body: { error: 'upstream_unavailable' } })
      expect(JSON.stringify(res)).not.toContain(ACCESS)
      expect(JSON.stringify(res)).not.toContain(NEW_REFRESH)
      expect(logs[0]).toMatchObject({ outcome: 'upstream_scope', status: 502, upstreamStatus: 200 })
    }
  })

  it('passes back a code exchange answer with no scope (RFC 6749 section 5.1: a missing scope is the one requested)', async () => {
    const { d, logs } = deps({}, upstream({ status: 200, text: answerWith(undefined) }).fetchImpl)
    const res = await handleTokenRequest(req(exchange), d)
    expect(res).toMatchObject({ status: 200, body: { access_token: ACCESS, refresh_token: NEW_REFRESH, expires_in: 1800 } })
    expect(res.body).not.toHaveProperty('scope')
    expect(logs[0]).toMatchObject({ grant: 'authorization_code', outcome: 'ok', status: 200, upstreamStatus: 200, scope: 'missing' })
    expect(logs[0]).not.toHaveProperty('scopeShape')
  })

  it('passes back a refresh answer with no scope (RFC 6749 section 6: a refresh cannot widen the grant)', async () => {
    const { d, logs } = deps({}, upstream({ status: 200, text: answerWith(undefined) }).fetchImpl)
    const res = await handleTokenRequest(req(refresh), d)
    expect(res).toMatchObject({ status: 200, body: { access_token: ACCESS, refresh_token: NEW_REFRESH, expires_in: 1800 } })
    expect(res.body).not.toHaveProperty('scope')
    expect(logs[0]).toMatchObject({ grant: 'refresh_token', outcome: 'ok', scope: 'missing' })
  })

  it("says on every ok line whether Kroger's answer named a scope", async () => {
    for (const body of [exchange, refresh]) {
      const named = deps({}, upstream({ status: 200, text: answerWith('product.compact,cart.basic:write') }).fetchImpl)
      await handleTokenRequest(req(body), named.d)
      expect(named.logs[0]).toMatchObject({ outcome: 'ok', scope: 'checked' })
      const left = deps({}, upstream({ status: 200, text: answerWith(undefined) }).fetchImpl)
      await handleTokenRequest(req(body), left.d)
      expect(left.logs[0]).toMatchObject({ outcome: 'ok', scope: 'missing' })
    }
  })

  it('logs no scope field on a line that is not ok', async () => {
    const { d, logs } = deps({}, upstream({ status: 200, text: answerWith('profile.compact') }).fetchImpl)
    await handleTokenRequest(req(exchange), d)
    await handleTokenRequest(req('{nope'), d)
    for (const line of logs) expect(line).not.toHaveProperty('scope')
  })
})

describe('B4: scope list parsing', () => {
  it.each([
    ['a b', ['a', 'b']],
    ['a,b', ['a', 'b']],
    ['a, b', ['a', 'b']],
    ['a ,b', ['a', 'b']],
    [' a  b ', ['a', 'b']],
    ['a\tb\nc', ['a', 'b', 'c']],
    ['a', ['a']],
  ])('splits %j', (scope, names) => {
    expect(parseScopeList(scope)).toEqual(names)
  })

  it.each(['', '   ', ',', 'a,', ',a', 'a,,b', 'a , , b', ' , '])('refuses %j as empty or malformed', (scope) => {
    expect(parseScopeList(scope)).toBeNull()
  })
})

describe('B7: scope shape on an upstream_scope refusal', () => {
  const answerWith = (scope: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ access_token: ACCESS, refresh_token: NEW_REFRESH, expires_in: 1800, token_type: 'bearer', scope, ...extra })

  async function refusedLog(text: string, body: object = exchange) {
    const { d, logs } = deps({}, upstream({ status: 200, text }).fetchImpl)
    const res = await handleTokenRequest(req(body), d)
    expect(res).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].outcome).toBe('upstream_scope')
    return logs[0]
  }

  it('logs the names, the separators and the type of a wider space-separated scope', async () => {
    const line = await refusedLog(answerWith('product.compact cart.basic:write profile.compact'))
    expect(Object.keys(line).sort()).toEqual(['event', 'grant', 'key', 'ms', 'outcome', 'scopeShape', 'status', 'upstreamStatus'])
    expect(line.scopeShape).toEqual({
      type: 'string',
      separators: ['space'],
      names: ['product.compact', 'cart.basic:write', 'profile.compact'],
      redacted: [],
      count: 3,
    })
  })

  it('logs comma, plus and semicolon separators', async () => {
    expect((await refusedLog(answerWith('product.compact,profile.compact'))).scopeShape).toMatchObject({ separators: ['comma'], names: ['product.compact', 'profile.compact'] })
    expect((await refusedLog(answerWith('product.compact+cart.basic:write'))).scopeShape).toMatchObject({ separators: ['plus'], names: ['product.compact', 'cart.basic:write'] })
    expect((await refusedLog(answerWith('product.compact;cart.basic:write'))).scopeShape).toMatchObject({ separators: ['semicolon'], names: ['product.compact', 'cart.basic:write'] })
    expect((await refusedLog(answerWith('product.compact,\tprofile.compact|x'))).scopeShape).toMatchObject({ separators: ['tab_or_newline', 'comma', 'other'] })
  })

  it('logs the JSON type of a scope that is not a string', async () => {
    expect((await refusedLog(answerWith(['product.compact', 'profile.compact', 3]))).scopeShape).toEqual({
      type: 'array',
      separators: [],
      names: ['product.compact', 'profile.compact'],
      redacted: [],
      count: 2,
    })
    expect((await refusedLog(answerWith(null))).scopeShape).toEqual({ type: 'null', separators: [], names: [], redacted: [], count: 0 })
    expect((await refusedLog(answerWith(42))).scopeShape).toMatchObject({ type: 'number', names: [] })
    expect((await refusedLog(answerWith(true))).scopeShape).toMatchObject({ type: 'boolean', names: [] })
    expect((await refusedLog(answerWith({ 'product.compact': true }))).scopeShape).toMatchObject({ type: 'object', names: [] })
    expect((await refusedLog(answerWith(''))).scopeShape).toEqual({ type: 'string', separators: [], names: [], redacted: [], count: 0 })
  })

  it('redacts names that do not have the shape of a scope name, and caps the list', async () => {
    const line = await refusedLog(
      answerWith(`product.compact Profile.Compact ${'a'.repeat(25)}.b "quoted" ${'x'.repeat(64)} product2.compact a.b.c.d.e cart.basic:write:x profile.compact`)
    )
    expect(line.scopeShape?.names).toEqual([
      'product.compact',
      REDACTED_NAME,
      REDACTED_NAME,
      REDACTED_NAME,
      REDACTED_NAME,
      REDACTED_NAME,
      REDACTED_NAME,
      REDACTED_NAME,
      'profile.compact',
    ])
    expect(line.scopeShape?.redacted.map((r) => r.reason)).toEqual(['pattern', 'pattern', 'pattern', 'pattern', 'pattern', 'pattern', 'pattern'])
    expect(line.scopeShape?.redacted.map((r) => r.at)).toEqual([1, 2, 3, 4, 5, 6, 7])
    const many = Array.from({ length: 40 }, (_, i) => `scope${i}.read`).join(' ')
    const capped = await refusedLog(answerWith(many))
    expect(capped.scopeShape?.names).toHaveLength(MAX_LOGGED_SCOPE_NAMES)
    expect(capped.scopeShape?.count).toBe(40)
  })

  it('logs no scope shape on any other outcome', async () => {
    const { d, logs } = deps()
    await handleTokenRequest(req(exchange), d)
    await handleTokenRequest(req('{nope'), d)
    for (const line of logs) expect(line).not.toHaveProperty('scopeShape')
  })

  it('never lets a token, code, verifier, secret or any other answer value reach the log through the scope', async () => {
    // Lowercase secrets, so they pass the name pattern and only the secret check stands between them and the log.
    const code = 'lowercasecodevalue0123456789abcd'
    const verifier = 'lowercase-verifier-0123456789-abcdefghijklmnopqrstuvwxyz'
    const refreshSent = 'lowercaserefreshsent0123456789efgh'
    const access = 'lowercaseaccess.0123456789.ijkl'
    const newRefresh = 'lowercasenewrefresh0123456789mnop'
    const idToken = 'lowercaseidtoken0123456789qrst'
    const secrets = [code, verifier, refreshSent, access, newRefresh, idToken, CLIENT_ID, CLIENT_SECRET, CODE, VERIFIER, REFRESH, ACCESS, NEW_REFRESH]
    const pieces = (s: string) => [s, s.slice(0, 12), s.slice(-12), `${s}x`]
    const output: string[] = []
    for (const [body, sent] of [
      [{ grant_type: 'authorization_code', code, code_verifier: verifier }, [code, verifier]],
      [{ grant_type: 'refresh_token', refresh_token: refreshSent }, [refreshSent]],
      [exchange, [CODE, VERIFIER]],
      [refresh, [REFRESH]],
    ] as const) {
      const leaked = [...sent, access, newRefresh, idToken, CLIENT_ID, CLIENT_SECRET, ACCESS, NEW_REFRESH].flatMap(pieces)
      for (const scope of [`profile.compact ${leaked.join(' ')}`, leaked.join(','), leaked]) {
        const text = JSON.stringify({ access_token: access, refresh_token: newRefresh, id_token: idToken, scope })
        const line = await refusedLog(text, body)
        expect(line.scopeShape?.count).toBeGreaterThan(0)
        expect(line.scopeShape?.names.every((n) => n === 'profile.compact' || n === REDACTED_NAME)).toBe(true)
        output.push(JSON.stringify(line))
      }
      // The same with Kroger's answer carrying the test's uppercase tokens.
      const line = await refusedLog(answerWith(`profile.compact ${[ACCESS, NEW_REFRESH, ...sent].join(' ')}`), body)
      output.push(JSON.stringify(line))
    }
    const all = output.join('\n')
    for (const s of secrets) {
      expect(all).not.toContain(s)
      expect(all).not.toContain(s.slice(0, 12))
      expect(all).not.toContain(s.slice(-12))
    }
    expect(all).toContain('profile.compact')
  })

  // The secrets below are lowercase letters and dots, shaped like scope names, so every piece of them
  // passes the name pattern and only the secret check stands between them and the log.
  const SHAPED = /^[a-z]{1,24}(\.[a-z]{1,24}){1,3}(:[a-z]{1,16})?$/
  const shapedCode = 'authcodeval.lowercasepart.abcdefgh'
  const shapedVerifier = 'verifierpartone.verifierparttwo.verifierpartsix'
  const shapedRefreshSent = 'refreshsent.lowercasepart.ijklmnop'
  const shapedAccess = 'accesstoken.lowercasepart.qrstuvwx'
  const shapedNewRefresh = 'newrefresh.lowercasepart.yzabcdef'
  const shapedId = 'idtokenvalues.nestedpart.ghijklmn'
  const shapedArray = 'arrayvalue.insidelist.opqrstuv'
  const shapedClientId = 'clientidvalue.lowercasepart.wxyzabcd'
  const shapedClientSecret = 'clientsecrets.lowercasepart.efghijkl'
  const shapedEnv = { env: { clientId: shapedClientId, clientSecret: shapedClientSecret } }
  const shapedGrants = [
    [{ grant_type: 'authorization_code', code: shapedCode, code_verifier: shapedVerifier }, [shapedCode, shapedVerifier]],
    [{ grant_type: 'refresh_token', refresh_token: shapedRefreshSent }, [shapedRefreshSent]],
  ] as const

  async function shapedRefusal(answerJson: Record<string, unknown>, body: object) {
    const { d, logs } = deps(shapedEnv, upstream({ status: 200, text: JSON.stringify(answerJson) }).fetchImpl)
    const res = await handleTokenRequest(req(body), d)
    expect(res).toMatchObject({ status: 502, body: { error: 'upstream_unavailable' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].outcome).toBe('upstream_scope')
    expect(logs[0].scopeShape?.names.every((n) => n === 'profile.compact' || n === REDACTED_NAME)).toBe(true)
    expect(logs[0].scopeShape?.names).toContain('profile.compact')
    return JSON.stringify(logs[0])
  }

  /** Fails when the log text holds any SECRET_OVERLAP characters in a row of a secret, in any case. */
  function expectNoRun(logText: string, secrets: readonly string[]) {
    const low = logText.toLowerCase()
    for (const s of secrets) {
      for (let i = 0; i + 8 <= s.length; i++) expect(low, `a run of ${s}`).not.toContain(s.slice(i, i + 8).toLowerCase())
    }
  }

  it('never logs a name that only partly overlaps a secret, even when two names together rebuild it', async () => {
    const pieces = (s: string) => [`${s.slice(1)}x`, `q${s.slice(0, 20)}`, `${s.slice(12)}q`]
    for (const [body, sent] of shapedGrants) {
      const secrets = [...sent, shapedAccess, shapedNewRefresh, shapedClientId, shapedClientSecret]
      const leaked = secrets.flatMap(pieces)
      for (const n of leaked) expect(n, 'every piece has the shape of a scope name').toMatch(SHAPED)
      const logText = await shapedRefusal({ access_token: shapedAccess, refresh_token: shapedNewRefresh, scope: `profile.compact ${leaked.join(' ')}` }, body)
      expectNoRun(logText, secrets)
    }
  })

  it('never logs a value Kroger nested in an object or an array of its answer', async () => {
    for (const [body] of shapedGrants) {
      const nested = [shapedId, shapedArray, `${shapedId.slice(2)}x`, `q${shapedArray.slice(0, 20)}`]
      for (const n of nested) expect(n).toMatch(SHAPED)
      const logText = await shapedRefusal(
        {
          access_token: shapedAccess,
          extra: { id_token: shapedId, deeper: [{ list: [shapedArray] }] },
          scope: `profile.compact ${nested.join(' ')}`,
        },
        body
      )
      expectNoRun(logText, [shapedId, shapedArray])
    }
  })

  it('never logs a secret written in another case', async () => {
    const mixedRefresh = 'MixedCase.RefreshPart.AbcdEfgh'
    const mixedAccess = 'UPPERACCESS.TOKENPART.QRSTUVWX'
    for (const [body, sent] of [
      [{ grant_type: 'refresh_token', refresh_token: mixedRefresh }, [mixedRefresh]],
      [{ grant_type: 'authorization_code', code: shapedCode.toUpperCase(), code_verifier: shapedVerifier.toUpperCase() }, [shapedCode, shapedVerifier]],
    ] as const) {
      const secrets = [...sent, mixedAccess]
      const lowered = secrets.map((s) => s.toLowerCase())
      for (const n of lowered) expect(n).toMatch(SHAPED)
      const logText = await shapedRefusal({ access_token: mixedAccess, scope: ['profile.compact', ...lowered] }, body)
      expectNoRun(logText, secrets)
    }
  })

  it('logs why each name was redacted and whether it is a known scope once normalized, and nothing else about it', async () => {
    const shape = scopeShapeOf(
      {
        scope: [
          'PRODUCT.COMPACT',
          'product.compact%20cart.basic%3Awrite',
          'Profile.Compact',
          'cart.basic%3Awrite',
          ACCESS,
          '%ZZ.bad',
          'accesstoken.lowercasepart.zzzz',
          'product.compact',
          'x'.repeat(600),
        ],
      },
      [shapedAccess]
    )
    expect(shape.names).toEqual([REDACTED_NAME, REDACTED_NAME, REDACTED_NAME, REDACTED_NAME, REDACTED_NAME, REDACTED_NAME, REDACTED_NAME, 'product.compact', REDACTED_NAME])
    expect(shape.redacted).toEqual([
      { at: 0, reason: 'pattern', matchesAllowedIfNormalized: true },
      { at: 1, reason: 'pattern', matchesAllowedIfNormalized: true },
      { at: 2, reason: 'pattern', matchesAllowedIfNormalized: true },
      { at: 3, reason: 'pattern', matchesAllowedIfNormalized: true },
      { at: 4, reason: 'pattern', matchesAllowedIfNormalized: false },
      { at: 5, reason: 'pattern', matchesAllowedIfNormalized: false },
      { at: 6, reason: 'secret', matchesAllowedIfNormalized: false },
      { at: 8, reason: 'pattern', matchesAllowedIfNormalized: false },
    ])
    for (const r of shape.redacted) expect(Object.keys(r).sort()).toEqual(['at', 'matchesAllowedIfNormalized', 'reason'])
    // A known scope that also appears in a secret value is redacted as a secret, and still flagged as known.
    expect(scopeShapeOf({ scope: 'profile.compact' }, ['nested profile.compact copy']).redacted).toEqual([{ at: 0, reason: 'secret', matchesAllowedIfNormalized: true }])
  })

  it('collects every string of the answer but the top-level scope, at any depth, without recursion limits', () => {
    expect(answerStrings({ scope: 'top', a: 'one', b: { c: ['two', { d: 'three', scope: 'four' }], e: 5, f: null } }).sort()).toEqual(['four', 'one', 'three', 'two'])
    let deep: unknown = 'bottom'
    for (let i = 0; i < 100_000; i++) deep = [deep]
    expect(answerStrings({ deep })).toEqual(['bottom'])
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

  it('does not let junk requests use up the instance cap', async () => {
    const u = upstream({ status: 200, text: OK_ANSWER })
    const { d } = deps({}, u.fetchImpl)
    // 900 requests from 900 addresses that fail the content type, size, body or JSON checks.
    const junk: Array<Partial<BrokerRequest> & { body?: BrokerRequest['body'] }> = [
      { contentType: 'text/plain' },
      { contentType: null },
      { body: { problem: 'too_large' } },
      { body: { problem: 'timeout' } },
      { body: '{nope' },
      { body: JSON.stringify({ grant_type: 'client_credentials' }) },
    ]
    const seen = new Set<number>()
    for (let i = 0; i < 900; i++) {
      const res = await handleTokenRequest(req(refresh, { clientKey: `junk${i}`, ...junk[i % junk.length] }), d)
      seen.add(res.status)
    }
    expect([...seen].sort()).toEqual([400, 408, 413, 415])
    expect(u.calls).toHaveLength(0)
    // The instance still has its whole share for real requests.
    let ok = 0
    for (let i = 0; i < 600; i++) if ((await handleTokenRequest(req(refresh, { clientKey: `real${i}` }), d)).status === 200) ok++
    expect(ok).toBe(600)
  })

  it('does not count requests the server cannot serve (not configured) against the instance cap', async () => {
    const limiter = createBrokerLimiter()
    for (let i = 0; i < 700; i++) {
      const { d } = deps({ env: {}, limiter })
      await handleTokenRequest(req(refresh, { clientKey: `n${i}` }), d)
    }
    const { d } = deps({ limiter })
    expect((await handleTokenRequest(req(refresh, { clientKey: 'after' }), d)).status).toBe(200)
  })

  it('counts invalid requests against the sender\'s own limit', async () => {
    const { d } = deps()
    for (let i = 0; i < 10; i++) await handleTokenRequest(req('{nope'), d)
    expect((await handleTokenRequest(req(refresh), d)).status).toBe(429)
    for (let i = 0; i < 10; i++) await handleTokenRequest(req(refresh, { clientKey: '198.51.100.20', contentType: 'text/plain' }), d)
    expect((await handleTokenRequest(req(refresh, { clientKey: '198.51.100.20' }), d)).status).toBe(429)
  })

  it('on Vercel, keys by the platform-set x-real-ip and ignores x-forwarded-for', () => {
    const h = (o: Record<string, string>) => new Headers(o)
    expect(clientKeyFrom(h({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' }), true)).toBe('203.0.113.7')
    expect(clientKeyFrom(h({ 'x-forwarded-for': '198.51.100.2, 10.0.0.1' }), true)).toBe('unknown')
    expect(clientKeyFrom(h({}), true)).toBe('unknown')
    expect(clientKeyFrom(h({ 'x-real-ip': 'x'.repeat(500) }), true).length).toBeLessThanOrEqual(64)
  })

  it('off Vercel, trusts no forwarding header: every request shares one key', () => {
    const h = (o: Record<string, string>) => new Headers(o)
    const keys = [
      clientKeyFrom(h({ 'x-real-ip': '203.0.113.7' }), false),
      clientKeyFrom(h({ 'x-real-ip': '203.0.113.8' }), false),
      clientKeyFrom(h({ 'x-forwarded-for': '198.51.100.2' }), false),
      clientKeyFrom(h({}), false),
    ]
    expect(new Set(keys)).toEqual(new Set(['self-hosted']))
  })

  it('off Vercel, a client cannot dodge the limit by changing its forwarding headers', async () => {
    const { d } = deps()
    let ok = 0
    for (let i = 0; i < 20; i++) {
      const clientKey = clientKeyFrom(new Headers({ 'x-real-ip': `203.0.113.${i}`, 'x-forwarded-for': `198.51.100.${i}` }), false)
      if ((await handleTokenRequest(req(refresh, { clientKey }), d)).status === 200) ok++
    }
    expect(ok).toBe(10)
  })

  it('keys an IPv6 address by its /64 network', () => {
    const k = rateKeyForAddress
    expect(k('2001:db8:1:2::a')).toBe('2001:db8:1:2::/64')
    expect(k('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64')
    expect(k('2001:0DB8:0001:0002:0000:0000:0000:0001')).toBe('2001:db8:1:2::/64')
    expect(k('[2001:db8:1:2::1]')).toBe('2001:db8:1:2::/64')
    expect(k('fe80::1%en0')).toBe('fe80:0:0:0::/64')
    expect(k('2001:db8:1:3::a')).toBe('2001:db8:1:3::/64')
    expect(k('::1')).toBe('0:0:0:0::/64')
    expect(k('2001:db8::')).toBe('2001:db8:0:0::/64')
    // IPv4-mapped addresses count as their IPv4 address.
    expect(k('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(k('::ffff:cb00:7107')).toBe('203.0.113.7')
    expect(k('203.0.113.7')).toBe('203.0.113.7')
    // Not addresses: one shared key, never the raw text.
    expect(k('2001:db8::1::2')).toBe('invalid')
    expect(k('2001:db8:zz::1')).toBe('invalid')
    expect(k('1:2:3:4:5:6:7:8:9')).toBe('invalid')
  })

  it('limits a whole IPv6 /64 together, but not the next /64', async () => {
    const { d } = deps()
    const on = (ip: string) => clientKeyFrom(new Headers({ 'x-real-ip': ip }), true)
    for (let i = 0; i < 10; i++) expect((await handleTokenRequest(req(refresh, { clientKey: on(`2001:db8:1:2::${(i + 1).toString(16)}`) }), d)).status).toBe(200)
    expect((await handleTokenRequest(req(refresh, { clientKey: on('2001:db8:1:2:abcd:ef01:2345:6789') }), d)).status).toBe(429)
    expect((await handleTokenRequest(req(refresh, { clientKey: on('2001:db8:1:3::1') }), d)).status).toBe(200)
  })
})

describe('B7: no secrets in logs', () => {
  it('logs one line per request with only the allowed fields', async () => {
    const { d, logs } = deps()
    await handleTokenRequest(req(exchange), d)
    expect(logs).toHaveLength(1)
    expect(Object.keys(logs[0]).sort()).toEqual(['event', 'grant', 'key', 'ms', 'outcome', 'scope', 'status', 'upstreamStatus'])
    expect(logs[0]).toMatchObject({ event: 'kroger_token', grant: 'authorization_code', outcome: 'ok', status: 200, upstreamStatus: 200, key: 'ip', scope: 'checked' })
  })

  it("logs only whether the rate limit key was the caller's own address or a shared key, never the key", async () => {
    const h = (o: Record<string, string>) => new Headers(o)
    const cases: Array<[string, 'ip' | 'shared']> = [
      [clientKeyFrom(h({ 'x-real-ip': '203.0.113.7' }), true), 'ip'],
      [clientKeyFrom(h({ 'x-real-ip': '2001:db8:1:2::a' }), true), 'ip'],
      [clientKeyFrom(h({}), true), 'shared'],
      [clientKeyFrom(h({ 'x-real-ip': '2001:db8::1::2' }), true), 'shared'],
      [clientKeyFrom(h({ 'x-real-ip': '203.0.113.7' }), false), 'shared'],
    ]
    for (const [clientKey, kind] of cases) {
      expect(keyKind(clientKey)).toBe(kind)
      const { d, logs } = deps()
      await handleTokenRequest(req('{nope', { clientKey }), d)
      expect(logs[0].key).toBe(kind)
      expect(JSON.stringify(logs[0])).not.toContain('203.0.113.7')
      expect(JSON.stringify(logs[0])).not.toContain('2001:db8')
    }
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
