/** Recorded-shape answers from Open-Meteo, trimmed to the fields the app reads. */

export const FORECAST_FIXTURE = {
  latitude: 39.74,
  longitude: -104.98,
  timezone: 'America/Denver',
  utc_offset_seconds: -25200,
  daily_units: { time: 'iso8601', weather_code: 'wmo code', temperature_2m_max: '°F', temperature_2m_min: '°F' },
  daily: {
    time: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'],
    weather_code: [0, 2, 61, 71, 95, 3, 45],
    temperature_2m_max: [53.6, 49.2, 47.5, 31.1, 40, 42.4, 45],
    temperature_2m_min: [37.9, 30.2, 33.8, 18.5, 25, 28.7, 30],
  },
}

export const GEOCODING_FIXTURE = {
  results: [
    { id: 5419384, name: 'Denver', latitude: 39.73915, longitude: -104.9847, country_code: 'US', timezone: 'America/Denver', country: 'United States', admin1: 'Colorado' },
    { id: 4853828, name: 'Denver', latitude: 42.26, longitude: -92.07, country_code: 'US', country: 'United States', admin1: 'Iowa' },
    { id: 3, name: 'Denver', latitude: -12.1, longitude: -77.0, country: 'Peru' },
  ],
  generationtime_ms: 0.7,
}
