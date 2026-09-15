import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Exercises the real in-memory cache in `@/lib/weather` rather than a copy of
 * it. The module keeps its cache in module scope, so each test re-imports a
 * fresh copy; the API key is stubbed empty so the deterministic mock payload
 * path runs and no network call is attempted.
 */

type WeatherModule = typeof import('@/lib/weather')

let weather: WeatherModule
let fetchSpy: ReturnType<typeof vi.fn>

const NOW = new Date('2025-01-15T12:00:00Z')
const CACHE_TTL_MS = 15 * 60 * 1000

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('OPENWEATHERMAP_API_KEY', '')

  fetchSpy = vi.fn(() => {
    throw new Error('weather tests must not hit the network')
  })
  vi.stubGlobal('fetch', fetchSpy)

  weather = await import('@/lib/weather')

  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('getWeatherData -- caching', () => {
  it('serves a repeat request for the same location from cache', async () => {
    const first = await weather.getWeatherData('90210')
    const second = await weather.getWeatherData('90210')
    expect(second).toBe(first)
  })

  it('keeps serving the cached entry right up to the TTL', async () => {
    const first = await weather.getWeatherData('90210')

    vi.setSystemTime(new Date(NOW.getTime() + CACHE_TTL_MS))
    expect(await weather.getWeatherData('90210')).toBe(first)
  })

  it('refetches once the TTL has elapsed', async () => {
    const first = await weather.getWeatherData('90210')

    vi.setSystemTime(new Date(NOW.getTime() + CACHE_TTL_MS + 1))
    const second = await weather.getWeatherData('90210')

    expect(second).not.toBe(first)
    expect(second.fetchedAt).toBeGreaterThan(first.fetchedAt)
  })

  it('caches per location rather than globally', async () => {
    const beverlyHills = await weather.getWeatherData('90210')
    const chicago = await weather.getWeatherData('60601')

    expect(chicago).not.toBe(beverlyHills)
    expect(chicago.location).toBe('60601')
    expect(beverlyHills.location).toBe('90210')

    // ...and each keeps its own entry.
    expect(await weather.getWeatherData('90210')).toBe(beverlyHills)
    expect(await weather.getWeatherData('60601')).toBe(chicago)
  })

  it('stamps fetchedAt with the time the entry was produced', async () => {
    const data = await weather.getWeatherData('90210')
    expect(data.fetchedAt).toBe(NOW.getTime())
  })

  it('never reaches the network when no API key is configured', async () => {
    await weather.getWeatherData('90210')
    await weather.getWeatherData('90210')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('starts empty in a freshly imported module', async () => {
    const before = await weather.getWeatherData('90210')

    vi.resetModules()
    const reloaded: WeatherModule = await import('@/lib/weather')
    const after = await reloaded.getWeatherData('90210')

    expect(after).not.toBe(before)
  })
})

describe('getWeatherData -- payload shape', () => {
  it('returns 24 hourly entries and 5 daily entries', async () => {
    const data = await weather.getWeatherData('90210')
    expect(data.hourly).toHaveLength(24)
    expect(data.daily).toHaveLength(5)
  })

  it('keeps every hourly entry within 0-23', async () => {
    const data = await weather.getWeatherData('90210')
    for (const hour of data.hourly) {
      expect(hour.hour).toBeGreaterThanOrEqual(0)
      expect(hour.hour).toBeLessThanOrEqual(23)
    }
  })
})

describe('derived accessors share the cache', () => {
  it('getCurrentWeather returns the cached entry current block', async () => {
    const data = await weather.getWeatherData('90210')
    expect(await weather.getCurrentWeather('90210')).toBe(data.current)
  })

  it('getHourlyForecast returns the cached entry hourly block', async () => {
    const data = await weather.getWeatherData('90210')
    expect(await weather.getHourlyForecast('90210')).toBe(data.hourly)
  })

  it('getDailyForecast returns the cached entry daily block', async () => {
    const data = await weather.getWeatherData('90210')
    expect(await weather.getDailyForecast('90210')).toBe(data.daily)
  })
})

describe('conditionToEmoji', () => {
  const cases: [number, string, string][] = [
    [200, '⛈️', 'thunderstorm'],
    [299, '⛈️', 'thunderstorm upper bound'],
    [300, '🌦️', 'drizzle'],
    [500, '🌧️', 'rain'],
    [600, '❄️', 'snow'],
    [741, '🌫️', 'fog'],
    [800, '☀️', 'clear'],
    [801, '⛅', 'few clouds'],
    [802, '⛅', 'scattered clouds'],
    [803, '☁️', 'broken clouds'],
    [804, '☁️', 'overcast'],
  ]

  for (const [id, emoji, label] of cases) {
    it(`maps ${id} (${label})`, () => {
      expect(weather.conditionToEmoji(id)).toBe(emoji)
    })
  }

  it('falls back to clear for an unknown code', () => {
    expect(weather.conditionToEmoji(1)).toBe('☀️')
  })
})
