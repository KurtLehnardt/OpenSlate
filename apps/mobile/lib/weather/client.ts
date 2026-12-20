/**
 * The Open-Meteo client: the only file that names the two Open-Meteo API hosts. It needs no account
 * or key. It takes an injected fetch (components/weather/weatherRuntime.ts binds the real one), and
 * reuses the recipe import's streaming body reader.
 *
 * Rules: https only, and only the two hosts below (any other address is refused before a request);
 * redirects are not followed (a redirect is a failure); no cookies or credentials; 15 seconds in
 * total, body included, and the caller can cancel; the body is read as a stream and stops at 256 KB;
 * the answer must be JSON (a content type of application/json is required). What is sent is the
 * rounded coordinates or the typed town and fixed parameters, nothing from the household. Failures
 * are fixed messages that never contain the request, the coordinates or the response.
 *
 * Both requests send `Cache-Control: no-store`. iOS's shared URL cache keeps what a server allows it
 * to keep (the geocoding service answers `Cache-Control: public, max-age=86400`), and expo/fetch does
 * not pass the `cache` option on to iOS, so the header is a request and not a guarantee: iOS may keep
 * a temporary copy if the header is not honoured (docs/specs/weather.md says how that is checked
 * before a release and PRIVACY.md says so).
 *
 * The two address builders are private to this file (lib/no-cloud-code.test.ts flags any other file
 * that names them), so every request goes through `createJsonGetter`, which refuses any address that
 * is not https on one of the two hosts before a request is made.
 */
import { decodeUtf8, readBody, type PageFetch, type PageResponse } from '../recipe-import/fetch-page'
import { parseForecastResponse, parsePlaces, type ForecastDay, type PlaceZone } from './parse'
import { roundCoord, type Place } from './place'
import type { TempUnit } from './units'

const FORECAST_ORIGIN = 'https://api.open-meteo.com'
const GEOCODING_ORIGIN = 'https://geocoding-api.open-meteo.com'
const ALLOWED_ORIGINS: readonly string[] = [FORECAST_ORIGIN, GEOCODING_ORIGIN]

export const WEATHER_TIMEOUT_MS = 15_000
export const WEATHER_MAX_BYTES = 256 * 1024
const FORECAST_DAYS = 7
const SEARCH_COUNT = 10
export const MIN_QUERY_CHARS = 2
export const MAX_QUERY_CHARS = 100

export type WeatherErrorCode = 'offline' | 'timeout' | 'cancelled' | 'rate_limited' | 'server_error' | 'bad_request' | 'bad_response' | 'too_large' | 'refused' | 'bad_query'

export const WEATHER_ERROR_MESSAGES: Record<WeatherErrorCode, string> = {
  offline: 'You appear to be offline, or the weather service could not be reached.',
  timeout: 'The weather service took too long to answer.',
  cancelled: 'Cancelled.',
  rate_limited: 'The weather service says there were too many requests. Try again later.',
  server_error: 'The weather service had a problem. Try again later.',
  bad_request: 'The weather service did not accept that place.',
  bad_response: 'The weather service sent an answer the app could not read.',
  too_large: 'The weather service sent more than the app will read.',
  refused: 'The app refused to send that request.',
  bad_query: 'Type at least 2 letters of a town or postal code.',
}

export type WeatherFailure = { ok: false; code: WeatherErrorCode; message: string }
export type ForecastResult = { ok: true; days: ForecastDay[]; zone: PlaceZone } | WeatherFailure
export type SearchResult = { ok: true; places: Place[] } | WeatherFailure

const fail = (code: WeatherErrorCode): WeatherFailure => ({ ok: false, code, message: WEATHER_ERROR_MESSAGES[code] })

const validCoords = (p: Pick<Place, 'lat' | 'lon'>) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180

/** The forecast address for a place. The coordinates are rounded here too, whatever the caller passes. */
function buildForecastUrl(place: Pick<Place, 'lat' | 'lon'>, unit: TempUnit): string {
  const q = [
    `latitude=${roundCoord(place.lat)}`,
    `longitude=${roundCoord(place.lon)}`,
    'daily=weather_code,temperature_2m_max,temperature_2m_min',
    `temperature_unit=${unit === 'f' ? 'fahrenheit' : 'celsius'}`,
    'timezone=auto',
    `forecast_days=${FORECAST_DAYS}`,
  ]
  return `${FORECAST_ORIGIN}/v1/forecast?${q.join('&')}`
}

/** The place search address for typed text. */
function buildSearchUrl(query: string): string {
  return `${GEOCODING_ORIGIN}/v1/search?name=${encodeURIComponent(query.trim())}&count=${SEARCH_COUNT}&language=en&format=json`
}

