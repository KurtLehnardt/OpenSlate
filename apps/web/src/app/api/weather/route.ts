import { NextRequest, NextResponse } from 'next/server'
import { getWeatherData } from '@/lib/weather'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

// In-memory cache: weather data doesn't change frequently (15-min TTL)
const weatherCache = new Map<string, { data: unknown; expiresAt: number }>()
const CACHE_TTL_MS = 15 * 60 * 1000 // 15 minutes

function getCachedWeather(location: string): unknown | null {
  const entry = weatherCache.get(location)
  if (entry && Date.now() < entry.expiresAt) {
    return entry.data
  }
  if (entry) {
    weatherCache.delete(location)
  }
  return null
}

function setCachedWeather(location: string, data: unknown): void {
  // Evict stale entries if cache grows too large
  if (weatherCache.size > 100) {
    const now = Date.now()
    for (const [key, entry] of weatherCache) {
      if (now >= entry.expiresAt) weatherCache.delete(key)
    }
  }
  weatherCache.set(location, { data, expiresAt: Date.now() + CACHE_TTL_MS })
}

export async function GET(request: NextRequest) {
  // Auth check
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const { searchParams } = request.nextUrl
  const location = searchParams.get('location')

  if (!location) {
    return NextResponse.json({ error: 'location query parameter is required' }, { status: 400 })
  }

  try {
    // Check in-memory cache first
    const cached = getCachedWeather(location)
    if (cached) {
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
          'X-Cache': 'HIT',
        },
      })
    }

    const data = await getWeatherData(location)
    setCachedWeather(location, data)

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
        'X-Cache': 'MISS',
      },
    })
  } catch (error) {
    console.error('Weather API route error:', error)
    return NextResponse.json({ error: 'Failed to fetch weather data' }, { status: 500 })
  }
}
