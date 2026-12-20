import { describe, expect, it } from 'vitest'
import { FEED_MAX_BYTES, FEED_MAX_REDIRECTS, FEED_TIMEOUT_MS, fetchFeed } from './fetch-feed'
import { fakeFetch, type FakeReply } from './testing/fake-fetch'

const URL_OK = 'https://example.com/private/SECRETTOKEN/basic.ics'
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
const ok = (extra: Partial<FakeReply> = {}): FakeReply => ({ status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8' }, body: ICS, ...extra })
const redirect = (to: string, status = 302): FakeReply => ({ status, headers: { location: to } })
const run = (replies: FakeReply[], opts: Partial<Parameters<typeof fetchFeed>[1]> = {}, url = URL_OK) => {
  const f = fakeFetch(replies)
  return fetchFeed(url, { fetchImpl: f.fetchImpl, userAgent: 'OpenSlate/1 (test)', ...opts }).then((result) => ({ result, calls: f.calls }))
}

describe('R2 limits', () => {
  it('the constants are the spec values', () => {
    expect(FEED_TIMEOUT_MS).toBe(15_000)
    expect(FEED_MAX_REDIRECTS).toBe(5)
    expect(FEED_MAX_BYTES).toBe(5 * 1024 * 1024)
  })
})

describe('R2 a plain successful download', () => {
  it('returns the text, ETag and Last-Modified', async () => {
    const { result, calls } = await run([ok({ headers: { 'content-type': 'text/calendar', etag: '"abc"', 'last-modified': 'Wed, 02 Dec 2026 10:00:00 GMT' } })])
    expect(result).toEqual({ ok: true, notModified: false, text: ICS, etag: '"abc"', lastModified: 'Wed, 02 Dec 2026 10:00:00 GMT' })
    expect(calls).toHaveLength(1)
  })

  it('sends a plain GET with no cookies, no credentials and no conditional headers when there is no cache', async () => {
    const { calls } = await run([ok()])
    const init = calls[0].init
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })
    expect(init).not.toHaveProperty('cache')
    expect(Object.keys(init.headers).map((h) => h.toLowerCase()).sort()).toEqual(['accept', 'cache-control', 'user-agent'])
    expect(init.headers['Cache-Control']).toBe('no-store')
    expect(init.headers['User-Agent']).toBe('OpenSlate/1 (test)')
  })

  it('strips a byte order mark and decodes UTF-8', async () => {
    const text = '\uFEFFBEGIN:VCALENDAR\r\nSUMMARY:Café ☕\r\nEND:VCALENDAR\r\n'
    const { result } = await run([ok({ body: new TextEncoder().encode(text) })])
    expect(result).toMatchObject({ ok: true, text: text.slice(1) })
  })

  it('F14 reads a calendar as UTF-8 and ignores a charset named inside the body', async () => {
    const text = 'BEGIN:VCALENDAR\r\nCOMMENT:charset=iso-8859-1\r\nSUMMARY:Café ☕\r\nEND:VCALENDAR\r\n'
    for (const headers of [{ 'content-type': 'text/calendar' } as Record<string, string>, {} as Record<string, string>]) {
      const { result } = await run([{ status: 200, headers, body: new TextEncoder().encode(text) }])
      expect(result).toMatchObject({ ok: true, text })
    }
  })

  it('F14 still honours a charset the HTTP header names', async () => {
    const latin1 = Uint8Array.from([...'BEGIN:VCALENDAR\r\nSUMMARY:Caf'].map((c) => c.charCodeAt(0)).concat(0xe9, ...[...'\r\nEND:VCALENDAR\r\n'].map((c) => c.charCodeAt(0))))
    const { result } = await run([ok({ headers: { 'content-type': 'text/calendar; charset=iso-8859-1' }, body: latin1 })])
    expect(result).toMatchObject({ ok: true, text: 'BEGIN:VCALENDAR\r\nSUMMARY:Café\r\nEND:VCALENDAR\r\n' })
  })

  it('accepts a webcal address', async () => {
    const { calls } = await run([ok()], {}, 'webcal://example.com/c.ics')
    expect(calls[0].url).toBe('https://example.com/c.ics')
  })
})

describe('R2.6 conditional GET', () => {
  const cache = { etag: '"abc"', lastModified: 'Wed, 02 Dec 2026 10:00:00 GMT' }

  it('sends If-None-Match and If-Modified-Since when a cache exists', async () => {
    const { calls } = await run([ok()], { cache })
    expect(calls[0].init.headers['If-None-Match']).toBe('"abc"')
    expect(calls[0].init.headers['If-Modified-Since']).toBe(cache.lastModified)
  })

  it('sends only the validators it has', async () => {
    const { calls } = await run([ok()], { cache: { etag: null, lastModified: cache.lastModified } })
    expect(calls[0].init.headers['If-None-Match']).toBeUndefined()
    expect(calls[0].init.headers['If-Modified-Since']).toBe(cache.lastModified)
  })

  it('sends nothing without a cache, whatever validators were stored (a restored backup)', async () => {
    const { calls } = await run([ok()], { cache: null })
    expect(calls[0].init.headers['If-None-Match']).toBeUndefined()
    expect(calls[0].init.headers['If-Modified-Since']).toBeUndefined()
  })

  it('a 304 is a success that keeps the cached copy', async () => {
    const { result } = await run([{ status: 304 }], { cache })
    expect(result).toEqual({ ok: true, notModified: true })
  })

  it('a 200 replaces the copy and the validators', async () => {
    const { result } = await run([ok({ headers: { 'content-type': 'text/calendar', etag: '"new"' } })], { cache })
    expect(result).toMatchObject({ ok: true, notModified: false, etag: '"new"', lastModified: null })
  })
})

