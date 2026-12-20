/** Temperature units: the default from the device region, and rounding for display. */

export type TempUnit = 'f' | 'c'

/** Regions that use Fahrenheit for weather: the United States, Liberia and Myanmar. */
const FAHRENHEIT_REGIONS = new Set(['US', 'LR', 'MM'])

/** The default unit for a locale such as en-US (a `_` is accepted too). No region means Celsius. */
export function unitForLocale(locale: string): TempUnit {
  if (typeof locale !== 'string') return 'c'
  const parts = locale.replace(/_/g, '-').split('-').slice(1)
  const region = parts.find((p) => /^[A-Za-z]{2}$/.test(p))
  return region && FAHRENHEIT_REGIONS.has(region.toUpperCase()) ? 'f' : 'c'
}

/** A whole degree, and never minus zero. */
export function roundTemp(n: number): number {
  const r = Math.round(n)
  return r === 0 ? 0 : r
}
