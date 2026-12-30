/**
 * "Change it": the event that was read out, on its way to the event form. It went through the native side as text, so it
 * is checked before the form gets it.
 */
import { isWallClock } from '../wallclock'
import type { EventDraft } from './types'

/** The command and its event. The file of the command waits until the form is saved. */
export interface EventToChange {
  id: string
  event: EventDraft
}

export function readEventToChange(payload: string): EventToChange | null {
  try {
    const { id, event } = JSON.parse(payload) as { id: unknown; event: unknown }
    const { title, start, end, allDay } = JSON.parse(String(event)) as Record<string, unknown>
    if (typeof id !== 'string' || typeof title !== 'string' || typeof allDay !== 'boolean') return null
    if (typeof start !== 'string' || typeof end !== 'string' || !isWallClock(start) || !isWallClock(end)) return null
    return { id, event: { title, start, end, allDay } }
  } catch {
    return null
  }
}
