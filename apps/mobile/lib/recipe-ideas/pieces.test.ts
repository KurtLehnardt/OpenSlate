import { describe, expect, it } from 'vitest'
import { PIECE_MS, runInPieces, type PiecesMeasure } from './pieces'

/** Steps that take the given ms, on a clock and a timer the test turns. */
function rig(costs: number[], fail = false) {
  let clock = 0
  const waiting: (() => void)[] = []
  const log: { done?: string; failed?: unknown; measure?: PiecesMeasure } = {}
  let steps = 0
  function* work(): Generator<undefined, string> {
    for (const [i, ms] of costs.entries()) {
      clock += ms
      steps++
      if (fail && i === costs.length - 1) throw new Error('broken')
      if (i < costs.length - 1) yield
    }
    return 'result'
  }
  const stop = runInPieces(
    work(),
    { done: (done, measure) => Object.assign(log, { done, measure }), failed: (failed) => Object.assign(log, { failed }) },
    {
      now: () => clock,
      setTimer: (fn) => (waiting.push(fn), fn),
      clearTimer: (fn) => void (waiting.includes(fn as () => void) && waiting.splice(waiting.indexOf(fn as () => void), 1)),
    }
  )
  return { log, stop, waiting, steps: () => steps, turn: () => ((clock += 5), waiting.shift()?.()) }
}

describe('runInPieces', () => {
  it('starts after a timer, not at once', () => {
    const r = rig([1])
    expect(r.steps()).toBe(0)
    r.turn()
    expect(r.log.done).toBe('result')
  })

  it('stops a piece before it can pass 8 ms, and gives way between two', () => {
    const r = rig(Array(10).fill(3))
    r.turn()
    expect(r.steps()).toBe(2) // 6 ms
    while (r.waiting.length > 0) r.turn()
    expect(r.log.measure).toEqual({ work: 30, pieces: 5, longest: 6, total: 55 })
    expect(r.log.measure!.longest).toBeLessThanOrEqual(PIECE_MS)
  })

  it('leaves room for a step that is longer than those before it', () => {
    const r = rig([1, 1, 1, 1, 1, 3, 1])
    while (r.waiting.length > 0) r.turn()
    expect(r.log.measure!.longest).toBeLessThanOrEqual(PIECE_MS)
    expect(r.log.done).toBe('result')
  })

  it('gets on with steps that are longer than a piece, one at a time', () => {
    const r = rig([20, 20])
    r.turn()
    expect(r.steps()).toBe(1)
    r.turn()
    expect(r.log).toMatchObject({ done: 'result', measure: { longest: 20, pieces: 2 } })
  })

  it('does and says nothing after it was stopped', () => {
    const r = rig(Array(10).fill(3))
    r.turn()
    const next = r.waiting[0]
    r.stop()
    expect(r.waiting).toEqual([])
    next() // a timer that had fired already
    expect(r.steps()).toBe(2)
    expect(r.log).toEqual({})
  })

  it('hands on an error, once', () => {
    const r = rig([1, 1], true)
    r.turn()
    expect(r.log.failed).toEqual(new Error('broken'))
    expect(r.log.done).toBeUndefined()
    expect(r.waiting).toEqual([])
  })
})
