/**
 * Work in small pieces (docs/specs/recipe-ideas.md 4.7), so that the screen keeps drawing and
 * answering touches. The first piece starts after the current draw.
 */

/** A piece stops here: the step it is in may take it a little further, to at most about 8 ms. */
export const PIECE_MS = 6

/**
 * Call `step` until it returns false, at most about 8 ms at a time, then `done`. Returns how to
 * stop: after that neither is called again. `failed` gets what a step threw.
 */
export function runInPieces(step: () => boolean, done: () => void, failed: (error: unknown) => void, now: () => number = () => performance.now()): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const piece = () => {
    if (stopped) return
    const start = now()
    try {
      while (step()) {
        if (now() - start >= PIECE_MS) {
          timer = setTimeout(piece, 0)
          return
        }
      }
    } catch (error) {
      failed(error)
      return
    }
    done()
  }
  timer = setTimeout(piece, 0)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
