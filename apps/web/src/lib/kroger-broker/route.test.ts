import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ROUTE_FILE = join(import.meta.dirname, '../../app/api/grocery/kroger/token/route.ts')

vi.mock('@/lib/supabase/middleware', () => ({ updateSession: vi.fn() }))

/** The middleware matchers, compiled by Next.js's own matcher compiler, as Next applies them. */
async function matchers(): Promise<RegExp[]> {
  const { config } = await import('@/middleware')
  const { getMiddlewareMatchers } = (await import('next/dist/build/analysis/get-page-static-info')) as unknown as {
    getMiddlewareMatchers: (m: unknown, c: object) => Array<{ regexp: string }>
  }
  return getMiddlewareMatchers(config.matcher, {}).map((m) => new RegExp(m.regexp))
}

describe('B8: the token route is outside the session middleware', () => {
  it('is not matched by the middleware, while ordinary routes still are', async () => {
    const res = await matchers()
    expect(res.length).toBeGreaterThan(0)
    const matched = (path: string) => res.some((re) => re.test(path))
    expect(matched('/api/grocery/kroger/token')).toBe(false)
    expect(matched('/api/grocery/kroger/token/')).toBe(false)
    expect(matched('/api/grocery/kroger/connect')).toBe(true)
    expect(matched('/api/grocery/kroger/tokens')).toBe(true)
    expect(matched('/api/grocery/kroger/token/x')).toBe(true)
    expect(matched('/dashboard')).toBe(true)
    expect(matched('/')).toBe(true)
  })

  it('imports nothing from Supabase', () => {
    const text = readFileSync(ROUTE_FILE, 'utf8')
    expect(text).not.toMatch(/supabase/i)
    expect(readFileSync(join(import.meta.dirname, 'broker.ts'), 'utf8')).not.toMatch(/supabase/i)
    expect(readFileSync(join(import.meta.dirname, 'server.ts'), 'utf8')).not.toMatch(/supabase/i)
  })
})