/**
 * Whether an address may be requested at all: https on exactly one of the two hosts, with a path, and
 * with no space, fragment, backslash or user name (`https://api.open-meteo.com@evil.example/` and
 * `https://api.open-meteo.com.evil.example/` do not start with an origin followed by a slash).
 */
export function isAllowedUrl(url: unknown): boolean {
  return typeof url === 'string' && ALLOWED_ORIGINS.some((o) => url.startsWith(o + '/')) && !/[\s#\\@]/.test(url)
}

export interface WeatherClientOptions {
  fetchImpl: PageFetch
  userAgent: string
  timeoutMs?: number
}

export interface CallOptions {
  /** The caller's cancel. */
  signal?: AbortSignal
}

export interface WeatherClient {
  getForecast(place: Pick<Place, 'lat' | 'lon'>, unit: TempUnit, o?: CallOptions): Promise<ForecastResult>
  searchPlaces(query: string, o?: CallOptions): Promise<SearchResult>
}

/** Drops a body nobody will read. Never awaited: a cancel that does not settle must not outlive the 15 second limit. */
function discard(resp: PageResponse): void {
  try {
    void Promise.resolve(resp.body?.getReader().cancel('not needed')).catch(() => undefined)
  } catch {
    // ignore
  }
}

export type JsonResult = { ok: true; json: unknown } | WeatherFailure

/** The one function that sends a request: `(url, call options) => parsed JSON or a failure`. Never throws. */
export type JsonGetter = (url: string, o?: CallOptions) => Promise<JsonResult>

/** One GET with every rule of this file. Exported for the tests of the refusal path; use createWeatherClient. */
export function createJsonGetter(options: WeatherClientOptions): JsonGetter {
  return async function getJson(url, o) {
    if (!isAllowedUrl(url)) return fail('refused')
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, options.timeoutMs ?? WEATHER_TIMEOUT_MS)
    const onUserAbort = () => controller.abort()
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
    aborted.catch(() => undefined)
    if (o?.signal) {
      if (o.signal.aborted) {
        clearTimeout(timer)
        return fail('cancelled')
      }
      o.signal.addEventListener('abort', onUserAbort)
    }
    const stopped = () => fail(timedOut ? 'timeout' : 'cancelled')
    try {
      let resp: PageResponse
      try {
        resp = await Promise.race([
          options.fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json', 'Cache-Control': 'no-store', 'User-Agent': options.userAgent }, redirect: 'manual', credentials: 'omit', signal: controller.signal }),
          aborted,
        ])
      } catch {
        return controller.signal.aborted ? stopped() : fail('offline')
      }
      const status = resp.status
      if (status >= 300 && status < 400) return (discard(resp), fail('refused'))
      if (status === 429) return (discard(resp), fail('rate_limited'))
      if (status === 400) return (discard(resp), fail('bad_request'))
      if (status >= 400) return (discard(resp), fail('server_error'))
      if (status < 200 || status >= 300 || status === 204) return (discard(resp), fail('bad_response'))
      const type = resp.headers.get('content-type')
      const base = type ? type.split(';')[0].trim().toLowerCase() : ''
      if (base !== 'application/json') return (discard(resp), fail('bad_response'))
      let bytes: Uint8Array | 'too_large'
      try {
        bytes = await Promise.race([readBody(resp, WEATHER_MAX_BYTES, WEATHER_MAX_BYTES), aborted])
      } catch {
        return controller.signal.aborted ? stopped() : fail('offline')
      }
      if (bytes === 'too_large') return fail('too_large')
      if (controller.signal.aborted) return stopped()
      try {
        return { ok: true, json: JSON.parse(decodeUtf8(bytes)) as unknown }
      } catch {
        return fail('bad_response')
      }
    } finally {
      clearTimeout(timer)
      o?.signal?.removeEventListener('abort', onUserAbort)
    }
  }
}

export function createWeatherClient(options: WeatherClientOptions): WeatherClient {
  const getJson = createJsonGetter(options)
  return {
    async getForecast(place, unit, o) {
      if (!validCoords(place)) return fail('bad_request')
      const r = await getJson(buildForecastUrl(place, unit), o)
      if (!r.ok) return r
      const parsed = parseForecastResponse(r.json)
      return parsed ? { ok: true, days: parsed.days, zone: parsed.zone } : fail('bad_response')
    },
    async searchPlaces(query, o) {
      const q = typeof query === 'string' ? query.trim() : ''
      if (q.length < MIN_QUERY_CHARS || q.length > MAX_QUERY_CHARS) return fail('bad_query')
      let url: string
      try {
        url = buildSearchUrl(q)
      } catch {
        // encodeURIComponent throws on a lone surrogate (a half of an emoji): not a place name.
        return fail('bad_query')
      }
      const r = await getJson(url, o)
      if (!r.ok) return r
      return { ok: true, places: parsePlaces(r.json) }
    },
  }
}
