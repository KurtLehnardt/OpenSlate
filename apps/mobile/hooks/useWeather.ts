import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useQuery } from '@tanstack/react-query'
import { deviceTempUnit, getWeatherRefresher } from '../components/weather/weatherRuntime'
import { getDb } from '../lib/db/client'
import { startAutoRefresh } from '../lib/external-calendar/ics/auto-refresh'
import { logError } from '../lib/logger'
import { cacheFits, loadWeatherCache } from '../lib/weather/cache'
import type { ForecastDay } from '../lib/weather/parse'
import { DEFAULT_WEATHER_SETTINGS, effectiveUnit, loadWeatherSettings, type WeatherSettings } from '../lib/weather/settings'
import type { TempUnit } from '../lib/weather/units'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const WEATHER_KEY = ['weather'] as const

/** How often the app checks whether the forecast is older than an hour while it is in front. */
export const WEATHER_CHECK_MS = 30 * 60 * 1000

export interface WeatherView {
  settings: WeatherSettings
  unit: TempUnit
  /** The cached forecast for the chosen place and unit; empty when there is none. */
  days: ForecastDay[]
  /** When the cached forecast was fetched (epoch ms), or null. */
  fetchedAt: number | null
}

/** The weather settings and the cached forecast (kv, this device). Nothing is fetched here. */
export function useWeather(): WeatherView {
  const { data } = useQuery({
    queryKey: WEATHER_KEY,
    queryFn: async () => {
      const d = await getDb()
      const [settings, cache] = await Promise.all([loadWeatherSettings(d), loadWeatherCache(d)])
      return { settings, cache }
    },
  })
  const settings = data?.settings ?? DEFAULT_WEATHER_SETTINGS
  const unit = effectiveUnit(settings, deviceTempUnit())
  const fits = settings.enabled && cacheFits(data?.cache ?? null, settings.place, unit)
  return { settings, unit, days: fits && data?.cache ? data.cache.days : [], fetchedAt: fits && data?.cache ? data.cache.fetchedAt : null }
}

/**
 * Keeps the forecast current while the app is open (R10): when the app comes to the foreground, and
 * every 30 minutes while it stays there, the refresher asks Open-Meteo only if the cached forecast is
 * over an hour old. No background task, and with weather off (or no place chosen) there is no timer.
 * `ready` is false until the household exists.
 */
export function useWeatherAutoRefresh(ready: boolean): void {
  const { settings } = useWeather()
  const active = ready && settings.enabled && settings.place !== null
  const lat = settings.place?.lat
  const lon = settings.place?.lon
  const unit = settings.unit
  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    const stop = startAutoRefresh({
      refreshStale: async () => {
        const r = await getWeatherRefresher(await getDb()).refresh({ signal: abort.signal })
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
