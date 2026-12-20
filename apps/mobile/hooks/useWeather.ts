import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useQuery } from '@tanstack/react-query'
import { deviceTempUnit, getWeatherRefresher, weatherStatus } from '../components/weather/weatherRuntime'
import { getDb } from '../lib/db/client'
import { startAutoRefresh } from '../lib/external-calendar/ics/auto-refresh'
import { logError } from '../lib/logger'
import { cacheFits, loadWeatherCache } from '../lib/weather/cache'
import type { ForecastDay, PlaceZone } from '../lib/weather/parse'
import { DEFAULT_WEATHER_SETTINGS, effectiveUnit, loadWeatherSettings, type WeatherSettings } from '../lib/weather/settings'
import { placeKey, type WeatherFailureInfo } from '../lib/weather/status'
import { convertTemp, type TempUnit } from '../lib/weather/units'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const WEATHER_KEY = ['weather'] as const

/** How often the app checks whether the forecast is older than an hour while it is in front. */
export const WEATHER_CHECK_MS = 30 * 60 * 1000

/** One array for "no forecast", so a render without data does not hand out a new array each time. */
const NO_DAYS: ForecastDay[] = []

export interface WeatherView {
  settings: WeatherSettings
  unit: TempUnit
  /** The cached forecast for the chosen place, in the chosen unit; empty when there is none. */
  days: ForecastDay[]
  /** When the cached forecast was fetched (epoch ms), or null. */
  fetchedAt: number | null
  /** The time zone of the forecast's place, or null when there is no forecast or it did not say. */
  zone: PlaceZone | null
  /** Why the last attempt to update the forecast for the chosen place failed (this run of the app only), or null. */
  failure: WeatherFailureInfo | null
}

/** The weather settings and the cached forecast (kv, this device). Nothing is fetched here. */
const weatherQueryFn = async () => {
  const d = await getDb()
  const [settings, cache] = await Promise.all([loadWeatherSettings(d), loadWeatherCache(d)])
  return { settings, cache }
}

export function useWeather(): WeatherView {
  const { data } = useQuery({ queryKey: WEATHER_KEY, queryFn: weatherQueryFn })
  const failureNow = useSyncExternalStore(weatherStatus.subscribe, weatherStatus.get)
  const settings = data?.settings ?? DEFAULT_WEATHER_SETTINGS
  const unit = effectiveUnit(settings, deviceTempUnit())
  const cache = data?.cache ?? null
  const fits = settings.enabled && cacheFits(cache, settings.place)
  // A forecast saved in the other unit is converted here, so switching units needs no connection.
  const days = useMemo(() => (fits && cache ? (cache.unit === unit ? cache.days : cache.days.map((d) => ({ ...d, high: convertTemp(d.high, cache.unit, unit), low: convertTemp(d.low, cache.unit, unit) }))) : NO_DAYS), [fits, cache, unit])
  const failure = settings.enabled && settings.place && failureNow && failureNow.place === placeKey(settings.place.lat, settings.place.lon) ? failureNow : null
  return { settings, unit, days, fetchedAt: fits && cache ? cache.fetchedAt : null, zone: fits && cache ? cache.zone : null, failure }
}

/**
 * Asks for the forecast now, whatever its age and whatever failed lately: for the user's own pull to
 * refresh and Try again. Never throws.
 */
export function useWeatherRefreshNow(): () => Promise<void> {
  return useCallback(async () => {
    try {
      const r = await getWeatherRefresher(await getDb()).refresh({ force: true })
      if (r.status === 'failed' && r.code !== 'offline') logError('weather', new Error(r.code), { op: 'refresh_now' })
    } catch (err) {
      logError('weather', err, { op: 'refresh_now' })
    }
  }, [])
}

const selectSettings = (d: { settings: WeatherSettings }): WeatherSettings => d.settings

/**
 * Keeps the forecast current while the app is open (R10): when the app comes to the foreground, and
 * every 30 minutes while it stays there, the refresher asks Open-Meteo only if the cached forecast is
 * over an hour old and no attempt failed in the last hour (the refresher keeps that in memory). No
 * background task, and with weather off (or no place chosen) there is no timer. The first check after
 * the place or unit changes (or after the app starts) ignores that wait. `ready` is false until the
 * household exists.
 */
export function useWeatherAutoRefresh(ready: boolean): void {
  // Reads only the settings, so a forecast save does not re-render the root layout.
  const { data } = useQuery({ queryKey: WEATHER_KEY, queryFn: weatherQueryFn, select: selectSettings })
  const settings = data ?? DEFAULT_WEATHER_SETTINGS
  const active = ready && settings.enabled && settings.place !== null
  const lat = settings.place?.lat
  const lon = settings.place?.lon
  const unit = settings.unit
  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    let first = true
    const stop = startAutoRefresh({
      refreshStale: async () => {
        const ignoreBackoff = first
        first = false
        const r = await getWeatherRefresher(await getDb()).refresh({ signal: abort.signal, ignoreBackoff })
        if (r.status === 'failed' && r.code !== 'offline') logError('weather', new Error(r.code), { op: 'refresh' })
      },
      getState: () => AppState.currentState,
      subscribe: (onChange) => AppState.addEventListener('change', onChange),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
      periodMs: WEATHER_CHECK_MS,
    })
    return () => {
      stop()
      abort.abort()
    }
  }, [active, lat, lon, unit])
}
