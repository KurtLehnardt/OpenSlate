/**
 * The back-navigation guard of the review screen. Pure: the screen passes in
 * the navigation event and an Alert-backed confirm.
 */
export interface RemoveEventLike {
  preventDefault(): void
}

/**
 * Handles a beforeRemove event. An imported recipe that is not saved is kept
 * until the user confirms; everything else leaves at once. Returns true when
 * the removal was held back.
 */
export function guardRemove(
  state: { imported: boolean; saved: boolean },
  event: RemoveEventLike,
  confirmDiscard: (discard: () => void) => void,
  discard: () => void
): boolean {
  if (!state.imported || state.saved) return false
  event.preventDefault()
  confirmDiscard(discard)
  return true
}
