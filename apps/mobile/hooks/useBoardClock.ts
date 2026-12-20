import { useEffect, useMemo, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { useHousehold } from '../contexts/HouseholdContext'
import { householdDateKey } from '../lib/dates'
import { boardTimerDelay, nextBoardChange } from '../lib/board-clock'
import { currentTimeBlock, type TimeBlock } from '../lib/time-blocks'
import { useSleepSettings } from './useSleepSettings'
import { useTimeBlockBounds } from './useTimeBlockBounds'

export interface BoardClock {
  now: Date
  /** The household's today, 'YYYY-MM-DD'. */
  today: string
  /** The current routine block (lib/time-blocks.ts currentTimeBlock, sleep mode included). */
  block: TimeBlock
}

/**
 * The clock of the Tasks list and the wall display. Like useSleepMode, the
 * answer is a function of the clock, never of a timer having fired: one timer
 * is set for the next instant the board can change (a block or sleep
 * boundary, the household midnight, or one of `dueTimes`, when a card turns
 * overdue) and only asks for a fresh reading; returning to the foreground
 * reads again at once. So a timer suspended in the background only delays the
 * change. `dueTimes` must be sorted (lib/task-board.ts upcomingDueTimes).
 */
export function useBoardClock(dueTimes: readonly number[] = []): BoardClock {
  const { timezone } = useHousehold()
  const { bounds } = useTimeBlockBounds()
  const { settings: sleep } = useSleepSettings()
  const [tick, setTick] = useState(0)

  const clock = useMemo(() => {
    const now = new Date()
    return { now, today: householdDateKey(now, timezone), block: currentTimeBlock(now.getTime(), timezone, bounds, sleep) }
    // tick is the trigger; the rest are the inputs.
  }, [tick, timezone, bounds, sleep])

  const dueKey = dueTimes.join(',')
  useEffect(() => {
    const now = Date.now()
    const at = nextBoardChange(now, timezone, bounds, sleep, dueTimes)
    const id = setTimeout(() => setTick((t) => t + 1), boardTimerDelay(at, now))
    return () => clearTimeout(id)
    // dueKey stands for dueTimes (a fresh array each render).
  }, [clock, timezone, bounds, sleep, dueKey])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') setTick((t) => t + 1)
    })
    return () => sub.remove()
  }, [])

  return clock
}
