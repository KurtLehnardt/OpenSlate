'use client'

import { useEffect, useState, useCallback } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { WeatherData, HourlyForecast, DailyForecast } from '@/lib/weather'

interface WeatherWidgetProps {
  location?: string | null
}

const REFRESH_INTERVAL = 15 * 60 * 1000 // 15 minutes
const CACHE_KEY_PREFIX = 'skylite-weather:'
const CLIENT_CACHE_TTL = 10 * 60 * 1000 // 10 minutes client-side cache

function getClientCachedWeather(loc: string): WeatherData | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY_PREFIX + loc)
    if (!raw) return null
    const { data, ts } = JSON.parse(raw) as { data: WeatherData; ts: number }
    if (Date.now() - ts > CLIENT_CACHE_TTL) {
      sessionStorage.removeItem(CACHE_KEY_PREFIX + loc)
      return null
    }
    return data
  } catch {
    return null
  }
}

function setClientCachedWeather(loc: string, data: WeatherData) {
  try {
    sessionStorage.setItem(CACHE_KEY_PREFIX + loc, JSON.stringify({ data, ts: Date.now() }))
  } catch {}
}

type ForecastView = 'hourly' | '3day' | 'week'

export function WeatherWidget({ location }: WeatherWidgetProps) {
  const [weather, setWeather] = useState<WeatherData | null>(() => {
    if (typeof window === 'undefined' || !location) return null
    return getClientCachedWeather(location)
  })
  const [loading, setLoading] = useState(() => {
    if (typeof window === 'undefined' || !location) return true
    return !getClientCachedWeather(location)
  })
  const [error, setError] = useState(false)
  const [showForecast, setShowForecast] = useState(false)
  const [forecastView, setForecastView] = useState<ForecastView>('hourly')

  const fetchWeather = useCallback(async () => {
    if (!location) { setLoading(false); return }
    try {
      const res = await fetch(`/api/weather?location=${encodeURIComponent(location)}`)
      if (!res.ok) throw new Error('Failed to fetch weather')
      const data: WeatherData = await res.json()
      setWeather(data)
      setClientCachedWeather(location, data)
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [location])

  useEffect(() => {
    const cached = location ? getClientCachedWeather(location) : null
    if (cached) { setWeather(cached); setLoading(false) }
    else { fetchWeather() }
    const interval = setInterval(fetchWeather, REFRESH_INTERVAL)
    return () => clearInterval(interval)
  }, [fetchWeather, location])

  if (!location) return <button className="text-muted-foreground text-sm" disabled>No location set</button>
  if (loading) return <button className="text-muted-foreground text-sm animate-pulse" disabled aria-label="Loading weather">-- &deg;F</button>
  if (error || !weather) return <button className="text-muted-foreground text-sm" disabled aria-label="Weather unavailable">&#9728;&#65039; --&deg;</button>

  // Only show H/L if they differ from current temp
  const showHL = weather.current.temp_max !== weather.current.temp || weather.current.temp_min !== weather.current.temp

  return (
    <>
      <button
        onClick={() => setShowForecast(true)}
        className="flex items-center gap-1 text-sm hover:bg-muted/50 rounded-md px-1.5 py-1 -mx-1.5 transition-colors cursor-pointer"
        title={`${weather.current.condition.description} - Feels like ${weather.current.feels_like}\u00B0F — Click for forecast`}
      >
        <span aria-hidden="true">{weather.current.emoji}</span>
        <span>{weather.current.temp}&deg;F</span>
        {showHL && (
          <span className="text-muted-foreground text-xs hidden sm:inline">
            H:{weather.current.temp_max}&deg; L:{weather.current.temp_min}&deg;
          </span>
        )}
      </button>

      <Dialog open={showForecast} onOpenChange={setShowForecast}>
        <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span>{weather.current.emoji}</span>
              <span>{weather.location} — {weather.current.temp}&deg;F</span>
            </DialogTitle>
            <p className="text-sm text-muted-foreground">
              {weather.current.condition.description} · Feels like {weather.current.feels_like}&deg;F · Humidity {weather.current.humidity}%
            </p>
          </DialogHeader>

          {/* View switcher */}
          <div className="flex gap-1 border-b pb-2">
            {([
              { key: 'hourly' as const, label: 'Hourly' },
              { key: '3day' as const, label: '3 Day' },
              { key: 'week' as const, label: 'Week' },
            ]).map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setForecastView(key)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors min-h-[36px] ${
                  forecastView === key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Forecast content */}
          <div className="overflow-y-auto flex-1 -mx-6 px-6">
            {forecastView === 'hourly' && (
              <HourlyView hours={weather.hourly} />
            )}
            {forecastView === '3day' && (
              <DailyView days={weather.daily.slice(0, 3)} />
            )}
            {forecastView === 'week' && (
              <DailyView days={weather.daily} />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function HourlyView({ hours }: { hours: HourlyForecast[] }) {
  if (!hours || hours.length === 0) {
    return <p className="text-sm text-muted-foreground py-4 text-center">No hourly data available</p>
  }

  const now = new Date()
  // Show next 24 hours
  const upcoming = hours.slice(0, 24)

  return (
    <div className="space-y-0 divide-y">
      {upcoming.map((h, i) => {
        const date = new Date(h.dt * 1000)
        const isNow = i === 0
        const timeStr = isNow ? 'Now' : date.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true })

        return (
          <div key={h.dt} className="flex items-center justify-between py-2.5">
            <span className={`text-sm w-16 ${isNow ? 'font-semibold' : 'text-muted-foreground'}`}>
              {timeStr}
            </span>
            <span className="text-lg">{h.emoji}</span>
            <span className={`text-sm font-medium w-12 text-right ${isNow ? 'font-semibold' : ''}`}>
              {h.temp}&deg;F
            </span>
          </div>
        )
      })}
    </div>
  )
}

function DailyView({ days }: { days: DailyForecast[] }) {
  if (!days || days.length === 0) {
    return <p className="text-sm text-muted-foreground py-4 text-center">No forecast data available</p>
  }

  const today = new Date().toDateString()

  return (
    <div className="space-y-0 divide-y">
      {days.map((d) => {
        const date = new Date(d.date)
        const isToday = date.toDateString() === today
        const dayName = isToday ? 'Today' : date.toLocaleDateString('en-US', { weekday: 'short' })
        const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

        return (
          <div key={d.date} className="flex items-center justify-between py-3">
            <div className="w-20">
              <div className={`text-sm ${isToday ? 'font-semibold' : ''}`}>{dayName}</div>
              <div className="text-xs text-muted-foreground">{dateStr}</div>
            </div>
            <span className="text-xl">{d.emoji}</span>
            <div className="flex items-center gap-3 w-24 justify-end">
              <span className="text-sm font-medium">{d.temp_max}&deg;</span>
              <span className="text-sm text-muted-foreground">{d.temp_min}&deg;</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
