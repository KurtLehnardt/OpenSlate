/**
 * Runs a calculation in small pieces on the JS thread (docs/specs/recipe-ideas.md 4.7): at most PIECE_MS of work, then
 * a timer, so that touches and drawing come first. Pure but for the clock and the timer, which tests replace.
 */

/** The most work between two timers. */
export const PIECE_MS = 8
/** Where a piece stops: room for one step that is longer than those before it. */
const STOP_MS = PIECE_MS - 2

export interface PiecesMeasure {
  /** The work itself, in ms. */
  work: number
  pieces: number
  /** The longest piece: how long the screen can have waited. */
  longest: number
  /** From the start to the result, with the waiting in between. */
  total: number
}

export interface PiecesDeps {
  now: () => number
  setTimer: (fn: () => void) => unknown
  clearTimer: (handle: unknown) => void
}

const REAL: PiecesDeps = {
  now: () => performance.now(),
  setTimer: (fn) => setTimeout(fn, 0),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * Starts after a timer, never at once, so that what is being drawn is drawn first. Returns the way to stop it: after
 * that neither `done` nor `failed` is called.
 */
export function runInPieces<T>(
  steps: Iterator<unknown, T>,
  { done, failed }: { done: (result: T, measure: PiecesMeasure) => void; failed: (error: unknown) => void },
  { now, setTimer, clearTimer }: PiecesDeps = REAL
): () => void {
  const began = now()
  const measure: PiecesMeasure = { work: 0, pieces: 0, longest: 0, total: 0 }
  let stopped = false
  let timer = setTimer(piece)

  function piece() {
    if (stopped) return
    const start = now()
    let at = start
    let longestStep = 0
    let end: IteratorResult<unknown, T>
    try {
      // Stops while there is still room for a step like the longest one so far.
      do {
        end = steps.next()
        const after = now()
        longestStep = Math.max(longestStep, after - at)
        at = after
      } while (!end.done && at - start + longestStep <= STOP_MS)
    } catch (error) {
      stopped = true
      failed(error)
      return
    }
    measure.pieces++
    measure.work += at - start
    measure.longest = Math.max(measure.longest, at - start)
    if (!end.done) {
      timer = setTimer(piece)
      return
    }
    stopped = true
    measure.total = at - began
    done(end.value, measure)
  }

  return () => {
    stopped = true
    clearTimer(timer)
  }
}
