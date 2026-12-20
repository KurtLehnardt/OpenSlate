/**
 * What the user picked for a list item earlier in this visit, kept in memory only.
 *
 * Kroger's Acceptable Use rules forbid "storing data derived from items added to a customer's
 * cart" and allow only "temporarily storing or caching data for displaying items added to a cart"
 * that is "terminated when a user closes the application". So this map is never written to the
 * database, the Keychain or a file, and it is emptied when the app leaves the foreground
 * (forgetWhenLeaving) and after a send.
 */
export interface ChoiceMemory {
  get(itemText: string): string | undefined
  set(itemText: string, upc: string): void
  clear(): void
  readonly size: number
}

const key = (itemText: string) => itemText.trim().toLowerCase().replace(/\s+/g, ' ')

export function createChoiceMemory(): ChoiceMemory {
  const map = new Map<string, string>()
  return {
    get: (t) => map.get(key(t)),
    set: (t, upc) => void map.set(key(t), upc),
    clear: () => map.clear(),
    get size() {
      return map.size
    },
  }
}

/** Call with each app state change: anything but the foreground ends the visit, so the choices are dropped. */
export function forgetWhenLeaving(state: string, memory: ChoiceMemory): void {
  if (state !== 'active') memory.clear()
}

/** The one memory the send screen uses. */
export const choiceMemory: ChoiceMemory = createChoiceMemory()
