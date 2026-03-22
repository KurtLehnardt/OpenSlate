'use client'

import { useEffect, useState, useCallback } from 'react'
import type { WeatherData } from '@/lib/weather'

interface WeatherWidgetProps {
  location?: string | null
}

const REFRESH_INTERVAL = 15 * 60 * 1000 // 15 minutes

export function WeatherWidget({ location }: WeatherWidgetProps) {
  const [weather, setWeather] = useState<WeatherData | null>(null)
  const [loading, setLoading] = useState(true)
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
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [location])

  useEffect(() => {
    fetchWeather()
    const interval = setInterval(fetchWeather, REFRESH_INTERVAL)
    return () => clearInterval(interval)
  }, [fetchWeather])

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
