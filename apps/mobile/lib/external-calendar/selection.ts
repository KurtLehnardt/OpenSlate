/**
 * The subscribed event the user tapped, handed to the read-only detail screen.
 * It lives in memory only (nothing about an event, and never an address, goes
 * into a route), so the detail shows "no longer available" after a cold start.
 */
import type { ExternalCalendarEvent } from './convert'

let selected: ExternalCalendarEvent | null = null

export function selectExternalEvent(event: ExternalCalendarEvent | null): void {
  selected = event
}

export function getSelectedExternalEvent(): ExternalCalendarEvent | null {
  return selected
}
