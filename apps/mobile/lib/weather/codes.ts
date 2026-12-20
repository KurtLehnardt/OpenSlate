/**
 * WMO weather codes (the numbers Open-Meteo returns as weather_code) mapped to a plain label and an
 * icon from the Ionicons set the app already uses. The labels are lower case so they read well in
 * the middle of a sentence ("Tuesday, light rain, high 48, low 39"); the screen capitalises the first
 * letter where a label starts a line.
 */

export const WEATHER_ICONS = ['sunny', 'partly-sunny', 'cloud', 'cloudy', 'rainy', 'snow', 'thunderstorm', 'cloud-outline'] as const
export type WeatherIconName = (typeof WEATHER_ICONS)[number]

export interface Condition {
  label: string
  icon: WeatherIconName
}

export const UNKNOWN_CONDITION: Condition = { label: 'unknown conditions', icon: 'cloud-outline' }

const TABLE: Record<number, Condition> = {
  0: { label: 'sunny', icon: 'sunny' },
  1: { label: 'mostly sunny', icon: 'sunny' },
  2: { label: 'partly cloudy', icon: 'partly-sunny' },
  3: { label: 'overcast', icon: 'cloud' },
  45: { label: 'fog', icon: 'cloudy' },
  48: { label: 'freezing fog', icon: 'cloudy' },
  51: { label: 'light drizzle', icon: 'rainy' },
  53: { label: 'drizzle', icon: 'rainy' },
  55: { label: 'heavy drizzle', icon: 'rainy' },
  56: { label: 'light freezing drizzle', icon: 'rainy' },
  57: { label: 'freezing drizzle', icon: 'rainy' },
  61: { label: 'light rain', icon: 'rainy' },
  63: { label: 'rain', icon: 'rainy' },
  65: { label: 'heavy rain', icon: 'rainy' },
  66: { label: 'light freezing rain', icon: 'rainy' },
  67: { label: 'freezing rain', icon: 'rainy' },
  71: { label: 'light snow', icon: 'snow' },
  73: { label: 'snow', icon: 'snow' },
  75: { label: 'heavy snow', icon: 'snow' },
  77: { label: 'snow grains', icon: 'snow' },
  80: { label: 'light rain showers', icon: 'rainy' },
  81: { label: 'rain showers', icon: 'rainy' },
  82: { label: 'heavy rain showers', icon: 'rainy' },
  85: { label: 'light snow showers', icon: 'snow' },
  86: { label: 'heavy snow showers', icon: 'snow' },
  95: { label: 'thunderstorm', icon: 'thunderstorm' },
  96: { label: 'thunderstorm with hail', icon: 'thunderstorm' },
  97: { label: 'heavy thunderstorm', icon: 'thunderstorm' },
  99: { label: 'thunderstorm with heavy hail', icon: 'thunderstorm' },
}

/** The condition for a WMO code; a code that is not in the table (or not a number) is the neutral fallback. */
export function describeCode(code: unknown): Condition {
  if (typeof code !== 'number' || !Number.isInteger(code)) return UNKNOWN_CONDITION
  return Object.prototype.hasOwnProperty.call(TABLE, code) ? TABLE[code] : UNKNOWN_CONDITION
}
