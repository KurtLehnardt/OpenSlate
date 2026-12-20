/**
 * The last forecast, in kv (KV_KEYS.weatherCache), so the chip shows with no connection. Device state:
 * not in backups. It holds the numbers only (no place name) and is ignored when it is for another
 * place or unit.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { MAX_DAYS, readDay, type ForecastDay } from './parse'
import { roundCoord, type Place } from './place'
import type { TempUnit } from './units'

/** A forecast older than this is refreshed when the app comes to the front. */
export const STALE_AFTER_MS = 60 * 60 * 1000

export interface WeatherCache {
  /** Epoch milliseconds when the forecast was fetched. */
  fetchedAt: number
  lat: number
  lon: number
  unit: TempUnit
  days: ForecastDay[]
}

/** Fresh for under an hour. A fetch time in the future (the clock moved back) counts as stale. */
export function isFresh(cache: WeatherCache, now: number): boolean {
  const age = now - cache.fetchedAt
  return age >= 0 && age < STALE_AFTER_MS
}

/** Whether the cache is for this place and unit. */
export function cacheFits(cache: WeatherCache | null, place: Pick<Place, 'lat' | 'lon'> | null, unit: TempUnit): boolean {
  return !!cache && !!place && cache.unit === unit && cache.lat === roundCoord(place.lat) && cache.lon === roundCoord(place.lon)
}

export function parseWeatherCache(raw: string | null): WeatherCache | null {
  if (raw === null) return null
  let o: unknown
  try {
    o = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null
  const c = o as Record<string, unknown>
  if (typeof c.fetchedAt !== 'number' || !Number.isFinite(c.fetchedAt)) return null
  if (typeof c.lat !== 'number' || !Number.isFinite(c.lat) || c.lat < -90 || c.lat > 90) return null
  if (typeof c.lon !== 'number' || !Number.isFinite(c.lon) || c.lon < -180 || c.lon > 180) return null
  if (c.unit !== 'f' && c.unit !== 'c') return null
  if (!Array.isArray(c.days)) return null
  const days: ForecastDay[] = []
  for (const x of c.days) {
    if (typeof x !== 'object' || x === null) return null
    const r = x as Record<string, unknown>
    const day = readDay(r.date, r.code, r.high, r.low)
    if (!day) return null
    if (days.length < MAX_DAYS) days.push(day)
  }
  if (days.length === 0) return null
  return { fetchedAt: c.fetchedAt, lat: c.lat, lon: c.lon, unit: c.unit, days }
}

export async function loadWeatherCache(d: Driver): Promise<WeatherCache | null> {
  return parseWeatherCache(await kvGet(d, KV_KEYS.weatherCache))
}

export async function saveWeatherCache(d: Driver, c: WeatherCache): Promise<void> {
  await kvSet(d, KV_KEYS.weatherCache, JSON.stringify({ fetchedAt: c.fetchedAt, lat: c.lat, lon: c.lon, unit: c.unit, days: c.days }))
}
