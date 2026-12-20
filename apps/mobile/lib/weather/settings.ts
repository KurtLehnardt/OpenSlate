/**
 * Settings > Weather in kv (KV_KEYS.weatherSettings, in BACKUP_KV_KEYS). Off by default. Only the
 * place name the user picked and its coordinates rounded to 2 decimals (about 1 km) are kept. A value
 * that came from a backup is never trusted: anything unusable reads as the default.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { readPlace } from './parse'
import { roundCoord, type Place } from './place'
import type { TempUnit } from './units'

export { roundCoord }
export type { Place }

export interface WeatherSettings {
  enabled: boolean
  /** The user's explicit choice; null means "follow the device region". */
  unit: TempUnit | null
  place: Place | null
}

export const DEFAULT_WEATHER_SETTINGS: WeatherSettings = { enabled: false, unit: null, place: null }

/** The unit to use: the user's choice, else the device default. */
export function effectiveUnit(s: WeatherSettings, deviceDefault: TempUnit): TempUnit {
  return s.unit ?? deviceDefault
}

/**
 * Whether a place search may be sent: only while Weather is on (the text must not leave the device
 * otherwise) and the query has at least two characters.
 */
export function canSearch(s: Pick<WeatherSettings, 'enabled'>, query: string): boolean {
  return s.enabled === true && query.trim().length >= 2
}

/** Reads stored text safely. Never throws. */
export function parseWeatherSettings(raw: string | null): WeatherSettings {
  if (raw === null) return { ...DEFAULT_WEATHER_SETTINGS }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ...DEFAULT_WEATHER_SETTINGS }
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ...DEFAULT_WEATHER_SETTINGS }
  const o = json as Record<string, unknown>
  const place =
    typeof o.place === 'object' && o.place !== null && !Array.isArray(o.place)
      ? readPlace((o.place as Record<string, unknown>).name, (o.place as Record<string, unknown>).lat, (o.place as Record<string, unknown>).lon)
      : null
  return { enabled: o.enabled === true, unit: o.unit === 'f' || o.unit === 'c' ? o.unit : null, place }
}

export function serializeWeatherSettings(s: WeatherSettings): string {
  return JSON.stringify({ enabled: s.enabled, unit: s.unit, place: s.place ? { name: s.place.name, lat: s.place.lat, lon: s.place.lon } : null })
}

export async function loadWeatherSettings(d: Driver): Promise<WeatherSettings> {
  return parseWeatherSettings(await kvGet(d, KV_KEYS.weatherSettings))
}

/** Saves, after the same checks as a read, and resolves what was stored. An unusable value is stored as the default. */
export async function saveWeatherSettings(d: Driver, s: WeatherSettings): Promise<WeatherSettings> {
  const valid = parseWeatherSettings(serializeWeatherSettingsStrict(s))
  await kvSet(d, KV_KEYS.weatherSettings, serializeWeatherSettings(valid))
  return valid
}

/** Like serialize, but a wrong-typed field becomes the default rather than being coerced. */
function serializeWeatherSettingsStrict(s: WeatherSettings): string {
  const enabled = s.enabled === true
  const unit = s.unit === 'f' || s.unit === 'c' ? s.unit : null
  return JSON.stringify({ enabled, unit, place: s.place })
}
