/**
 * Refreshing the cached forecast. The clock and the client are injected so the rules are tested on
 * Node. A refresh does nothing while weather is off or no place is chosen, does nothing while the
 * cache is under an hour old and fits the place and unit, and keeps the old cache when a fetch fails.
 * Two refreshes at once share one request. A forecast that arrives after the settings changed (a
 * different place or unit, or weather turned off) is dropped, not saved.
 */
import type { Driver } from '../db/driver'
import { cacheFits, isFresh, loadWeatherCache, saveWeatherCache } from './cache'
import type { WeatherClient, WeatherErrorCode } from './client'
import { effectiveUnit, loadWeatherSettings } from './settings'
import type { TempUnit } from './units'

export type RefreshResult =
  | { status: 'off' }
  | { status: 'fresh' }
  | { status: 'updated' }
  | { status: 'stale' }
  | { status: 'cancelled' }
  | { status: 'failed'; code: WeatherErrorCode | 'error'; message: string }

export interface RefresherDeps {
  d: Driver
  client: Pick<WeatherClient, 'getForecast'>
  now: () => number
  /** The unit for the device region, used when the user has not chosen one. */
  deviceUnit: TempUnit
}

export interface RefreshOptions {
  /** Fetch even when the cache is fresh (the user just changed the place or unit). */
  force?: boolean
  signal?: AbortSignal
}

export function createWeatherRefresher(deps: RefresherDeps) {
  let inFlight: Promise<RefreshResult> | null = null

  async function run(o: RefreshOptions): Promise<RefreshResult> {
    const settings = await loadWeatherSettings(deps.d)
    if (!settings.enabled || !settings.place) return { status: 'off' }
    const place = settings.place
    const unit = effectiveUnit(settings, deps.deviceUnit)
    if (!o.force) {
      const cache = await loadWeatherCache(deps.d)
      if (cache && cacheFits(cache, place, unit) && isFresh(cache, deps.now())) return { status: 'fresh' }
    }
    const r = await deps.client.getForecast({ lat: place.lat, lon: place.lon }, unit, { signal: o.signal })
    if (!r.ok) {
      if (r.code === 'cancelled') return { status: 'cancelled' }
      return { status: 'failed', code: r.code, message: r.message }
    }
    // The settings may have changed while the request was out.
    const now = await loadWeatherSettings(deps.d)
    if (!now.enabled || !now.place || now.place.lat !== place.lat || now.place.lon !== place.lon || effectiveUnit(now, deps.deviceUnit) !== unit) return { status: 'stale' }
    await saveWeatherCache(deps.d, { fetchedAt: deps.now(), lat: place.lat, lon: place.lon, unit, days: r.days })
    return { status: 'updated' }
  }

  return {
    /** Never throws. */
    refresh(o: RefreshOptions = {}): Promise<RefreshResult> {
      if (inFlight) return inFlight
      const p = run(o)
        .catch((): RefreshResult => ({ status: 'failed', code: 'error', message: 'The weather could not be updated.' }))
        .finally(() => {
          inFlight = null
        })
      inFlight = p
      return p
    },
  }
}

export type WeatherRefresher = ReturnType<typeof createWeatherRefresher>
