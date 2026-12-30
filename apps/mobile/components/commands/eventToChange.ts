/** The event of a command that a person wants to change in the form first. The form is EventToChangeForm.tsx. */
import type { EventToChange } from '../../lib/commands/event-form'

let wanted: EventToChange | null = null
const listeners = new Set<() => void>()

/** For useSyncExternalStore. The last one that was asked for counts. */
export const eventToChange = {
  get: (): EventToChange | null => wanted,
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  },
  set(next: EventToChange | null): void {
    if (next === wanted) return
    wanted = next
    for (const fn of [...listeners]) fn()
  },
}
