/**
 * The Open-Meteo client: the only file that names the two Open-Meteo API hosts. It needs no account
 * or key. It takes an injected fetch (components/weather/weatherRuntime.ts binds the real one), and
 * reuses the recipe import's streaming body reader.
 *
 * Rules: https only, and only the two hosts below (any other address is refused before a request);
 * redirects are not followed (a redirect is a failure); no cookies or credentials; 15 seconds in
 * total, body included, and the caller can cancel; the body is read as a stream and stops at 256 KB;
 * the answer must be JSON. What is sent is the rounded coordinates or the typed town and fixed
 * parameters, nothing from the household. Failures are fixed messages that never contain the request,
 * the coordinates or the response.
 */
import { decodeUtf8, readBody, type PageFetch, type PageResponse } from '../recipe-import/fetch-page'
import { parseForecast, parsePlaces, type ForecastDay } from './parse'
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
export type ForecastResult = { ok: true; days: ForecastDay[] } | WeatherFailure
export type SearchResult = { ok: true; places: Place[] } | WeatherFailure

const fail = (code: WeatherErrorCode): WeatherFailure => ({ ok: false, code, message: WEATHER_ERROR_MESSAGES[code] })

const validCoords = (p: Pick<Place, 'lat' | 'lon'>) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180

/** The forecast address for a place. The coordinates are rounded here too, whatever the caller passes. */
export function buildForecastUrl(place: Pick<Place, 'lat' | 'lon'>, unit: TempUnit): string {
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
export function buildSearchUrl(query: string): string {
  return `${GEOCODING_ORIGIN}/v1/search?name=${encodeURIComponent(query.trim())}&count=${SEARCH_COUNT}&language=en&format=json`
}

function isAllowed(url: string): boolean {
  return ALLOWED_ORIGINS.some((o) => url.startsWith(o + '/')) && !/[\s#\\]/.test(url)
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

async function discard(resp: PageResponse): Promise<void> {
  try {
    await resp.body?.getReader().cancel('not needed')
  } catch {
    // ignore
  }
}

export function createWeatherClient(options: WeatherClientOptions): WeatherClient {
  /** One GET. Resolves the parsed JSON, or a failure. Never throws. */
  async function getJson(url: string, o?: CallOptions): Promise<{ ok: true; json: unknown } | WeatherFailure> {
    if (!isAllowed(url)) return fail('refused')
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
          options.fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': options.userAgent }, redirect: 'manual', credentials: 'omit', signal: controller.signal }),
          aborted,
        ])
      } catch {
        return controller.signal.aborted ? stopped() : fail('offline')
      }
      const status = resp.status
      if (status >= 300 && status < 400) return (await discard(resp), fail('refused'))
      if (status === 429) return (await discard(resp), fail('rate_limited'))
      if (status === 400) return (await discard(resp), fail('bad_request'))
      if (status >= 400) return (await discard(resp), fail('server_error'))
      if (status < 200 || status >= 300 || status === 204) return (await discard(resp), fail('bad_response'))
      const type = resp.headers.get('content-type')
      const base = type ? type.split(';')[0].trim().toLowerCase() : ''
      if (base !== '' && base !== 'application/json') return (await discard(resp), fail('bad_response'))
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

  return {
    async getForecast(place, unit, o) {
      if (!validCoords(place)) return fail('bad_request')
      const r = await getJson(buildForecastUrl(place, unit), o)
      if (!r.ok) return r
      const days = parseForecast(r.json)
      return days ? { ok: true, days } : fail('bad_response')
    },
    async searchPlaces(query, o) {
      const q = typeof query === 'string' ? query.trim() : ''
      if (q.length < MIN_QUERY_CHARS || q.length > MAX_QUERY_CHARS) return fail('bad_query')
      const r = await getJson(buildSearchUrl(q), o)
      if (!r.ok) return r
      return { ok: true, places: parsePlaces(r.json) }
    },
  }
}
