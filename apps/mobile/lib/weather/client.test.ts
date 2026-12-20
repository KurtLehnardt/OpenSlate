import { describe, expect, it } from 'vitest'
import { fakeFetch, type FakeReply } from '../external-calendar/ics/testing/fake-fetch'
import { WEATHER_MAX_BYTES, WEATHER_TIMEOUT_MS, createJsonGetter, createWeatherClient, isAllowedUrl } from './client'
import { FORECAST_FIXTURE, GEOCODING_FIXTURE } from './testing/fixtures'

const json = (body: unknown, extra: Partial<FakeReply> = {}): FakeReply => ({ status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), ...extra })
const PLACE = { lat: 39.74, lon: -104.98 }
const make = (replies: FakeReply[]) => {
  const f = fakeFetch(replies)
  return { ...f, client: createWeatherClient({ fetchImpl: f.fetchImpl, userAgent: 'OpenSlate/1 (test)' }) }
}

describe('R9 limits', () => {
  it('uses the spec values', () => {
    expect(WEATHER_TIMEOUT_MS).toBe(15_000)
    expect(WEATHER_MAX_BYTES).toBe(256 * 1024)
  })
})

/** The address the client requested for a forecast. */
async function forecastUrl(place: { lat: number; lon: number }, unit: 'f' | 'c'): Promise<string> {
  const { client, calls } = make([json(FORECAST_FIXTURE)])
  await client.getForecast(place, unit)
  return calls[0].url
}
const buildForecastUrl = forecastUrl
/** The address the client requested for a search. */
async function searchUrl(q: string): Promise<string> {
  const { client, calls } = make([json(GEOCODING_FIXTURE)])
  await client.searchPlaces(q)
  return calls[0].url
}

describe('R8 the requests', () => {
  it('builds the forecast address with only the rounded place and fixed parameters', async () => {
    const u = new URL(await buildForecastUrl(PLACE, 'f'))
    expect(u.origin).toBe('https://api.open-meteo.com')
    expect(u.pathname).toBe('/v1/forecast')
    expect(Object.fromEntries(u.searchParams)).toEqual({
      latitude: '39.74',
      longitude: '-104.98',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min',
      temperature_unit: 'fahrenheit',
      timezone: 'auto',
      forecast_days: '7',
    })
  })

  it('asks for Celsius', async () => {
    expect(new URL(await buildForecastUrl(PLACE, 'c')).searchParams.get('temperature_unit')).toBe('celsius')
  })

  it('rounds coordinates again, so more precision can never leave the device', async () => {
    const u = new URL(await buildForecastUrl({ lat: 39.739151234, lon: -104.984712345 }, 'c'))
    expect(u.searchParams.get('latitude')).toBe('39.74')
    expect(u.searchParams.get('longitude')).toBe('-104.98')
  })

  it('builds the search address with the typed text encoded', async () => {
    const u = new URL(await searchUrl('  São Paulo & co#1 '))
    expect(u.origin).toBe('https://geocoding-api.open-meteo.com')
    expect(u.pathname).toBe('/v1/search')
    expect(u.searchParams.get('name')).toBe('São Paulo & co#1')
    expect(u.searchParams.get('count')).toBe('10')
    expect(u.searchParams.get('format')).toBe('json')
    expect(u.hash).toBe('')
    expect([...u.searchParams.keys()].sort()).toEqual(['count', 'format', 'language', 'name'])
  })
})

