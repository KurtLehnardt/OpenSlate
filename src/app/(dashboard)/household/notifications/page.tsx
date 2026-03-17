import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { NotificationSettings } from '@/components/notifications/notification-settings'

export default async function NotificationsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: currentMember } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!currentMember) redirect('/household/create')

  const { data: household } = await admin
    .from('households')
    .select('*')
    .eq('id', currentMember.household_id)
    .single()

  if (!household) redirect('/household/create')

  // Fetch existing preferences
  const { data: preferences } = await admin
    .from('notification_preferences')
    .select('*')
    .eq('member_id', currentMember.id)
    .single()

  const defaultPreferences = {
    id: '',
    member_id: currentMember.id,
    event_reminders: true,
    event_reminder_minutes: 15,
    task_digest: false,
    task_digest_time: '08:00',
    quiet_hours_start: null as string | null,
    quiet_hours_end: null as string | null,
    created_at: '',
    updated_at: '',
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold lg:text-3xl">Notification Settings</h1>
        <p className="text-muted-foreground mt-1">
          Manage push notifications and alert preferences
        </p>
      </div>
      <NotificationSettings
        memberId={currentMember.id}
        householdId={currentMember.household_id}
        preferences={preferences ?? defaultPreferences}
      />
    </div>
  )
}
