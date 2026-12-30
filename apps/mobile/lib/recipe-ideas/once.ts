/**
 * One change at a time, and none right after it. Once a dinner is planned or leftovers are used up, the next one takes
 * their place under the same finger, so the second tap of a double tap must not count.
 */

/** How long after a change another tap counts as the same one. */
export const SETTLE_MS = 1000

export type Once = <T>(run: () => Promise<T>) => Promise<T | 'busy'>

export function createOnce(): Once {
  let busy = false
  // By the clock that only runs forward: the time of day can be set back.
  let changedAt = -Infinity
  return async (run) => {
    if (busy || performance.now() - changedAt < SETTLE_MS) return 'busy'
    busy = true
    try {
      return await run()
    } finally {
      busy = false
      changedAt = performance.now()
    }
  }
}
