import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PIECE_MS, runInPieces } from './in-pieces'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** `count` steps of `ms` each, on a clock of their own. */
function work(count: number, ms: number) {
  let time = 0
  let done = 0
  return {
    now: () => time,
    step: () => {
      time += ms
      return ++done < count
    },
    steps: () => done,
  }
}

describe('runInPieces', () => {
  it('starts only after the screen was drawn, and works no longer than 8 ms at a time', () => {
    const w = work(10, 2)
    const finished = vi.fn()
    runInPieces(w.step, finished, vi.fn(), w.now)
    expect(w.steps()).toBe(0)
    const pieces: number[] = []
    for (let before = 0; vi.getTimerCount() > 0; before = w.steps()) {
      vi.advanceTimersToNextTimer()
      pieces.push((w.steps() - before) * 2)
    }
    expect(pieces).toEqual([PIECE_MS, PIECE_MS, PIECE_MS, 2])
    expect(Math.max(...pieces)).toBeLessThanOrEqual(8)
    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('does nothing more once it is stopped', () => {
    const w = work(10, 2)
    const finished = vi.fn()
    const stop = runInPieces(w.step, finished, vi.fn(), w.now)
    vi.advanceTimersToNextTimer()
    stop()
    vi.runAllTimers()
    expect(w.steps()).toBe(3)
    expect(finished).not.toHaveBeenCalled()
  })

  it('tells what a step threw, and ends', () => {
    const failed = vi.fn()
    const finished = vi.fn()
    const error = new Error('broken')
    runInPieces(
      () => {
        throw error
      },
      finished,
      failed,
    )
    vi.runAllTimers()
    expect(failed).toHaveBeenCalledWith(error)
    expect(finished).not.toHaveBeenCalled()
  })
})
