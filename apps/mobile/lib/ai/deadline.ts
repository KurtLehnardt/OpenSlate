/**
 * One limit for a whole request: Cancel and 60 seconds, from the first look at the settings to the last
 * character of the answer. The guard starts it and hands it on, so no part of a request can wait longer.
 */
export const AI_TIMEOUT_MS = 60_000

export interface Deadline {
  /** Aborted by Cancel, by the time limit and by stop(). */
  readonly signal: AbortSignal
  /** Why it is over, or null while it is not. */
  over(): 'cancelled' | 'timeout' | null
  /** The promise, or a rejection as soon as the signal is aborted. What comes later is ignored. */
  race<T>(promise: Promise<T>): Promise<T>
  /** Aborts the signal, so the platform lets go of an answer nobody wants. */
  stop(): void
  /** Must be called at the end: removes the timer and the listener. */
  end(): void
}

export function startDeadline(cancel: AbortSignal, ms: number = AI_TIMEOUT_MS): Deadline {
  const controller = new AbortController()
  let why: 'cancelled' | 'timeout' | null = null
  const finish = (reason: 'cancelled' | 'timeout') => {
    why ??= reason
    controller.abort()
  }
  const onCancel = () => finish('cancelled')
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('aborted')))
  })
  aborted.catch(() => undefined)
  const timer = setTimeout(() => finish('timeout'), ms)
  if (cancel.aborted) onCancel()
  else cancel.addEventListener('abort', onCancel)
  return {
    signal: controller.signal,
    over: () => why,
    race: (promise) => Promise.race([promise, aborted]),
    stop: () => controller.abort(),
    end() {
      clearTimeout(timer)
      cancel.removeEventListener('abort', onCancel)
    },
  }
}
