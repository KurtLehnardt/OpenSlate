// Weather utility functions for OpenWeatherMap API

export interface WeatherCondition {
  id: number
  main: string
  description: string
  icon: string
}

export interface CurrentWeather {
  temp: number
  feels_like: number
  temp_min: number
  temp_max: number
  humidity: number
  condition: WeatherCondition
  emoji: string
}

export interface HourlyForecast {
  hour: number // 0-23
  temp: number
  condition: WeatherCondition
  emoji: string
  dt: number
}

export interface DailyForecast {
  date: string // ISO date string
  temp_min: number
  temp_max: number
  condition: WeatherCondition
  emoji: string
}

export interface WeatherData {
  current: CurrentWeather
  hourly: HourlyForecast[]
  daily: DailyForecast[]
  location: string
  fetchedAt: number
}

// Map OpenWeatherMap condition codes to emoji
export function conditionToEmoji(conditionId: number): string {
  if (conditionId >= 200 && conditionId < 300) return '\u26C8\uFE0F' // Thunderstorm
  if (conditionId >= 300 && conditionId < 400) return '\uD83C\uDF26\uFE0F' // Drizzle
  if (conditionId >= 500 && conditionId < 600) return '\uD83C\uDF27\uFE0F' // Rain
  if (conditionId >= 600 && conditionId < 700) return '\u2744\uFE0F' // Snow
  if (conditionId >= 700 && conditionId < 800) return '\uD83C\uDF2B\uFE0F' // Atmosphere (fog, mist)
  if (conditionId === 800) return '\u2600\uFE0F' // Clear
  if (conditionId >= 801 && conditionId <= 802) return '\u26C5' // Few/scattered clouds
  if (conditionId >= 803) return '\u2601\uFE0F' // Overcast clouds
  return '\u2600\uFE0F'
}

// In-memory cache
const cache = new Map<string, { data: WeatherData; expiresAt: number }>()
/**
 * 30 minutes, deliberately LONGER than the widget's 15-minute poll.
 *
 * At a 15-minute TTL against a 15-minute client poll the entry expired at
 * almost exactly the moment it was next asked for, so the cache effectively
 * never hit and every poll cost two upstream OpenWeatherMap calls (current +
 * forecast) — 192 calls/day/location against a 1000/day free tier, which dies
 * at roughly 5 locations. A TTL of 2x the poll interval guarantees that every
 * other poll is served from memory.
 */
export const CACHE_TTL_MS = 30 * 60 * 1000 // 30 minutes

function getCached(key: string): WeatherData | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    cache.delete(key)
    return null
  }
  return entry.data
}

function setCache(key: string, data: WeatherData): void {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS })
}

function getMockWeather(location: string): WeatherData {
  const now = new Date()
  const currentHour = now.getHours()

  return {
    current: {
      temp: 72,
      feels_like: 70,
      temp_min: 65,
      temp_max: 78,
      humidity: 45,
      condition: { id: 800, main: 'Clear', description: 'clear sky', icon: '01d' },
      emoji: '\u2600\uFE0F',
    },
    hourly: Array.from({ length: 24 }, (_, i) => {
      const hour = (currentHour + i) % 24
      return {
        hour,
        temp: 65 + Math.round(Math.sin(((hour - 6) / 24) * Math.PI * 2) * 8),
        condition: { id: 800, main: 'Clear', description: 'clear sky', icon: '01d' },
        emoji: '\u2600\uFE0F',
        dt: Math.floor(now.getTime() / 1000) + i * 3600,
      }
    }),
    daily: Array.from({ length: 5 }, (_, i) => {
      const date = new Date(now)
      date.setDate(date.getDate() + i)
      return {
        date: date.toISOString().split('T')[0],
        temp_min: 62 + i,
        temp_max: 76 + i,
        condition: { id: 800, main: 'Clear', description: 'clear sky', icon: '01d' },
        emoji: '\u2600\uFE0F',
      }
    }),
    location,
    fetchedAt: Date.now(),
  }
}