describe('R2.1 / R2.2 address policy at every hop', () => {
  it.each([
    ['http', 'http://example.com/c.ics'],
    ['an ip address', 'https://10.0.0.5/c.ics'],
    ['localhost', 'https://localhost/c.ics'],
    ['a credential', 'https://u:p@example.com/c.ics'],
    ['another port', 'https://example.com:8443/c.ics'],
  ])('refuses %s as the first address without a request', async (_l, url) => {
    const { result, calls } = await run([ok()], {}, url)
    expect(result).toMatchObject({ ok: false, code: 'bad_url' })
    expect(calls).toHaveLength(0)
  })

  it('follows a redirect to another https host and checks the new address', async () => {
    const { result, calls } = await run([redirect('https://other.example.org/real.ics', 301), ok()])
    expect(result).toMatchObject({ ok: true })
    expect(calls.map((c) => c.url)).toEqual([URL_OK, 'https://other.example.org/real.ics'])
  })

  it('resolves a relative redirect', async () => {
    const { calls } = await run([redirect('/elsewhere/c.ics'), ok()])
    expect(calls[1].url).toBe('https://example.com/elsewhere/c.ics')
  })

  it.each([
    ['https to http', 'http://example.com/c.ics'],
    ['to an ip address', 'https://192.168.0.9/c.ics'],
    ['to localhost', 'https://localhost/c.ics'],
    ['to another port', 'https://example.com:444/c.ics'],
  ])('refuses a redirect %s and never requests it', async (_l, target) => {
    const { result, calls } = await run([redirect(target), ok()])
    expect(result).toMatchObject({ ok: false, code: 'bad_url' })
    expect(calls).toHaveLength(1)
  })

  it('allows five redirects and fails on the sixth', async () => {
    const hops = (n: number) => [...Array.from({ length: n }, (_, i) => redirect(`https://example.com/hop${i + 1}.ics`)), ok()]
    expect((await run(hops(5))).result).toMatchObject({ ok: true })
    const six = await run(hops(6))
    expect(six.result).toMatchObject({ ok: false, code: 'too_many_redirects' })
    expect(six.calls).toHaveLength(6)
  })

  it('a redirect with no Location fails', async () => {
    expect((await run([{ status: 302 }])).result).toMatchObject({ ok: false })
  })

  it('does not send the address of an earlier hop as validators or headers', async () => {
    const { calls } = await run([redirect('https://other.example.org/real.ics'), ok()])
    expect(Object.keys(calls[1].init.headers).map((h) => h.toLowerCase()).sort()).toEqual(['accept', 'cache-control', 'user-agent'])
  })
})

