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
      `and(start_time.gte.${weekStart.toISOString()},start_time.lte.${weekEnd.toISOString()}),recurrence_rule.not.is.null`
    )
    .order('start_time', { ascending: true })

  return <CalendarView initialEvents={events ?? []} />
}
