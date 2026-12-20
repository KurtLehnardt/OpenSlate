import { describe, expect, it } from 'vitest'
import { DUE_MARGIN_MS, MAX_TIMER_MS, boardTimerDelay, nextBoardChange } from './board-clock'
import { BLOCK_CHANGE_MARGIN_MS, DEFAULT_TIME_BLOCK_BOUNDS } from './time-blocks'
import { parseWallClock } from './wallclock'

const NY = 'America/New_York'
const at = (wall: string) => parseWallClock(wall, NY).getTime()

describe('nextBoardChange', () => {
  it('is the next block boundary when no due time comes first', () => {
    const now = at('2026-12-19T10:00:00')
    expect(nextBoardChange(now, NY, DEFAULT_TIME_BLOCK_BOUNDS, null, [])).toBe(at('2026-12-19T12:00:00') + BLOCK_CHANGE_MARGIN_MS)
    expect(nextBoardChange(now, NY, DEFAULT_TIME_BLOCK_BOUNDS, null, [at('2026-12-19T13:00:00')])).toBe(at('2026-12-19T12:00:00') + BLOCK_CHANGE_MARGIN_MS)
  })

  it('is a due time still ahead when it comes first; past ones are ignored', () => {
    const now = at('2026-12-19T10:00:00')
    const dues = [at('2026-12-19T09:00:00'), at('2026-12-19T10:30:00')]
    expect(nextBoardChange(now, NY, DEFAULT_TIME_BLOCK_BOUNDS, null, dues)).toBe(at('2026-12-19T10:30:00') + DUE_MARGIN_MS)
  })

  it('the timer delay is bounded both ways', () => {
    expect(boardTimerDelay(5, 10)).toBe(1000)
    expect(boardTimerDelay(10 + 5000, 10)).toBe(5000)
    expect(boardTimerDelay(Number.MAX_SAFE_INTEGER, 0)).toBe(MAX_TIMER_MS)
  })
})
