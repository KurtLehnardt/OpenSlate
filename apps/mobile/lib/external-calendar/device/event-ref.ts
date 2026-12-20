/**
 * The reference to one device event occurrence, used as the id in the event
 * detail route (/event/<ref>). EventKit ids can contain ':', '/' and other
 * characters, so the key of an ExternalEvent is never parsed back into parts:
 * the reference carries the id and the occurrence start as JSON.
 */
export interface DeviceEventRef {
  eventId: string
  /** The occurrence's start, a UTC ISO string. */
  start: string
}

const PREFIX = 'ek:'

export function encodeEventRef(ref: DeviceEventRef): string {
  return `${PREFIX}${JSON.stringify({ e: ref.eventId, s: ref.start })}`
}

export function isDeviceEventRef(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

export function parseEventRef(value: string | null | undefined): DeviceEventRef | null {
  if (!isDeviceEventRef(value)) return null
  try {
    const parsed = JSON.parse(value.slice(PREFIX.length)) as { e?: unknown; s?: unknown }
    if (typeof parsed.e !== 'string' || parsed.e === '' || typeof parsed.s !== 'string') return null
    return { eventId: parsed.e, start: parsed.s }
  } catch {
    return null
  }
}