describe('R2.3 timeout and cancel', () => {
  it('times out when the server never answers', async () => {
    const { result } = await run([{ hang: true }], { timeoutMs: 30 })
    expect(result).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('the timeout covers a body that stalls', async () => {
    const f = fakeFetch([ok()])
    const stalled: typeof f.fetchImpl = async (url, init) => {
      const r = await f.fetchImpl(url, init)
      return { ...r, body: { getReader: () => ({ read: () => new Promise(() => undefined), cancel: async () => undefined }) } }
    }
    const result = await fetchFeed(URL_OK, { fetchImpl: stalled, userAgent: 'x', timeoutMs: 30 })
    expect(result).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('stops when the caller cancels, and does not start if already cancelled', async () => {
    const c = new AbortController()
    const pending = run([{ hang: true }], { signal: c.signal, timeoutMs: 5000 })
    setTimeout(() => c.abort(), 10)
    expect((await pending).result).toMatchObject({ ok: false, code: 'cancelled' })
    const done = new AbortController()
    done.abort()
    const { result, calls } = await run([ok()], { signal: done.signal })
    expect(result).toMatchObject({ ok: false, code: 'cancelled' })
    expect(calls).toHaveLength(0)
  })
})

describe('R2.4 size cap', () => {
  it('stops reading a stream that grows past the cap', async () => {
    const chunk = 'x'.repeat(40)
    const f = fakeFetch([ok({ body: Array.from({ length: 50 }, () => chunk) })])
    const result = await fetchFeed(URL_OK, { fetchImpl: f.fetchImpl, userAgent: 'x', maxBytes: 100 })
    expect(result).toMatchObject({ ok: false, code: 'too_large' })
    expect(f.calls[0].chunksRead).toBeLessThan(10)
  })

  it('refuses a declared Content-Length over the cap before reading', async () => {
    const f = fakeFetch([ok({ headers: { 'content-type': 'text/calendar', 'content-length': '999999999' } })])
    const result = await fetchFeed(URL_OK, { fetchImpl: f.fetchImpl, userAgent: 'x' })
    expect(result).toMatchObject({ ok: false, code: 'too_large' })
    expect(f.calls[0].chunksRead).toBe(0)
  })

  it('accepts a body exactly at the cap', async () => {
    const body = `BEGIN:VCALENDAR\r\n${'x'.repeat(100 - 17)}`
    expect(body.length).toBe(100)
    const f = fakeFetch([ok({ body })])
    expect(await fetchFeed(URL_OK, { fetchImpl: f.fetchImpl, userAgent: 'x', maxBytes: 100 })).toMatchObject({ ok: true })
  })
})

describe('R2.5 what counts as a calendar', () => {
  it.each(['text/calendar', 'text/calendar; charset=UTF-8', 'application/ics', 'text/x-vcalendar', 'text/plain', 'text/plain; charset=utf-8', 'application/octet-stream'])('accepts %s with a calendar body', async (type) => {
    expect((await run([ok({ headers: { 'content-type': type } })])).result).toMatchObject({ ok: true })
  })

  it('accepts a response with no content type and a calendar body', async () => {
    expect((await run([{ status: 200, body: ICS }])).result).toMatchObject({ ok: true })
  })

  it('refuses a web page with the clear message', async () => {
    const { result } = await run([ok({ headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<html>Sign in</html>' })])
    expect(result).toEqual({ ok: false, code: 'not_a_feed', message: 'that address is a web page, not a calendar feed' })
  })

  it.each(['application/json', 'image/png', 'application/pdf'])('refuses %s', async (type) => {
    expect((await run([ok({ headers: { 'content-type': type } })])).result).toMatchObject({ ok: false, code: 'not_a_feed' })
  })

  it('refuses a calendar-looking type whose body is not a calendar', async () => {
    expect((await run([ok({ body: 'Hello, this is not a calendar' })])).result).toMatchObject({ ok: false, code: 'not_a_feed' })
    expect((await run([ok({ headers: { 'content-type': 'text/plain' }, body: '<html></html>' })])).result).toMatchObject({ ok: false, code: 'not_a_feed' })
  })

  it('accepts a body that starts with a byte order mark or blank lines', async () => {
    expect((await run([ok({ body: `\uFEFF\r\n${ICS}` })])).result).toMatchObject({ ok: true })
  })
})

describe('R2.7 failures read in plain words', () => {
  it.each([
    [401, 'forbidden'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [410, 'not_found'],
    [429, 'rate_limited'],
    [500, 'server_error'],
    [503, 'server_error'],
  ])('HTTP %i is %s', async (status, code) => {
    const { result } = await run([{ status }])
    expect(result).toMatchObject({ ok: false, code })
    expect((result as { message: string }).message).toMatch(/^[a-z]/) // a reason that follows "Couldn't update:"
  })

  it('a network error is offline', async () => {
    const { result } = await run([{ throws: new TypeError('Network request failed') }])
    expect(result).toEqual({ ok: false, code: 'offline', message: 'you appear to be offline, or the server could not be reached' })
  })
})

describe('R2.8 / R8.2 no address in any result', () => {
  const scenarios: [string, FakeReply[], Partial<Parameters<typeof fetchFeed>[1]>][] = [
    ['ok', [ok()], {}],
    ['not found', [{ status: 404 }], {}],
    ['server error', [{ status: 500 }], {}],
    ['html', [ok({ headers: { 'content-type': 'text/html' } })], {}],
    ['offline', [{ throws: new Error(`failed to fetch ${URL_OK}`) }], {}],
    ['timeout', [{ hang: true }], { timeoutMs: 20 }],
    ['redirect to http', [redirect(`http://example.com/private/SECRETTOKEN/basic.ics`)], {}],
    ['too large', [ok({ headers: { 'content-type': 'text/calendar', 'content-length': '999999999' } })], {}],
    ['not a calendar', [ok({ body: 'nope' })], {}],
    ['too many redirects', Array.from({ length: 8 }, () => redirect(`https://example.com/private/SECRETTOKEN/next.ics`)), {}],
  ]
  it.each(scenarios)('%s', async (_l, replies, opts) => {
    const { result } = await run(replies, opts)
    const text = JSON.stringify(result)
    expect(text).not.toContain('SECRETTOKEN')
    expect(text).not.toContain('/private/')
  })

  it('a bad first address is not echoed either', async () => {
    const { result } = await run([ok()], {}, 'http://example.com/private/SECRETTOKEN/basic.ics')
    expect(JSON.stringify(result)).not.toContain('SECRETTOKEN')
  })
})
