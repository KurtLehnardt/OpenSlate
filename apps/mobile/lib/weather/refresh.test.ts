import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { loadWeatherCache, saveWeatherCache, STALE_AFTER_MS } = await import('./cache')
const { saveWeatherSettings } = await import('./settings')
const { createWeatherRefresher } = await import('./refresh')

const DAYS = [{ date: '2026-12-20', code: 0, high: 54, low: 38 }]
const PLACE = { name: 'Denver', lat: 39.74, lon: -104.98 }
const NOW = 5_000_000_000

describe('R10 and R11 refresh', () => {
  let db: ReturnType<typeof openNodeDriver>
  let now: number
  const getForecast = vi.fn()
  const make = () => createWeatherRefresher({ d: db, client: { getForecast }, now: () => now, deviceUnit: 'f' })
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    now = NOW
    getForecast.mockReset()
    getForecast.mockResolvedValue({ ok: true, days: DAYS })
  })
  afterEach(() => db.close())

  it('does nothing while weather is off, even with a place', async () => {
    await saveWeatherSettings(db, { enabled: false, unit: null, place: PLACE })
    expect(await make().refresh()).toEqual({ status: 'off' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('does nothing while weather is on but no place is chosen', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: null })
    expect(await make().refresh()).toEqual({ status: 'off' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('fetches when there is no cache, and saves it with the time and the device unit default', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: PLACE })
    expect(await make().refresh()).toEqual({ status: 'updated' })
    expect(getForecast).toHaveBeenCalledWith({ lat: 39.74, lon: -104.98 }, 'f', expect.any(Object))
    expect(await loadWeatherCache(db)).toEqual({ fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS })
  })

  it('uses the chosen unit over the device default', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await make().refresh()
    expect(getForecast).toHaveBeenCalledWith(expect.anything(), 'c', expect.anything())
  })

  it('does not fetch when the cache is under an hour old and fits', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW - STALE_AFTER_MS + 1, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS })
    expect(await make().refresh()).toEqual({ status: 'fresh' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('fetches when the cache is an hour old', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW - STALE_AFTER_MS, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS })
    expect((await make().refresh()).status).toBe('updated')
    expect(getForecast).toHaveBeenCalledTimes(1)
  })

  it('fetches when the cache is for another place or unit, even if it is fresh', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS })
    expect((await make().refresh()).status).toBe('updated')
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 10, lon: 10, unit: 'c', days: DAYS })
    now += 1
    expect((await make().refresh()).status).toBe('updated')
  })

  it('fetches under force even when fresh', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS })
    expect((await make().refresh({ force: true })).status).toBe('updated')
  })

  it('keeps the old cache when the fetch fails, and says it failed', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const old = { fetchedAt: NOW - 2 * STALE_AFTER_MS, lat: 39.74, lon: -104.98, unit: 'f' as const, days: DAYS }
    await saveWeatherCache(db, old)
    getForecast.mockResolvedValue({ ok: false, code: 'offline', message: 'You appear to be offline.' })
    expect(await make().refresh()).toEqual({ status: 'failed', code: 'offline', message: 'You appear to be offline.' })
    expect(await loadWeatherCache(db)).toEqual(old)
  })

  it('reports a cancel as cancelled and keeps the cache', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockResolvedValue({ ok: false, code: 'cancelled', message: 'Cancelled.' })
    expect((await make().refresh()).status).toBe('cancelled')
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('never throws when the database or client does', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockRejectedValue(new Error('boom'))
    expect((await make().refresh()).status).toBe('failed')
  })

  it('two refreshes at once make one request', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const r = make()
    const [a, b] = await Promise.all([r.refresh(), r.refresh()])
    expect(a).toEqual({ status: 'updated' })
    expect(b).toEqual({ status: 'updated' })
    expect(getForecast).toHaveBeenCalledTimes(1)
  })

  it('does not save a forecast that arrives after the settings changed to another place', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockImplementation(async () => {
      await saveWeatherSettings(db, { enabled: true, unit: 'f', place: { name: 'Paris', lat: 48.85, lon: 2.35 } })
      return { ok: true, days: DAYS }
    })
    expect((await make().refresh()).status).toBe('stale')
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('does not save a forecast that arrives after weather was turned off', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockImplementation(async () => {
      await saveWeatherSettings(db, { enabled: false, unit: 'f', place: PLACE })
      return { ok: true, days: DAYS }
    })
    expect((await make().refresh()).status).toBe('stale')
    expect(await loadWeatherCache(db)).toBeNull()
  })
})