const API_KEY = process.env.OPENWEATHERMAP_API_KEY

export async function getWeatherData(location: string): Promise<WeatherData> {
  const cacheKey = `weather:${location}`
  const cached = getCached(cacheKey)
  if (cached) return cached

  if (!API_KEY) {
    const mock = getMockWeather(location)
    setCache(cacheKey, mock)
    return mock
  }

  try {
    // Determine if location is a zip code or city name
    const isZip = /^\d{5}$/.test(location.trim())
    const queryParam = isZip ? `zip=${location},US` : `q=${encodeURIComponent(location)}`

    // Fetch current weather
    const currentRes = await fetch(
      `https://api.openweathermap.org/data/2.5/weather?${queryParam}&units=imperial&appid=${API_KEY}`
    )

    if (!currentRes.ok) {
      throw new Error(`Weather API returned ${currentRes.status}`)
    }

    const currentData = await currentRes.json()
    const { lat, lon } = currentData.coord

    // Fetch One Call API for hourly and daily (using 3.0 or fallback to 2.5 forecast)
    const forecastRes = await fetch(
      `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&units=imperial&appid=${API_KEY}`
    )

    const forecastData = forecastRes.ok ? await forecastRes.json() : null

    const condition: WeatherCondition = currentData.weather[0]

    const current: CurrentWeather = {
      temp: Math.round(currentData.main.temp),
      feels_like: Math.round(currentData.main.feels_like),
      temp_min: Math.round(currentData.main.temp_min),
      temp_max: Math.round(currentData.main.temp_max),
      humidity: currentData.main.humidity,
      condition,
      emoji: conditionToEmoji(condition.id),
    }

    // Parse hourly from 3-hour forecast
    const hourly: HourlyForecast[] = forecastData
      ? forecastData.list.slice(0, 8).map((item: Record<string, unknown>) => {
          const itemWeather = (item.weather as WeatherCondition[])[0]
          const itemMain = item.main as { temp: number }
          const dt = item.dt as number
          const d = new Date(dt * 1000)
          return {
            hour: d.getHours(),
            temp: Math.round(itemMain.temp),
            condition: itemWeather,
            emoji: conditionToEmoji(itemWeather.id),
            dt,
          }
        })
      : []

    // Aggregate daily forecasts from 3-hour data
    const dailyMap = new Map<string, { temps: number[]; condition: WeatherCondition }>()
    if (forecastData) {
      for (const item of forecastData.list) {
        const dateStr = new Date(item.dt * 1000).toISOString().split('T')[0]
        const existing = dailyMap.get(dateStr)
        if (existing) {
          existing.temps.push(item.main.temp)
        } else {
          dailyMap.set(dateStr, {
            temps: [item.main.temp],
            condition: item.weather[0],
          })
        }
      }
    }

    const daily: DailyForecast[] = Array.from(dailyMap.entries())
      .slice(0, 5)
      .map(([date, val]) => ({
        date,
        temp_min: Math.round(Math.min(...val.temps)),
        temp_max: Math.round(Math.max(...val.temps)),
        condition: val.condition,
        emoji: conditionToEmoji(val.condition.id),
      }))

    const weatherData: WeatherData = {
      current,
      hourly,
      daily,
      location: currentData.name || location,
      fetchedAt: Date.now(),
    }

    setCache(cacheKey, weatherData)
    return weatherData
  } catch (error) {
    console.error('Weather API error, falling back to mock data:', error)
    const mock = getMockWeather(location)
    setCache(cacheKey, mock)
    return mock
  }
}

export async function getCurrentWeather(location: string): Promise<CurrentWeather> {
  const data = await getWeatherData(location)
  return data.current
}

export async function getHourlyForecast(location: string): Promise<HourlyForecast[]> {
  const data = await getWeatherData(location)
  return data.hourly
}

export async function getDailyForecast(location: string): Promise<DailyForecast[]> {
  const data = await getWeatherData(location)
  return data.daily
}
