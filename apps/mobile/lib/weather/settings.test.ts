import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS } = await import('../db/backup')
const { canSearch, DEFAULT_WEATHER_SETTINGS, effectiveUnit, loadWeatherSettings, parseWeatherSettings, roundCoord, saveWeatherSettings } = await import('./settings')

describe('R1 and R6 weather settings', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('is off with no place and no unit choice by default', async () => {
    expect(await loadWeatherSettings(db)).toEqual({ enabled: false, unit: null, place: null })
    expect(DEFAULT_WEATHER_SETTINGS).toEqual({ enabled: false, unit: null, place: null })
  })

  it('round trips, and stores the coordinates rounded to 2 decimals and nothing else about the place', async () => {
    const saved = await saveWeatherSettings(db, { enabled: true, unit: 'f', place: { name: 'Denver, Colorado, United States', lat: 39.73915, lon: -104.9847 } })
    expect(saved.place).toEqual({ name: 'Denver, Colorado, United States', lat: 39.74, lon: -104.98 })
    expect(await loadWeatherSettings(db)).toEqual(saved)
    const raw = JSON.parse((await kvGet(db, KV_KEYS.weatherSettings)) as string)
    expect(Object.keys(raw).sort()).toEqual(['enabled', 'place', 'unit'])
    expect(Object.keys(raw.place).sort()).toEqual(['lat', 'lon', 'name'])
  })

  it('turning it on without a place is stored as given, so Settings can ask for a place', async () => {
    expect(await saveWeatherSettings(db, { enabled: true, unit: null, place: null })).toEqual({ enabled: true, unit: null, place: null })
  })

  it('an unusable save is stored as the default', async () => {
    const saved = await saveWeatherSettings(db, { enabled: 'yes', unit: 'kelvin', place: { name: '', lat: 1, lon: 1 } } as never)
    expect(saved).toEqual({ enabled: false, unit: null, place: null })
  })

  it('uses the explicit unit, or the device default when none was chosen', () => {
    expect(effectiveUnit({ enabled: true, unit: 'c', place: null }, 'f')).toBe('c')
    expect(effectiveUnit({ enabled: true, unit: null, place: null }, 'f')).toBe('f')
  })

  it('rounds coordinates to 2 decimals', () => {
    expect(roundCoord(39.73915)).toBe(39.74)
    expect(roundCoord(-104.9847)).toBe(-104.98)
    expect(Object.is(roundCoord(-0.001), -0)).toBe(false)
  })

  describe('a stored value from a backup or an older build is never trusted', () => {
    it.each([
      ['not JSON', 'banana'],
      ['null', 'null'],
      ['an array', '[]'],
      ['a number', '5'],
      ['enabled as a string', '{"enabled":"true","unit":"f","place":null}'],
    ])('%s reads as off', (_n, raw) => {
      expect(parseWeatherSettings(raw).enabled).toBe(false)
    })

    it('a bad unit drops only the unit', () => {
      expect(parseWeatherSettings('{"enabled":true,"unit":"k","place":{"name":"A","lat":1,"lon":2}}')).toEqual({ enabled: true, unit: null, place: { name: 'A', lat: 1, lon: 2 } })
    })

    it.each([
      ['latitude out of range', { name: 'A', lat: 91, lon: 0 }],
      ['longitude out of range', { name: 'A', lat: 0, lon: -181 }],
      ['numbers as text', { name: 'A', lat: '1', lon: '2' }],
      ['an empty name', { name: '  ', lat: 1, lon: 2 }],
      ['no name', { lat: 1, lon: 2 }],
      ['a name that is not text', { name: 5, lat: 1, lon: 2 }],
    ])('a place with %s is dropped', (_n, place) => {
      expect(parseWeatherSettings(JSON.stringify({ enabled: true, unit: 'c', place }))).toEqual({ enabled: true, unit: 'c', place: null })
    })

    it('rounds an over-precise stored place, shortens a very long name, and ignores extra fields', () => {
      const s = parseWeatherSettings(JSON.stringify({ enabled: true, unit: 'c', place: { name: 'x'.repeat(500), lat: 1.23456, lon: 2.34567, timezone: 'Europe/Paris' }, extra: 1 }))
      expect(s.place?.lat).toBe(1.23)
      expect(s.place?.lon).toBe(2.35)
      expect(s.place?.name.length).toBeLessThanOrEqual(120)
      expect(Object.keys(s.place!).sort()).toEqual(['lat', 'lon', 'name'])
      expect(Object.keys(s).sort()).toEqual(['enabled', 'place', 'unit'])
    })

    it('reads null as the default', () => {
      expect(parseWeatherSettings(null)).toEqual({ enabled: false, unit: null, place: null })
    })
  })

  describe('R6 and R7 backups', () => {
    it('the settings travel with a backup and the forecast cache does not', () => {
      expect([...BACKUP_KV_KEYS]).toContain(KV_KEYS.weatherSettings)
      expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.weatherCache)
    })

    it('uses the documented key names', () => {
      expect(KV_KEYS.weatherSettings).toBe('weather.settings')
      expect(KV_KEYS.weatherCache).toBe('weather.cache')
    })

    it('a key with junk in a restored backup still reads safely', async () => {
      await kvSet(db, KV_KEYS.weatherSettings, '{"enabled":true,"place":{"name":"A","lat":"x","lon":1}}')
      expect(await loadWeatherSettings(db)).toEqual({ enabled: true, unit: null, place: null })
    })
  })

  describe('canSearch', () => {
    it('sends nothing while Weather is off, however long the query', () => {
      expect(canSearch({ enabled: false }, 'Denver')).toBe(false)
    })
    it('allows a query of 2 or more characters while Weather is on', () => {
      expect(canSearch({ enabled: true }, 'Denver')).toBe(true)
      expect(canSearch({ enabled: true }, ' D ')).toBe(false)
      expect(canSearch({ enabled: true }, '')).toBe(false)
    })
  })
})
