/**
 * One submit at a time. React state updates are async, so a second tap (or a
 * second Return on a hardware keyboard) can run a save handler again before
 * `saving` re-renders. The guard is taken synchronously, BEFORE the first
 * await, and released however the handler ends (early return, throw, success).
 */
export interface SubmitGuard {
  readonly busy: boolean
  /**
   * Run `fn` unless a run is in progress. Resolves undefined (without calling
   * `fn`) when busy. Rejections from `fn` propagate after the guard is freed.
   */
  run<T>(fn: () => Promise<T>): Promise<T | undefined>
}

export function createSubmitGuard(): SubmitGuard {
  let busy = false
  return {
    get busy() {
      return busy
    },
    async run(fn) {
      if (busy) return undefined
      busy = true
      try {
        return await fn()
      } finally {
        busy = false
      }
    },
  }
}
