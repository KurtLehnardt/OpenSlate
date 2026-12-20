import { describe, expect, it } from 'vitest'
import { parseForecast, parsePlaces } from './parse'
import { FORECAST_FIXTURE, GEOCODING_FIXTURE } from './testing/fixtures'

describe('R12 forecast parsing', () => {
  it('reads the recorded forecast into rounded days', () => {
    const days = parseForecast(FORECAST_FIXTURE)
    expect(days).toHaveLength(7)
    expect(days?.[0]).toEqual({ date: '2026-12-20', code: 0, high: 54, low: 38 })
    expect(days?.[3]).toEqual({ date: '2026-12-23', code: 71, high: 31, low: 19 })
  })

  it('keeps at most 7 days', () => {
    const n = 20
    const json = {
      daily: {
        time: Array.from({ length: n }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`),
        weather_code: Array(n).fill(1),
        temperature_2m_max: Array(n).fill(40),
        temperature_2m_min: Array(n).fill(30),
      },
    }
    expect(parseForecast(json)).toHaveLength(7)
  })

  it('skips a day with a missing or bad value and keeps the rest', () => {
    const json = structuredClone(FORECAST_FIXTURE) as unknown as { daily: Record<string, unknown[]> }
    json.daily.temperature_2m_max[1] = null
    json.daily.weather_code[2] = 'x'
    json.daily.time[3] = '2026-13-45'
    const days = parseForecast(json)
    expect(days?.map((d) => d.date)).toEqual(['2026-12-20', '2026-12-24', '2026-12-25', '2026-12-26'])
  })

  it('keeps a day with an unknown but numeric code, so it shows the fallback icon', () => {
    const json = structuredClone(FORECAST_FIXTURE) as unknown as { daily: Record<string, unknown[]> }
    json.daily.weather_code[0] = 123
    expect(parseForecast(json)?.[0].code).toBe(123)
  })

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['an array', []],
    ['no daily', {}],
    ['daily not an object', { daily: 4 }],
    ['an error reply', { error: true, reason: 'Latitude must be in range of -90 to 90°.' }],
    ['arrays missing', { daily: { time: ['2026-12-20'] } }],
    ['time not an array', { daily: { time: 'x', weather_code: [], temperature_2m_max: [], temperature_2m_min: [] } }],
    ['an empty forecast', { daily: { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [] } }],
    ['arrays of different length', { daily: { time: ['2026-12-20', '2026-12-21'], weather_code: [1], temperature_2m_max: [1, 2], temperature_2m_min: [1, 2] } }],
    ['every value junk', { daily: { time: ['x'], weather_code: [1], temperature_2m_max: [1], temperature_2m_min: [1] } }],
  ])('returns null for %s', (_name, json) => {
    expect(parseForecast(json)).toBeNull()
  })

  it('refuses temperatures that cannot be real', () => {
    const json = { daily: { time: ['2026-12-20'], weather_code: [1], temperature_2m_max: [9999], temperature_2m_min: [1] } }
    expect(parseForecast(json)).toBeNull()
  })

  it('reads a high that is lower than the low as given (the source is trusted for order)', () => {
    const json = { daily: { time: ['2026-12-20'], weather_code: [1], temperature_2m_max: [10], temperature_2m_min: [20] } }
    expect(parseForecast(json)).toEqual([{ date: '2026-12-20', code: 1, high: 10, low: 20 }])
  })
})

describe('R3 place parsing', () => {
  it('reads the recorded results into labelled places with 2 decimal coordinates', () => {
    const places = parsePlaces(GEOCODING_FIXTURE)
    expect(places).toEqual([
      { name: 'Denver, Colorado, United States', lat: 39.74, lon: -104.98 },
      { name: 'Denver, Iowa, United States', lat: 42.26, lon: -92.07 },
      { name: 'Denver, Peru', lat: -12.1, lon: -77 },
    ])
  })

  it('returns an empty list when there are no results', () => {
    expect(parsePlaces({ generationtime_ms: 0.4 })).toEqual([])
    expect(parsePlaces({ results: [] })).toEqual([])
    expect(parsePlaces(null)).toEqual([])
    expect(parsePlaces('x')).toEqual([])
  })

  it('keeps at most 5 places and drops duplicates of the same label and spot', () => {
    const r = { name: 'Paris', latitude: 48.85, longitude: 2.35, country: 'France', admin1: 'Île-de-France' }
    const results = [r, { ...r }, ...Array.from({ length: 10 }, (_, i) => ({ name: `Paris ${i}`, latitude: i, longitude: i, country: 'France' }))]
    const places = parsePlaces({ results })
    expect(places).toHaveLength(5)
    expect(places.filter((p) => p.name === 'Paris, Île-de-France, France')).toHaveLength(1)
  })

  it('skips an entry with no name, a bad coordinate or a coordinate out of range', () => {
    const results = [
      { latitude: 1, longitude: 1 },
      { name: 'A', latitude: 'x', longitude: 1 },
      { name: 'B', latitude: 91, longitude: 1 },
      { name: 'C', latitude: 1, longitude: 181 },
      { name: 'D', latitude: NaN, longitude: 1 },
      null,
      7,
      { name: 'Good', latitude: 1.234, longitude: 2.346 },
    ]
    expect(parsePlaces({ results })).toEqual([{ name: 'Good', lat: 1.23, lon: 2.35 }])
  })

  it('trims and shortens a very long name and does not repeat the name as its own region', () => {
    const long = 'x'.repeat(500)
    const [p] = parsePlaces({ results: [{ name: long, latitude: 1, longitude: 1 }] })
    expect(p.name.length).toBeLessThanOrEqual(120)
    const [q] = parsePlaces({ results: [{ name: ' Berlin ', admin1: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.41 }] })
    expect(q.name).toBe('Berlin, Germany')
  })

  it('keeps no field other than name, lat and lon', () => {
    const [p] = parsePlaces(GEOCODING_FIXTURE)
    expect(Object.keys(p).sort()).toEqual(['lat', 'lon', 'name'])
  })
})

describe('the forecast time zone', () => {
  it('reads the place zone from the answer', async () => {
    const { parseForecastResponse } = await import('./parse')
    expect(parseForecastResponse(FORECAST_FIXTURE)?.zone).toEqual({ name: 'America/Denver', offsetSeconds: -25200 })
    expect(parseForecastResponse({ ...FORECAST_FIXTURE, timezone: 5, utc_offset_seconds: 'x' })?.zone).toEqual({ name: null, offsetSeconds: null })
    expect(parseForecastResponse({ hello: 1 })).toBeNull()
  })
})
