import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { CalendarView } from '@/components/calendar/calendar-view'
import { isE2ETestMode } from '@/lib/e2e-helpers'

export default async function CalendarPage() {
  if (isE2ETestMode()) {
    return <CalendarView initialEvents={[]} initialSyncedEvents={[]} />
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  // Fetch events for current week
  const now = new Date()
  const weekStart = new Date(now)
  weekStart.setDate(weekStart.getDate() - weekStart.getDay())
  weekStart.setHours(0, 0, 0, 0)

  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)
  weekEnd.setHours(23, 59, 59, 999)

  // `raw_data` is a JSONB blob written by the calendar sync jobs and read by
  // nothing in the UI. Selecting `*` shipped ~100-300 KB of it per page load.
  const SYNCED_EVENT_COLUMNS =
    'id, synced_calendar_id, external_event_id, household_id, title, description, location, start_time, end_time, all_day, recurrence_rule, provider_color, last_updated'

  // Parallelize independent DB queries
  const [{ data: events }, { data: syncedEvents }] = await Promise.all([
    admin
      .from('events')
      .select('*, member:members!member_id(id, name, color)')
      .eq('household_id', member.household_id)
      // The recurrence branch used to be an unbounded `recurrence_rule.not.is.null`,
      // which ignored the date window entirely and pulled every recurring event
      // ever created by the household. A series cannot produce an occurrence
      // inside this week if it starts after the week ends, so bound it by
      // weekEnd; expansion of occurrences happens client-side.
      .or(
        `and(start_time.gte.${weekStart.toISOString()},start_time.lte.${weekEnd.toISOString()}),` +
        `and(recurrence_rule.not.is.null,start_time.lte.${weekEnd.toISOString()})`
      )
      .order('start_time', { ascending: true }),
    admin
      .from('synced_events')
      .select(`${SYNCED_EVENT_COLUMNS}, synced_calendar:synced_calendars!synced_calendar_id(id, provider, color, display_name, is_active)`)
      .eq('household_id', member.household_id)
      .gte('start_time', weekStart.toISOString())
      .lte('start_time', weekEnd.toISOString())
      .order('start_time', { ascending: true }),
  ])

  const activeSyncedEvents = (syncedEvents ?? []).filter(
    (e: any) => e.synced_calendar?.is_active !== false
  )

  return <CalendarView initialEvents={events ?? []} initialSyncedEvents={activeSyncedEvents} />
}