describe('forecast', () => {
  it('returns the parsed days and sends a plain GET with no credentials', async () => {
    const { client, calls } = make([json(FORECAST_FIXTURE)])
    const r = await client.getForecast(PLACE, 'f')
    expect(r.ok && r.days).toHaveLength(7)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(await forecastUrl(PLACE, 'f'))
    expect(calls[0].init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })
    expect(Object.keys(calls[0].init.headers).map((h) => h.toLowerCase()).sort()).toEqual(['accept', 'cache-control', 'user-agent'])
    expect(calls[0].init.headers['Cache-Control']).toBe('no-store')
  })

  it('refuses a place with a bad coordinate without a request', async () => {
    const { client, calls } = make([json(FORECAST_FIXTURE)])
    const r = await client.getForecast({ lat: 100, lon: 0 }, 'f')
    expect(r).toMatchObject({ ok: false, code: 'bad_request' })
    expect(calls).toHaveLength(0)
  })

  it.each([
    [{ status: 429 }, 'rate_limited'],
    [{ status: 400 }, 'bad_request'],
    [{ status: 404 }, 'server_error'],
    [{ status: 500 }, 'server_error'],
    [{ status: 503 }, 'server_error'],
    [{ status: 301, headers: { location: 'https://evil.example/x' } }, 'refused'],
    [{ status: 302, headers: { location: 'http://api.open-meteo.com/' } }, 'refused'],
    [{ status: 204 }, 'bad_response'],
    [{ throws: new Error('boom') }, 'offline'],
  ] as [FakeReply, string][])('maps %o to %s', async (reply, code) => {
    const { client, calls } = make([reply])
    const r = await client.getForecast(PLACE, 'f')
    expect(r).toMatchObject({ ok: false, code })
    expect(calls).toHaveLength(1)
  })

  it('does not follow a redirect', async () => {
    const { client, calls } = make([{ status: 302, headers: { location: 'https://evil.example/' } }, json(FORECAST_FIXTURE)])
    await client.getForecast(PLACE, 'f')
    expect(calls).toHaveLength(1)
  })

  it('sends Cache-Control: no-store on the search too, so iOS has no reason to keep the answer', async () => {
    const { client, calls } = make([json(GEOCODING_FIXTURE)])
    await client.searchPlaces('Denver')
    expect(calls[0].init.headers['Cache-Control']).toBe('no-store')
  })

  it('requires a JSON content type: an answer with none is refused', async () => {
    const { client } = make([{ status: 200, body: JSON.stringify(FORECAST_FIXTURE) }])
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('refuses a web page or other content type', async () => {
    const { client } = make([{ status: 200, headers: { 'content-type': 'text/html' }, body: '<html></html>' }])
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('refuses a body that is not JSON, or JSON that is not a forecast', async () => {
    expect(await make([{ status: 200, headers: { 'content-type': 'application/json' }, body: 'nope' }]).client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'bad_response' })
    expect(await make([json({ hello: 1 })]).client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('stops reading at the size cap', async () => {
    const big = 'x'.repeat(WEATHER_MAX_BYTES + 10)
    const { client } = make([{ status: 200, headers: { 'content-type': 'application/json' }, body: big }])
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'too_large' })
  })

  it('refuses a declared length over the cap before reading', async () => {
    const { client, calls } = make([{ status: 200, headers: { 'content-type': 'application/json', 'content-length': String(WEATHER_MAX_BYTES + 1) }, body: '{}' }])
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'too_large' })
    expect(calls[0].chunksRead).toBe(0)
  })

  it('times out when the server never answers', async () => {
    const f = fakeFetch([{ hang: true }])
    const client = createWeatherClient({ fetchImpl: f.fetchImpl, userAgent: 'x', timeoutMs: 20 })
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('stops when the caller cancels, and reports it as cancelled, not as a failure', async () => {
    const f = fakeFetch([{ hang: true }])
    const client = createWeatherClient({ fetchImpl: f.fetchImpl, userAgent: 'x' })
    const abort = new AbortController()
    const p = client.getForecast(PLACE, 'f', { signal: abort.signal })
    abort.abort()
    expect(await p).toMatchObject({ ok: false, code: 'cancelled' })
    const already = new AbortController()
    already.abort()
    expect(await client.getForecast(PLACE, 'f', { signal: already.signal })).toMatchObject({ ok: false, code: 'cancelled' })
    expect(f.calls).toHaveLength(1)
  })

  it('times out when the body stalls after the headers', async () => {
    const f = fakeFetch([{ status: 200, headers: { 'content-type': 'application/json' }, body: '{"a":', stall: true }])
    const client = createWeatherClient({ fetchImpl: f.fetchImpl, userAgent: 'x', timeoutMs: 30 })
    expect(await client.getForecast(PLACE, 'f')).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('never puts the address, the coordinates or the response in an error message', async () => {
    for (const reply of [{ status: 500, body: 'secret-body-39.74' }, { throws: new Error('https://api.open-meteo.com/v1/forecast?latitude=39.74') }, json({ bad: 1 })] as FakeReply[]) {
      const r = await make([reply]).client.getForecast(PLACE, 'f')
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.message).not.toMatch(/39\.74|open-meteo|secret|https?:/i)
        expect(r.message.length).toBeGreaterThan(5)
      }
    }
  })
})

describe('the refusal path', () => {
  it.each([
    'http://api.open-meteo.com/v1/forecast',
    'https://evil.example/v1/forecast',
    'https://api.open-meteo.com.evil.example/v1/forecast',
    'https://api.open-meteo.com@evil.example/v1/forecast',
    'https://api.open-meteo.com:8443/v1/forecast',
    'https://api.open-meteo.com',
    'https://api.open-meteo.com/v1/forecast#x',
    'https://api.open-meteo.com/v1/a b',
    '',
  ])('isAllowedUrl refuses %j', (u) => {
    expect(isAllowedUrl(u)).toBe(false)
  })

  it('isAllowedUrl allows the two hosts over https', () => {
    expect(isAllowedUrl('https://api.open-meteo.com/v1/forecast?x=1')).toBe(true)
    expect(isAllowedUrl('https://geocoding-api.open-meteo.com/v1/search?name=a')).toBe(true)
  })

  it.each(['http://api.open-meteo.com/v1/forecast', 'https://evil.example/x'])('the getter sends no request for %s', async (u) => {
    const f = fakeFetch([json(FORECAST_FIXTURE)])
    const get = createJsonGetter({ fetchImpl: f.fetchImpl, userAgent: 'x' })
    expect(await get(u)).toMatchObject({ ok: false, code: 'refused' })
    expect(f.calls).toHaveLength(0)
  })
})

describe('R3 and R5 place search', () => {
  it('answers bad_query, not a throw, for a lone surrogate', async () => {
    const { client, calls } = make([json(GEOCODING_FIXTURE)])
    expect(await client.searchPlaces('ab\ud800')).toMatchObject({ ok: false, code: 'bad_query' })
    expect(calls).toHaveLength(0)
  })

  it('returns places', async () => {
    const { client, calls } = make([json(GEOCODING_FIXTURE)])
    const r = await client.searchPlaces('Denver')
    expect(r.ok && r.places).toHaveLength(3)
    expect(calls[0].url).toBe(await searchUrl('Denver'))
  })

  it('returns an empty list for a place that does not exist', async () => {
    const { client } = make([json({ generationtime_ms: 0.3 })])
    expect(await client.searchPlaces('Zzzzzz')).toEqual({ ok: true, places: [] })
  })

  it.each(['', ' ', 'a', ' a ', 'x'.repeat(101)])('does not search for %j', async (q) => {
    const { client, calls } = make([json(GEOCODING_FIXTURE)])
    expect(await client.searchPlaces(q)).toMatchObject({ ok: false, code: 'bad_query' })
    expect(calls).toHaveLength(0)
  })

  it('shares the same failure handling', async () => {
    expect(await make([{ status: 429 }]).client.searchPlaces('Denver')).toMatchObject({ ok: false, code: 'rate_limited' })
    expect(await make([{ throws: new Error('x') }]).client.searchPlaces('Denver')).toMatchObject({ ok: false, code: 'offline' })
  })
})
