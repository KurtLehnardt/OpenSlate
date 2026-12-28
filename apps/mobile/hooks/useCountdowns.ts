import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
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

interface CountdownOptions {
  /** A screen's own filter; keep it stable. */
  visible?: (event: EventView) => boolean
  limit?: number
  /** Leaves out what has ended today (lib/countdowns.ts nextCountdowns). */
  upcomingOnly?: boolean
  /** False reads nothing. */
  enabled?: boolean
}

/** The rows of the last read that answered: an earlier day's, until today's can be read. */
const lastRead = new WeakMap<QueryClient, { householdId: string; rows: EventView[] }>()

/**
 * The countdowns at the time that the caller's clock last said (`now`), and when
 * that clock has to look again. Events of a hidden meal category are never
 * counted to, as the calendar leaves them out.
 */
export function useCountdownsAt(now: Date, { visible, limit, upcomingOnly, enabled = true }: CountdownOptions = {}) {
  const { household, timezone } = useHousehold()
  const householdId = household?.id
  const zone = usableZone(now, timezone)
  const today = toWallClock(now, zone).slice(0, 10)

  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['events', householdId, 'countdowns', today],
    queryFn: async () => {
      const rows = await (await getRepos()).events.listCountdowns(householdId!, `${today}T00:00:00`)
      lastRead.set(queryClient, { householdId: householdId!, rows })
      return rows
    },
    enabled: enabled && !!householdId,
    // At midnight yesterday's rows already hold today's answer. Today keeps them while today's cannot be read, too
    // (below), and still knows that it has no answer: a placeholder would pass for one at every new try.
    placeholderData: upcomingOnly ? undefined : (previous) => previous,
  })
  const kept = upcomingOnly ? lastRead.get(queryClient) : undefined
  const data = query.data ?? (kept && kept.householdId === householdId ? kept.rows : undefined)

  // A string, so that another change of the household's settings computes nothing.
  const hidden = categoriesOf(household?.settings).filter((c) => c.hidden).map((c) => c.key).join()
  const { items, endsAt } = useMemo(() => {
    const hiddenTypes: string[] = hidden.split(',')
    const rows = ((enabled && data) || []).filter((e) => !e.mealType || !hiddenTypes.includes(e.mealType))
    // The time as it is now, not at the last tick: an event added at noon may already be over.
    const { items, changesAt } = nextCountdowns(rows, { now: toWallClock(new Date(), zone), visible, limit, upcomingIn: upcomingOnly ? zone : undefined })
    return { items, endsAt: changesAt === null ? null : parseWallClock(changesAt, zone).getTime() }
    // now is a trigger; the rest are the inputs.
  }, [data, hidden, now, zone, visible, limit, upcomingOnly, enabled])

  return { items, endsAt, query }
}

/**
 * The next countdowns (#248, lib/countdowns.ts), nearest first. They follow
 * the board clock: the household midnight, the return to the foreground, and
 * the end of an event of today or of one that is on now. `visible` is a
 * screen's own filter (keep it stable).
 */
export function useCountdowns({ visible, limit }: { visible?: (event: EventView) => boolean; limit?: number } = {}): Countdown[] {
  const [endsAt, setEndsAt] = useState<number | null>(null)
  const clock = useBoardClock(endsAt === null ? [] : [endsAt])
  const read = useCountdownsAt(clock.now, { visible, limit })
  useEffect(() => setEndsAt(read.endsAt), [read.endsAt])
  return read.items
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
