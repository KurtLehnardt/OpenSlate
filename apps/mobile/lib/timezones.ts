/**
 * Pure helpers behind the Welcome screen's compact timezone picker: a short
 * list of common zones, a ranked search, readable labels. Validation stays
 * with Intl (canonicalTimeZone): a zone this runtime rejects is never listed.
 */
/**
 * The canonical IANA name for `tz` when this runtime's Intl accepts it
 * ('america/new_york' -> 'America/New_York'), else null.
 */
export function canonicalTimeZone(tz: string): string | null {
  const value = tz.trim()
  if (!value) return null
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
    return typeof resolved === 'string' && resolved.length > 0 ? resolved : value
  } catch {
    return null
  }
}

export function isValidTimeZone(tz: string): boolean {
  return canonicalTimeZone(tz) !== null
}

/**
 * Used when the runtime cannot list its zones (Intl.supportedValuesOf is
 * missing on some Hermes builds). Any valid zone can still be typed.
 */
export const FALLBACK_TIME_ZONES: readonly string[] = [
  'Pacific/Honolulu',
  'America/Anchorage',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Halifax',
  'America/St_Johns',
  'America/Mexico_City',
  'America/Bogota',
  'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires',
  'Atlantic/Reykjavik',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Lisbon',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Amsterdam',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Europe/Athens',
  'Europe/Helsinki',
  'Europe/Istanbul',
  'Europe/Moscow',
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Nairobi',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/Bangkok',
  'Asia/Jakarta',
  'Asia/Singapore',
  'Asia/Manila',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Taipei',
  'Asia/Seoul',
  'Asia/Tokyo',
  'Australia/Perth',
  'Australia/Adelaide',
  'Australia/Brisbane',
  'Australia/Sydney',
  'Pacific/Auckland',
  'UTC',
]

/** Every zone the runtime knows (sorted), always including `include` when it is valid. */
export function timeZoneOptions(include?: string): string[] {
  let zones: string[] = []
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
    if (typeof supported === 'function') zones = supported('timeZone')
  } catch {
    zones = []
  }
  if (zones.length === 0) zones = [...FALLBACK_TIME_ZONES]
  const set = new Set(zones)
  const extra = include ? canonicalTimeZone(include) : null
  if (extra) set.add(extra)
  if (!set.has('UTC')) set.add('UTC')
  return [...set].sort((a, b) => a.localeCompare(b))
}

/** Fixed list the "common zones" are drawn from, most populous first. */
export const COMMON_ZONES: readonly string[] = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
]

/** Rows in the common list, the device zone included. */
export const COMMON_ZONE_LIMIT = 7

/** Search results shown at once. */
export const SEARCH_RESULT_LIMIT = 8

/**
 * `zone` as it should be listed, or null when Intl rejects it. Fixes the case
 * ('america/new_york'), but keeps an alias the runtime would rename
 * ('Asia/Kolkata' resolves to 'Asia/Calcutta' on some ICU builds): the
 * device's own name is what people recognise.
 */
function listedName(zone: string): string | null {
  const canonical = canonicalTimeZone(zone)
  if (canonical === null) return null
  const name = zone.trim()
  return canonical.toLowerCase() === name.toLowerCase() ? canonical : name
}

const regionOf = (zone: string) => zone.split('/')[0] ?? ''

/**
 * The short list shown before searching: the device zone first (when Intl
 * accepts it), then fixed common zones from the device's region (the part
 * before the first "/"), then the remaining common zones, at most `limit`.
 */
export function commonZones(deviceZone: string, limit: number = COMMON_ZONE_LIMIT): string[] {
  const device = listedName(deviceZone)
  const region = device ? regionOf(device) : ''
  const sameRegion = COMMON_ZONES.filter((z) => region !== '' && regionOf(z) === region)
  const rest = COMMON_ZONES.filter((z) => !sameRegion.includes(z))
  const out: string[] = []
  for (const zone of [...(device ? [device] : []), ...sameRegion, ...rest]) {
    const valid = listedName(zone)
    if (valid && !out.includes(valid)) out.push(valid)
    if (out.length >= limit) break
  }
  return out
}

/** Lower-case, no diacritics, underscores and runs of spaces become one space. */
export function normalizeZoneText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim()
}

/** 0 = city starts with the query, 1 = another part starts with it, 2 = substring, null = no match. */
function matchTier(normalizedZone: string, q: string): 0 | 1 | 2 | null {
  const parts = normalizedZone.split('/')
  if ((parts[parts.length - 1] ?? '').startsWith(q)) return 0
  if (normalizedZone.startsWith(q) || parts.some((p) => p.startsWith(q))) return 1
  return normalizedZone.includes(q) ? 2 : null
}

/**
 * Zones matching `query` (a city or region), best first: prefix matches, then
 * substring matches, each group alphabetical. Case, diacritics and "_" versus
 * " " do not matter. At most `limit` results; zones Intl rejects are skipped.
 * A blank query matches nothing. A valid zone typed in full that the list
 * lacks is offered first, so any Intl zone can still be picked.
 */
export function searchZones(
  query: string,
  limit: number = SEARCH_RESULT_LIMIT,
  zones: readonly string[] = timeZoneOptions()
): string[] {
  const q = normalizeZoneText(query)
  if (!q || limit <= 0) return []
  const ranked: { zone: string; tier: number; key: string }[] = []
  for (const zone of zones) {
    const key = normalizeZoneText(zone)
    const tier = matchTier(key, q)
    if (tier !== null) ranked.push({ zone, tier, key })
  }
  ranked.sort((a, b) => a.tier - b.tier || a.key.localeCompare(b.key))
  const out: string[] = []
  const typed = canonicalTimeZone(query.trim().replace(/\s+/g, '_'))
  if (typed && !zones.includes(typed)) out.push(typed)
  for (const { zone } of ranked) {
    if (out.length >= limit) break
    if (!out.includes(zone) && canonicalTimeZone(zone)) out.push(zone)
  }
  return out.slice(0, limit)
}

const prettyZone = (zone: string) => zone.replace(/_/g, ' ')

/** "Mountain Daylight Time" -> "Mountain Time"; names like "GMT-7" carry no words, so null. */
function genericName(name: string | undefined): string | null {
  if (!name || /^(GMT|UTC)[+\-−]/.test(name)) return null
  return name.replace(/\b(Standard|Daylight|Summer)\s+/i, '').trim() || null
}

/**
 * "America/Denver (Mountain Time)": the zone name with underscores as spaces
 * plus Intl's long generic name when this runtime has one. Falls back to the
 * zone name alone (invalid zone, no Intl names, or only an offset like GMT-7).
 */
export function zoneLabel(zone: string, now: Date = new Date()): string {
  const base = prettyZone(zone)
  for (const style of ['longGeneric', 'long'] as const) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        timeZoneName: style as Intl.DateTimeFormatOptions['timeZoneName'],
      }).formatToParts(now)
      const name = genericName(parts.find((p) => p.type === 'timeZoneName')?.value)
      if (name) return `${base} (${name})`
    } catch {
      // Style unsupported (older Hermes) or zone invalid: try the next / fall back.
    }
  }
  return base
}

/**
 * The tallest the picker may be: a share of the window, never more than what
 * is left above the keyboard, never less than two rows so it stays usable.
 */
export function pickerMaxHeight(windowHeight: number, keyboardHeight: number, rowHeight: number): number {
  const visible = Math.max(0, windowHeight - Math.max(0, keyboardHeight))
  const cap = keyboardHeight > 0 ? visible * 0.45 : visible * 0.5
  return Math.round(Math.max(rowHeight * 2, cap))
}