describe('the Next.js route', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  async function load() {
    vi.resetModules()
    return import('@/app/api/grocery/kroger/token/route')
  }

  it('trades a code through the fixed Kroger address, reading the secret from the environment', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'at-route', refresh_token: 'rt-route', expires_in: 1800, scope: 'product.compact cart.basic:write' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await load()
    const res = await POST(
      new Request('https://example.test/api/grocery/kroger/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.50', 'x-forwarded-proto': 'https' },
        body: JSON.stringify({ grant_type: 'authorization_code', code: 'routecode1234', code_verifier: 'v'.repeat(43) }),
      })
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(await res.json()).toEqual({ access_token: 'at-route', refresh_token: 'rt-route', expires_in: 1800, scope: 'product.compact cart.basic:write' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(init.redirect).toBe('manual')
  })

  it('refuses an oversized body before reading all of it', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await load()
    const res = await POST(
      new Request('https://example.test/api/grocery/kroger/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.51' },
        body: 'x'.repeat(10_000),
      })
    )
    expect(res.status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a declared content-length over the limit without reading the body at all', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    let pulled = 0
    // A small, valid body: only the declared length can make this a 413.
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++
        c.enqueue(new TextEncoder().encode(JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'refreshroute1' })))
        c.close()
      },
    })
    const fake = {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', 'content-length': '4097' }),
      body,
    } as unknown as Request
    const { POST } = await load()
    const res = await POST(fake)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'too_large' })
    // The stream may be primed once when it is created; nothing reads it after that.
    expect(pulled).toBeLessThanOrEqual(1)
    expect(body.locked).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads a body whose declared length is at the limit', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'at-route', scope: 'product.compact' }), { status: 200 })))
    const text = JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'refreshroute1' })
    const fake = {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', 'content-length': '4096' }),
      body: new Blob([text]).stream(),
    } as unknown as Request
    const { POST } = await load()
    expect((await POST(fake)).status).toBe(200)
  })

  it('sets maxDuration to cover the body deadline and the longest upstream wait', async () => {
    const route = await load()
    const { BODY_READ_DEADLINE_MS } = await import('./server')
    const { UPSTREAM_TIMEOUT_MS } = await import('./broker')
    expect(route.maxDuration).toBe(30)
    expect(BODY_READ_DEADLINE_MS + Math.max(...Object.values(UPSTREAM_TIMEOUT_MS))).toBeLessThan(route.maxDuration * 1000)
  })

  it('answers 405 to GET and OPTIONS with no CORS headers', async () => {
    const { GET, OPTIONS } = await load()
    for (const handler of [GET, OPTIONS]) {
      const res = await handler()
      expect(res.status).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    }
  })

  it("is a 503 when only the web app's Kroger credentials are set, and never uses them", async () => {
    vi.stubEnv('KROGER_CLIENT_ID', 'web-app-client-id')
    vi.stubEnv('KROGER_CLIENT_SECRET', 'web-app-client-secret')
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', '')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await load()
    for (const body of [
      { grant_type: 'refresh_token', refresh_token: 'refreshroute1' },
      { grant_type: 'authorization_code', code: 'routecode1234', code_verifier: 'v'.repeat(43) },
    ]) {
      const res = await POST(
        new Request('https://example.test/api/grocery/kroger/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      )
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'not_configured' })
    }
    expect(fetchMock).not.toHaveBeenCalled()
    const server = readFileSync(join(import.meta.dirname, 'server.ts'), 'utf8')
    expect(server).not.toMatch(/process\.env\.KROGER_CLIENT_(ID|SECRET)\b/)
  })

  it('is a 503 when the environment has no Kroger credentials', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', '')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await load()
    const res = await POST(
      new Request('https://example.test/api/grocery/kroger/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.52' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'refreshroute1' }),
      })
    )
    expect(res.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keys the rate limit by x-real-ip only on Vercel', async () => {
    vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 400 })))
    const post = (POST: (r: Request) => Promise<Response>, ip: string) =>
      POST(
        new Request('https://example.test/api/grocery/kroger/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-real-ip': ip },
          body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'refreshroute1' }),
        })
      )
    // Off Vercel: a new spoofed address per request does not help.
    vi.stubEnv('VERCEL', '')
    let mod = await load()
    const off: number[] = []
    for (let i = 0; i < 11; i++) off.push((await post(mod.POST, `203.0.113.${i}`)).status)
    expect(off.filter((s) => s === 429)).toHaveLength(1)
    // On Vercel (Production): each address has its own limit.
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('VERCEL_ENV', 'production')
    mod = await load()
    const on: number[] = []
    for (let i = 0; i < 11; i++) on.push((await post(mod.POST, `203.0.113.${i}`)).status)
    expect(on).not.toContain(429)
  })

  describe('off on a Vercel deployment that is not Production', () => {
    const body = { grant_type: 'refresh_token', refresh_token: 'refreshroute1' }
    const post = (POST: (r: Request) => Promise<Response>) =>
      POST(
        new Request('https://example.test/api/grocery/kroger/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.60' },
          body: JSON.stringify(body),
        })
      )
    const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ access_token: 'at-route', scope: 'product.compact' }), { status: 200 }))

    it.each([
      ['Preview', '1', 'preview'],
      ['Development', '1', 'development'],
      ['VERCEL_ENV unset', '1', undefined],
      ['VERCEL_ENV empty', '1', ''],
      ['VERCEL_ENV whitespace', '1', '   '],
      ['VERCEL with whitespace, Preview', ' 1 ', 'preview'],
      ['a production look-alike', '1', 'production-preview'],
    ])('answers 503 and contacts nobody: %s', async (_name, vercel, vercelEnv) => {
      vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
      vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
      vi.stubEnv('VERCEL', vercel)
      vi.stubEnv('VERCEL_ENV', vercelEnv)
      const fetchMock = okFetch()
      vi.stubGlobal('fetch', fetchMock)
      const { POST } = await load()
      const res = await post(POST)
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'not_configured' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it.each([
      ['Vercel Production', '1', 'production'],
      ['Vercel Production with whitespace', ' 1 ', ' production '],
      ['self-hosted (no VERCEL), whatever VERCEL_ENV says', undefined, 'preview'],
      ['self-hosted with an empty VERCEL', '   ', undefined],
    ])('works on %s', async (_name, vercel, vercelEnv) => {
      vi.stubEnv('KROGER_BROKER_CLIENT_ID', 'route-test-id')
      vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret')
      vi.stubEnv('VERCEL', vercel)
      vi.stubEnv('VERCEL_ENV', vercelEnv)
      const fetchMock = okFetch()
      vi.stubGlobal('fetch', fetchMock)
      const { POST } = await load()
      expect((await post(POST)).status).toBe(200)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('treats whitespace-only credentials as unset, and sends trimmed ones', async () => {
      vi.stubEnv('VERCEL', undefined)
      vi.stubEnv('KROGER_BROKER_CLIENT_ID', '   ')
      vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', ' \n ')
      let fetchMock = okFetch()
      vi.stubGlobal('fetch', fetchMock)
      let mod = await load()
      expect((await post(mod.POST)).status).toBe(503)
      expect(fetchMock).not.toHaveBeenCalled()
      vi.stubEnv('KROGER_BROKER_CLIENT_ID', ' route-test-id ')
      vi.stubEnv('KROGER_BROKER_CLIENT_SECRET', 'route-test-secret\n')
      fetchMock = okFetch()
      vi.stubGlobal('fetch', fetchMock)
      mod = await load()
      expect((await post(mod.POST)).status).toBe(200)
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('route-test-id:route-test-secret').toString('base64')}`)
    })
  })
})
