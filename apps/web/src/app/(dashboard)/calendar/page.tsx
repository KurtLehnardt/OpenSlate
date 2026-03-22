import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { CalendarView } from '@/components/calendar/calendar-view'

export default async function CalendarPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('*')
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

  const { data: events } = await admin
    .from('events')
    .select('*, member:members!member_id(id, name, color)')
    .eq('household_id', member.household_id)
    .or(
      `and(start_time.gte.${weekStart.toISOString()},start_time.lte.${weekEnd.toISOString()}),and(recurrence_rule.not.is.null,start_time.gte.${new Date(weekStart.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()})`
    )
    .order('start_time', { ascending: true })

  const { data: syncedEvents } = await admin
    .from('synced_events')
    .select('*, synced_calendar:synced_calendars!synced_calendar_id(id, provider, color, display_name, is_active)')
    .eq('household_id', member.household_id)
    .gte('start_time', weekStart.toISOString())
    .lte('start_time', weekEnd.toISOString())
    .order('start_time', { ascending: true })

  const activeSyncedEvents = (syncedEvents ?? []).filter(
    (e) => e.synced_calendar?.is_active !== false
  )

  return <CalendarView initialEvents={events ?? []} initialSyncedEvents={activeSyncedEvents} />
}
