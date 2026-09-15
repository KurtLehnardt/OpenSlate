import { NextRequest, NextResponse } from 'next/server'
import { getWeatherData } from '@/lib/weather'
import { createClient } from '@/lib/supabase/server'

// In-memory cache: weather data doesn't change frequently (30-min TTL)
const weatherCache = new Map<string, { data: unknown; expiresAt: number }>()
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 minutes — matches lib/weather.ts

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

/**
 * Matches the 30-minute server-side TTL in lib/weather.ts. The previous
 * s-maxage=900 was moot anyway: calling supabase.auth.getUser() first attaches
 * a Set-Cookie to the response, and a response carrying Set-Cookie is never
 * stored by a shared cache — so the CDN hit rate was 0%.
 */
const CDN_CACHE_CONTROL = 'public, s-maxage=1800, stale-while-revalidate=3600'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const location = searchParams.get('location')

  if (!location) {
    return NextResponse.json({ error: 'location query parameter is required' }, { status: 400 })
  }

  try {
    // Serve from the in-memory cache BEFORE authenticating. Weather for a
    // place is not private data, the location is supplied by the caller, and
    // touching Supabase first both cost a round trip per request and poisoned
    // the CDN with a Set-Cookie header.
    const cached = getCachedWeather(location)
    if (cached) {
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': CDN_CACHE_CONTROL,
          'X-Cache': 'HIT',
        },
      })
    }

    // Only an actual upstream fetch needs to be gated — that is the call that
    // consumes OpenWeatherMap quota.
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
    }

    const data = await getWeatherData(location)
    setCachedWeather(location, data)

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': CDN_CACHE_CONTROL,
        'X-Cache': 'MISS',
      },
    })
  } catch (error) {
    console.error('Weather API route error:', error)
    return NextResponse.json({ error: 'Failed to fetch weather data' }, { status: 500 })
  }
}
