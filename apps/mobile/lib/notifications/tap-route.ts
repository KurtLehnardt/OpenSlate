/**
 * Where a tapped notification should take the user, and a guard so one tap
 * is routed once: on a cold start the same response can arrive both from
 * getLastNotificationResponse() and from the response listener, and the
 * "last response" survives until cleared.
 */

/** The route for a notification's data: data.url, else the event for data.eventId, else null. */
export function notificationTapTarget(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (typeof d.url === 'string' && d.url.startsWith('/')) return d.url
  if (typeof d.eventId === 'string' && d.eventId) return `/event/${encodeURIComponent(d.eventId)}`
  return null
}

/** The slice of an expo-notifications NotificationResponse this needs. */
export interface TapResponse {
  actionIdentifier?: string
  notification: { date?: number; request: { identifier: string; content: { data?: unknown } } }
}

/** A stable key for one tap of one delivered notification. */
export function tapKey(r: TapResponse): string {
  return `${r.notification.request.identifier}@${r.notification.date ?? ''}#${r.actionIdentifier ?? ''}`
}

/**
 * Returns a function that yields the route for a response the first time it
 * sees that response, and null for a response already handled (or one with
 * no route).
 */
export function createTapRouter(): (r: TapResponse | null | undefined) => string | null {
  const seen = new Set<string>()
  return (r) => {
    if (!r) return null
    const key = tapKey(r)
    if (seen.has(key)) return null
    seen.add(key)
    return notificationTapTarget(r.notification.request.content.data)
  }
}
