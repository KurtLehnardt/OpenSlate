import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { STALE_AFTER_MS, cacheFits, isFresh, loadWeatherCache, parseWeatherCache, saveWeatherCache } = await import('./cache')

const DAYS = [{ date: '2026-12-20', code: 0, high: 54, low: 38 }]
const PLACE = { name: 'Denver', lat: 39.74, lon: -104.98 }
const CACHE = { fetchedAt: 1_000_000, lat: 39.74, lon: -104.98, unit: 'f' as const, days: DAYS, zone: { name: 'America/Denver', offsetSeconds: -25200 } }

describe('R7 forecast cache', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('is empty until something is saved', async () => {
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('round trips', async () => {
    await saveWeatherCache(db, CACHE)
    expect(await loadWeatherCache(db)).toEqual(CACHE)
  })

  it('is one hour', () => {
    expect(STALE_AFTER_MS).toBe(60 * 60 * 1000)
  })

  it('is fresh up to but not including one hour, stale after, and stale when the clock moved back', () => {
    expect(isFresh(CACHE, CACHE.fetchedAt)).toBe(true)
    expect(isFresh(CACHE, CACHE.fetchedAt + STALE_AFTER_MS - 1)).toBe(true)
    expect(isFresh(CACHE, CACHE.fetchedAt + STALE_AFTER_MS)).toBe(false)
    expect(isFresh(CACHE, CACHE.fetchedAt - 1)).toBe(false)
  })

  it('fits only the same place, whatever the unit', () => {
    expect(cacheFits(CACHE, PLACE)).toBe(true)
    expect(cacheFits({ ...CACHE, unit: 'c' }, PLACE)).toBe(true)
    expect(cacheFits(CACHE, { ...PLACE, lat: 40 })).toBe(false)
    expect(cacheFits(CACHE, { ...PLACE, lon: -105 })).toBe(false)
    expect(cacheFits(CACHE, null)).toBe(false)
    expect(cacheFits(null, PLACE)).toBe(false)
  })

  it('reads a cache saved without a zone, and drops a junk zone', () => {
    const { zone: _z, ...old } = CACHE
    expect(parseWeatherCache(JSON.stringify(old))?.zone).toBeNull()
    expect(parseWeatherCache(JSON.stringify({ ...CACHE, zone: { name: '../x', offsetSeconds: 1e9 } }))?.zone).toEqual({ name: null, offsetSeconds: null })
  })

  it('stores no place name, only the numbers it needs', async () => {
    await saveWeatherCache(db, CACHE)
    const raw = JSON.parse((await kvGet(db, KV_KEYS.weatherCache)) as string)
    expect(Object.keys(raw).sort()).toEqual(['days', 'fetchedAt', 'lat', 'lon', 'unit', 'zone'])
  })

  it.each([
    ['not JSON', 'x'],
    ['null', 'null'],
    ['no days', JSON.stringify({ ...CACHE, days: [] })],
    ['a bad unit', JSON.stringify({ ...CACHE, unit: 'k' })],
    ['a bad time', JSON.stringify({ ...CACHE, fetchedAt: 'now' })],
    ['a bad day', JSON.stringify({ ...CACHE, days: [{ date: 'x', code: 1, high: 1, low: 1 }] })],
    ['a bad coordinate', JSON.stringify({ ...CACHE, lat: 200 })],
  ])('%s reads as no cache', async (_n, raw) => {
    expect(parseWeatherCache(raw)).toBeNull()
    await kvSet(db, KV_KEYS.weatherCache, raw)
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('keeps at most 7 days when reading', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, code: 1, high: 1, low: 0 }))
    expect(parseWeatherCache(JSON.stringify({ ...CACHE, days: many }))?.days).toHaveLength(7)
  })
})
