import { usePrefetchAdjacentMonths } from '../../hooks/usePrefetchAdjacentMonths'

/**
 * Prefetches the months either side of the one on screen (see
 * usePrefetchAdjacentMonths). A component of its own, rendering nothing, so the
 * fetch-count updates it listens to re-render only it, never the calendar.
 */
export default function AdjacentMonthPrefetch({ month, enabled }: { month: Date; enabled: boolean }) {
  usePrefetchAdjacentMonths(month, enabled)
  return null
}
