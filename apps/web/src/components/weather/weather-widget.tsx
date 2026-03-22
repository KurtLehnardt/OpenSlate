'use client'

import { useEffect, useState, useCallback } from 'react'
import type { WeatherData } from '@/lib/weather'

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
  } catch {
    // sessionStorage full or unavailable — ignore
  }
}

export function WeatherWidget({ location }: WeatherWidgetProps) {
  // Initialize from client cache to avoid loading flash on navigation
  const [weather, setWeather] = useState<WeatherData | null>(() => {
    if (typeof window === 'undefined' || !location) return null
    return getClientCachedWeather(location)
  })
  const [loading, setLoading] = useState(() => {
    if (typeof window === 'undefined' || !location) return true
    return !getClientCachedWeather(location)
  })
  const [error, setError] = useState(false)

  const fetchWeather = useCallback(async () => {
    if (!location) {
      setLoading(false)
      return
    }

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
    // If we have cached data, skip the immediate fetch (interval will refresh it)
    const cached = location ? getClientCachedWeather(location) : null
    if (cached) {
      setWeather(cached)
      setLoading(false)
    } else {
      fetchWeather()
    }
    const interval = setInterval(fetchWeather, REFRESH_INTERVAL)
    return () => clearInterval(interval)
  }, [fetchWeather, location])

  if (!location) {
    return <span className="text-muted-foreground text-sm">No location set</span>
  }

  if (loading) {
    return (
      <span className="text-muted-foreground text-sm animate-pulse" aria-label="Loading weather">
        -- &deg;F
      </span>
    )
  }

  if (error || !weather) {
    return (
      <span className="text-muted-foreground text-sm" aria-label="Weather unavailable">
        &#9728;&#65039; --&deg;
      </span>
    )
  }

  return (
    <span
      className="flex items-center gap-1 text-sm"
      title={`${weather.current.condition.description} - Feels like ${weather.current.feels_like}\u00B0F`}
    >
      <span aria-hidden="true">{weather.current.emoji}</span>
      <span>{weather.current.temp}&deg;F</span>
      <span className="text-muted-foreground text-xs hidden sm:inline">
        H:{weather.current.temp_max}&deg; L:{weather.current.temp_min}&deg;
      </span>
    </span>
  )
}
