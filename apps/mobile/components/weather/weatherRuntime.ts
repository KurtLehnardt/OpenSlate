/**
 * The real platform pieces for weather: expo's streaming fetch, the app version for the User-Agent
 * and the device region. The rules (hosts, limits, parsing, refresh) are pure and live in
 * lib/weather/. This is the only file that binds expo/fetch for the weather code.
 */
import { fetch as expoFetch } from 'expo/fetch'
import { getAppVersionInfo } from '../../lib/app-info'
import type { Driver } from '../../lib/db/driver'
import type { PageFetch } from '../../lib/recipe-import/fetch-page'
import { createWeatherClient, type WeatherClient } from '../../lib/weather/client'
import { createWeatherRefresher, type WeatherRefresher } from '../../lib/weather/refresh'
import { createWeatherStatus } from '../../lib/weather/status'
import { unitForLocale, type TempUnit } from '../../lib/weather/units'

const pageFetch: PageFetch = (url, init) => expoFetch(url, init) as unknown as ReturnType<PageFetch>

function userAgent(): string {
  const v = getAppVersionInfo().version
  return `OpenSlate/${/^[0-9A-Za-z.+_-]{1,32}$/.test(v) ? v : '0'} (weather; +https://github.com/KurtLehnardt/OpenSlate)`
}

/** The last failed forecast request, in memory only; the chip and the forecast sheet read it. */
export const weatherStatus = createWeatherStatus()

let client: WeatherClient | null = null

/** One client for the app. It holds nothing but the fetch. */
export function getWeatherClient(): WeatherClient {
  if (!client) client = createWeatherClient({ fetchImpl: pageFetch, userAgent: userAgent() })
  return client
}

/** Fahrenheit for the United States, Liberia and Myanmar, Celsius elsewhere. */
export function deviceTempUnit(): TempUnit {
  try {
    return unitForLocale(Intl.NumberFormat().resolvedOptions().locale)
  } catch {
    return 'c'
  }
}

let refresher: { d: Driver; r: WeatherRefresher } | null = null

/** One refresher per database, so two triggers at once share a request. */
export function getWeatherRefresher(d: Driver): WeatherRefresher {
  if (!refresher || refresher.d !== d) refresher = { d, r: createWeatherRefresher({ d, client: getWeatherClient(), now: () => Date.now(), deviceUnit: deviceTempUnit(), status: weatherStatus }) }
  return refresher.r
}
