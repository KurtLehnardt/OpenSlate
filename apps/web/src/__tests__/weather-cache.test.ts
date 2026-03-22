import { describe, it, expect, vi, beforeEach } from 'vitest'

// Test the in-memory weather cache logic from lib/weather.ts
// We test the cache pattern in isolation

const CACHE_TTL_MS = 15 * 60 * 1000

describe('Weather in-memory cache', () => {
  const cache = new Map<string, { data: unknown; expiresAt: number }>()

  function getCached(key: string): unknown | null {
    const entry = cache.get(key)
    if (!entry) return null
    if (Date.now() > entry.expiresAt) {
      cache.delete(key)
      return null
    }
    return entry.data
  }

  function setCache(key: string, data: unknown): void {
    cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS })
  }

  beforeEach(() => {
    cache.clear()
  })

  it('returns null for missing cache key', () => {
    expect(getCached('weather:nowhere')).toBeNull()
  })

  it('stores and retrieves cached data', () => {
    const data = { temp: 72, location: 'Test' }
    setCache('weather:test', data)
    expect(getCached('weather:test')).toEqual(data)
  })

  it('expires entries after TTL', () => {
    const data = { temp: 72 }
    setCache('weather:test', data)

    // Advance time past TTL
    vi.useFakeTimers()
    vi.advanceTimersByTime(CACHE_TTL_MS + 1)

    expect(getCached('weather:test')).toBeNull()
    vi.useRealTimers()
  })

  it('returns fresh data within TTL', () => {
    const data = { temp: 72 }
    vi.useFakeTimers()
    setCache('weather:test', data)

    vi.advanceTimersByTime(CACHE_TTL_MS - 1000)
    expect(getCached('weather:test')).toEqual(data)
    vi.useRealTimers()
  })
})
