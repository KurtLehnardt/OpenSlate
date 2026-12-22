/**
 * Version stamps (docs/specs/household-sync.md 8.3).
 *
 * Each version of a row carries a stamp '<time>|<device_id>', where time is an
 * ISO-8601 UTC instant with milliseconds. When a device pushes a row it sets
 * time = max(row.updated_at, previous stamp time + 1 ms), the previous stamp
 * being the one this device stored in sync_records for that row (the version
 * the edit replaced). Stamps compare as strings: the time first (fixed width),
 * then the device id as the tie-break. The + 1 ms makes the stamp a per-row
 * hybrid logical clock: an edit always outranks the version it was made on,
 * even when this device's clock is behind the device that wrote that version.
 */

/** The earliest stamp time, used for a row whose updated_at is not an ISO-8601 UTC instant. */
export const EPOCH_ISO = '1970-01-01T00:00:00.000Z'

const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** True for '2026-12-05T17:04:11.123Z' (a real instant in the stored timestamp shape). */
export function isIsoMs(v: unknown): v is string {
  return typeof v === 'string' && ISO_MS.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v
}

/** True for a well-formed stamp: an ISO-8601 UTC instant with milliseconds, '|', a device id without '|'. */
export function isStamp(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const bar = v.indexOf('|')
  if (bar !== 24) return false
  const device = v.slice(25)
  return isIsoMs(v.slice(0, 24)) && device.length > 0 && device.length <= 100 && !device.includes('|')
}

export function makeStamp(time: string, deviceId: string): string {
  return `${time}|${deviceId}`
}

/** The time part of a stamp. */
export function stampTime(stamp: string): string {
  return stamp.slice(0, 24)
}

/** The device id part of a stamp ('' when `stamp` is not a stamp). */
export function stampDevice(stamp: string): string {
  return isStamp(stamp) ? stamp.slice(25) : ''
}

/** `iso` plus `ms` milliseconds, as ISO-8601 UTC. */
export function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString()
}

/** The later of two ISO-8601 UTC instants (same shape, so string order is time order). */
export function maxIso(a: string, b: string): string {
  return a >= b ? a : b
}

/**
 * The stamp this device gives a version of a row: max(updated_at, previous
 * stamp time + 1 ms) with this device's id. `previous` is the stamp stored in
 * sync_records for the row (null when there is none).
 */
export function nextStamp(updatedAt: unknown, previous: string | null | undefined, deviceId: string): string {
  let time = isIsoMs(updatedAt) ? updatedAt : EPOCH_ISO
  if (previous && isStamp(previous)) time = maxIso(time, addMs(stampTime(previous), 1))
  return makeStamp(time, deviceId)
}

/** Negative, zero or positive, as `a` is older than, equal to or newer than `b`. */
export function compareStamps(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
