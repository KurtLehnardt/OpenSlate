/**
 * When the task board must look at the clock again (issues #245, #246). Pure
 * logic for hooks/useBoardClock.ts, unit-testable under plain node.
 */
import { nextTimeBlockChange, type TimeBlockBounds } from './time-blocks'
import type { SleepSettings } from './screensaver/sleep-window'

/** setTimeout's largest delay; a longer one fires at once. */
export const MAX_TIMER_MS = 2_147_483_647
/** Added to a due time so the timer fires just after it (the card is overdue AT the due time). */
export const DUE_MARGIN_MS = 500

/**
 * The next instant (epoch ms) the board can change by the clock alone: a
 * block boundary, a sleep boundary, the household midnight
 * (nextTimeBlockChange), or a due time still ahead (a card turns overdue).
 */
export function nextBoardChange(
  now: number,
  tz: string,
  bounds: TimeBlockBounds,
  sleep: SleepSettings | null,
  dueTimes: readonly number[],
): number {
  const block = nextTimeBlockChange(now, tz, bounds, sleep)
  const due = dueTimes.find((t) => t > now)
  return due === undefined ? block : Math.min(block, due + DUE_MARGIN_MS)
}

/** The setTimeout delay to `at`, at least 1 s (no busy loop) and at most MAX_TIMER_MS. */
export function boardTimerDelay(at: number, now: number): number {
  return Math.min(Math.max(at - now, 1000), MAX_TIMER_MS)
}
