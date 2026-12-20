/** The key of a subscribed occurrence (`ics:<subscription id>:<uid>:<start ISO>`) and the route that opens it. Never holds an address. */
import type { ExternalEvent } from '../types'

export function icsEventRoute(key: string): string {
  return `/event/external?key=${encodeURIComponent(key)}`
}

export function routeForIcsEvent(event: ExternalEvent): string {
  return icsEventRoute(event.key)
}

/** The parts of a key, or null when it is not an ics key. The UID may itself contain colons. */
export function parseIcsKey(key: string): { sourceId: string; uid: string; startISO: string } | null {
  const m = /^ics:([^:]+):(.+):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/s.exec(key)
  return m ? { sourceId: m[1], uid: m[2], startISO: m[3] } : null
}
