import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ROUTE_FILE = join(import.meta.dirname, '../../app/api/grocery/kroger/token/route.ts')
const MIDDLEWARE_FILE = join(import.meta.dirname, '../../middleware.ts')

/** The middleware matcher as a regular expression, the way Next.js applies this pattern. */
function matcher(): RegExp {
  const text = readFileSync(MIDDLEWARE_FILE, 'utf8')
  const m = /matcher:\s*\[[\s\S]*?\n\s*'(\/[^']+)'/.exec(text)
  if (!m) throw new Error('matcher not found')
  return new RegExp(`^${m[1].replace(/\\\\/g, '\\')}$`)
}

describe('B8: the token route is outside the session middleware', () => {
  it('is not matched by the middleware, while ordinary routes still are', () => {
    const re = matcher()
    expect(re.test('/api/grocery/kroger/token')).toBe(false)
    expect(re.test('/api/grocery/kroger/token/')).toBe(false)
    expect(re.test('/api/grocery/kroger/connect')).toBe(true)
    expect(re.test('/api/grocery/kroger/tokens')).toBe(true)
    expect(re.test('/dashboard')).toBe(true)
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
    vi.stubEnv('KROGER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_CLIENT_SECRET', 'route-test-secret')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'at-route', refresh_token: 'rt-route', expires_in: 1800 }), { status: 200 }))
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
    expect(await res.json()).toEqual({ access_token: 'at-route', refresh_token: 'rt-route', expires_in: 1800 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(init.redirect).toBe('manual')
  })

  it('refuses an oversized body before reading all of it', async () => {
    vi.stubEnv('KROGER_CLIENT_ID', 'route-test-id')
    vi.stubEnv('KROGER_CLIENT_SECRET', 'route-test-secret')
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

  it('answers 405 to GET and OPTIONS with no CORS headers', async () => {
    const { GET, OPTIONS } = await load()
    for (const handler of [GET, OPTIONS]) {
      const res = await handler()
      expect(res.status).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    }
  })

  it('is a 503 when the environment has no Kroger credentials', async () => {
    vi.stubEnv('KROGER_CLIENT_ID', '')
    vi.stubEnv('KROGER_CLIENT_SECRET', '')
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
})
