import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { loadCountdownsAlways, saveCountdownsAlways } from '../lib/countdown-store'
import { nextCountdowns, type Countdown } from '../lib/countdowns'
import { getDb, getRepos } from '../lib/db/client'
import type { EventView } from '../lib/db/repos/types'
import { logError } from '../lib/logger'
import { categoriesOf } from '../lib/meal-plan/categories'
import { usableZone } from '../lib/taskDay'
import { parseWallClock, toWallClock } from '../lib/wallclock'
import { useBoardClock } from './useBoardClock'

/**
 * The next countdowns (#248, lib/countdowns.ts), nearest first. They follow
 * the board clock: the household midnight, the return to the foreground, and
 * the end of an event of today or of one that is on now. `visible` is a
 * screen's own filter (keep it stable); events of a hidden meal category are
 * never counted to, as the calendar leaves them out.
 */
export function useCountdowns({ visible, limit }: { visible?: (event: EventView) => boolean; limit?: number } = {}): Countdown[] {
  const { household, timezone } = useHousehold()
  const householdId = household?.id
  const [endsAt, setEndsAt] = useState<number | null>(null)
  const clock = useBoardClock(endsAt === null ? [] : [endsAt])
  const zone = usableZone(clock.now, timezone)
  const today = toWallClock(clock.now, zone).slice(0, 10)

  const { data } = useQuery({
    queryKey: ['events', householdId, 'countdowns', today],
    queryFn: async () => (await getRepos()).events.listCountdowns(householdId!, `${today}T00:00:00`),
    enabled: !!householdId,
    // At midnight yesterday's rows already hold today's answer.
    placeholderData: (previous) => previous,
  })

  // A string, so that another change of the household's settings computes nothing.
  const hidden = categoriesOf(household?.settings).filter((c) => c.hidden).map((c) => c.key).join()
  const { items, changesAt } = useMemo(() => {
    const hiddenTypes: string[] = hidden.split(',')
    const rows = (data ?? []).filter((e) => !e.mealType || !hiddenTypes.includes(e.mealType))
    // The time as it is now, not at the last tick: an event added at noon may already be over.
    return nextCountdowns(rows, { now: toWallClock(new Date(), zone), visible, limit })
    // clock is a trigger; the rest are the inputs.
  }, [data, hidden, clock, zone, visible, limit])

  useEffect(() => {
    setEndsAt(changesAt === null ? null : parseWallClock(changesAt, zone).getTime())
  }, [changesAt, zone])

  return items
}

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const COUNTDOWNS_ALWAYS_KEY = ['countdowns-always'] as const

/** "Always show countdowns" (kv, this device, carried by backups); off until the first read finishes. */
export function useCountdownsAlways(): { always: boolean; setAlways: (on: boolean) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: COUNTDOWNS_ALWAYS_KEY,
    queryFn: async () => loadCountdownsAlways(await getDb()),
  })
  const setAlways = useCallback(
    async (on: boolean) => {
      // Show it at once; the write follows and the bus confirms it.
      queryClient.setQueryData(COUNTDOWNS_ALWAYS_KEY, on)
      try {
        await saveCountdownsAlways(await getDb(), on)
      } catch (err) {
        logError('countdowns', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: COUNTDOWNS_ALWAYS_KEY })
      }
    },
    [queryClient]
  )
  return { always: data ?? false, setAlways }
}
