/** Reading Open-Meteo answers into the small shapes the app keeps. Everything here distrusts its input. */
import { roundCoord, type Place } from './place'
import { roundTemp } from './units'

export interface ForecastDay {
  /** The day in the place's own time zone, YYYY-MM-DD. */
  date: string
  /** WMO weather code. May be one the app does not know; see describeCode. */
  code: number
  high: number
  low: number
}

export const MAX_DAYS = 7
export const MAX_PLACES = 5
const MIN_TEMP = -150
const MAX_TEMP = 150

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A real calendar date written YYYY-MM-DD. */
export function isDateKey(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

const isTemp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= MIN_TEMP && v <= MAX_TEMP

/** One stored or received day, rounded; null when anything in it is unusable. */
export function readDay(date: unknown, code: unknown, high: unknown, low: unknown): ForecastDay | null {
  if (!isDateKey(date) || typeof code !== 'number' || !Number.isInteger(code) || !isTemp(high) || !isTemp(low)) return null
  return { date, code, high: roundTemp(high), low: roundTemp(low) }
}

/**
 * The time zone of the forecast's own place, as the answer states it (the request asks for
 * `timezone=auto`). Used to tell which of the forecast's days is "today" there, which can differ from
 * the household's today when the place is in another zone. Either part may be missing.
 */
export interface PlaceZone {
  /** An IANA name such as America/Denver. */
  name: string | null
  /** Seconds east of UTC when the forecast was fetched. */
  offsetSeconds: number | null
}

const MAX_OFFSET_SECONDS = 18 * 3600

/** A zone from stored or received parts; unusable parts become null. */
export function readZone(name: unknown, offsetSeconds: unknown): PlaceZone {
  const n = typeof name === 'string' && name.length <= 64 && /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(name) ? name : null
  const o = typeof offsetSeconds === 'number' && Number.isInteger(offsetSeconds) && Math.abs(offsetSeconds) <= MAX_OFFSET_SECONDS ? offsetSeconds : null
  return { name: n, offsetSeconds: o }
}

/** The forecast days and the place's time zone, or null when the answer is not a usable forecast. */
export function parseForecastResponse(json: unknown): { days: ForecastDay[]; zone: PlaceZone } | null {
  const days = parseForecast(json)
  if (!days || !isRecord(json)) return null
  return { days, zone: readZone(json.timezone, json.utc_offset_seconds) }
}

/** The forecast days, or null when the answer is not a usable forecast. A bad day is skipped. */
export function parseForecast(json: unknown): ForecastDay[] | null {
  if (!isRecord(json) || !isRecord(json.daily)) return null
  const { time, weather_code: codes, temperature_2m_max: highs, temperature_2m_min: lows } = json.daily
  if (!Array.isArray(time) || !Array.isArray(codes) || !Array.isArray(highs) || !Array.isArray(lows)) return null
  if (codes.length !== time.length || highs.length !== time.length || lows.length !== time.length) return null
  const days: ForecastDay[] = []
  for (let i = 0; i < time.length && days.length < MAX_DAYS; i++) {
    const day = readDay(time[i], codes[i], highs[i], lows[i])
    if (day) days.push(day)
  }
  return days.length > 0 ? days : null
}

export const MAX_NAME_CHARS = 120

/** A place name as shown: trimmed, one line, shortened. Null when nothing is left. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const name = v.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_CHARS).trim()
  return name === '' ? null : name
}

const validLat = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90
const validLon = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180

/** A place from stored or received parts; coordinates rounded to 2 decimals. Null when unusable. */
export function readPlace(name: unknown, lat: unknown, lon: unknown): Place | null {
  const n = cleanName(name)
  if (!n || !validLat(lat) || !validLon(lon)) return null
  return { name: n, lat: roundCoord(lat), lon: roundCoord(lon) }
}

/** Search results as places labelled "Name, region, country". At most 5, no repeats, nothing else kept. */
export function parsePlaces(json: unknown): Place[] {
  if (!isRecord(json) || !Array.isArray(json.results)) return []
  const out: Place[] = []
  const seen = new Set<string>()
  for (const r of json.results) {
    if (out.length >= MAX_PLACES) break
    if (!isRecord(r)) continue
    const base = cleanName(r.name)
    if (!base) continue
    const parts = [base]
    for (const extra of [r.admin1, r.country]) {
      const e = cleanName(extra)
      if (e && !parts.includes(e)) parts.push(e)
    }
    const place = readPlace(parts.join(', '), r.latitude, r.longitude)
    if (!place) continue
    const key = `${place.name}|${place.lat}|${place.lon}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(place)
  }
  return out
}
