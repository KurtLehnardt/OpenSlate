/**
 * A calculation that can pause. Each `yield` is a place where the caller may stop and let the
 * screen handle a touch. Pure: it is the caller that measures time.
 */
export type Steps<T> = Generator<undefined, T>

/** Run a calculation to its end without a pause. */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}
