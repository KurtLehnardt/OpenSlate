import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { cacheEvents, getCachedEvents } from '../../lib/sqlite'

export function useEventsQuery(startDate: string, endDate: string) {
  const { household } = useHousehold()
  const householdId = household?.id

  return useQuery({
    queryKey: ['events', householdId, startDate, endDate],
    queryFn: async () => {
      try {
        // Fetch from Supabase
        const { data: events, error } = await supabase
          .from('events')
          .select('*, members(name, color)')
          .eq('household_id', householdId!)
          .gte('start_time', startDate)
          .lte('start_time', endDate)
          .order('start_time')

        if (error) throw error

        // Also fetch synced events
        const { data: syncedEvents } = await supabase
          .from('synced_events')
          .select('*, synced_calendars(display_name, color)')
          .eq('household_id', householdId!)
          .gte('start_time', startDate)
          .lte('start_time', endDate)

        // Cache in SQLite for offline
        if (events) await cacheEvents(events)

        // Merge and return
        const allEvents = [
          ...(events || []),
          ...(syncedEvents || []).map(se => ({
            ...se,
            id: `synced-${se.id}`,
            isSynced: true,
            color_override: se.provider_color || se.synced_calendars?.color,
          })),
        ]
        return allEvents
      } catch (error) {
        // Offline fallback: read from SQLite cache
        const cached = await getCachedEvents(householdId!, startDate, endDate)
        if (cached && cached.length > 0) {
          return cached.map(e => ({ ...e, all_day: !!e.all_day }))
        }
        throw error // Re-throw if no cache available
      }
    },
    enabled: !!householdId,
    staleTime: 1000 * 60 * 5,
    placeholderData: (previousData) => previousData,
  })
}
