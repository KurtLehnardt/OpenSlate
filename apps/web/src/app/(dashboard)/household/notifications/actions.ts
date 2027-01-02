'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPushServiceEndpoint } from '@/lib/push-endpoint'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getAuthUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

// ---------------------------------------------------------------------------
// Push Subscriptions
// ---------------------------------------------------------------------------

export async function savePushSubscription(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const endpoint = formData.get('endpoint') as string
  const p256dh = formData.get('p256dh') as string
  const auth = formData.get('auth') as string
  const userAgent = formData.get('userAgent') as string | null
  const householdId = formData.get('householdId') as string

  if (!endpoint || !p256dh || !auth || !householdId) {
    return { error: 'Missing required fields' }
  }
  if (!isPushServiceEndpoint(endpoint)) {
    return { error: 'The push service of this browser is not supported' }
  }

  // Derive member ID from authenticated user — never trust client-supplied memberId
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) return { error: 'You are not a member of this household' }

  const { error } = await admin
    .from('push_subscriptions')
    .upsert(
      {
        member_id: callerMember.id,
        household_id: householdId,
        endpoint,
        p256dh,
        auth,
        user_agent: userAgent,
      },
      { onConflict: 'endpoint' }
    )

  if (error) return { error: error.message }

  revalidatePath('/household/notifications')
  return { success: true }
}

export async function deletePushSubscription(endpoint: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  // Find the subscription to verify membership and ownership
  const { data: subscription } = await admin
    .from('push_subscriptions')
    .select('id, household_id, member_id')
    .eq('endpoint', endpoint)
    .single()

  if (!subscription) return { error: 'Subscription not found' }

  // Verify caller is a member of the household
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', subscription.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) return { error: 'You are not a member of this household' }

  // Verify caller owns this subscription
  if (subscription.member_id !== callerMember.id) {
    return { error: 'You do not own this subscription' }
  }

  const { error } = await admin
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', endpoint)

  if (error) return { error: error.message }

  revalidatePath('/household/notifications')
  return { success: true }
}

// ---------------------------------------------------------------------------
// Notification Preferences
// ---------------------------------------------------------------------------

export async function getNotificationPreferences(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', preferences: null }

  const admin = createAdminClient()

  // Derive the member from auth — never trust a client-supplied memberId
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) return { error: 'You are not a member of this household', preferences: null }

  const memberId = callerMember.id

  const { data: preferences } = await admin
    .from('notification_preferences')
    .select('*')
    .eq('member_id', memberId)
    .single()

  if (preferences) {
    return { preferences }
  }

  // Return defaults
  return {
    preferences: {
      id: '',
      member_id: memberId,
      event_reminders: true,
      event_reminder_minutes: 15,
      task_digest: false,
      task_digest_time: '08:00',
      quiet_hours_start: null,
      quiet_hours_end: null,
      created_at: '',
      updated_at: '',
    },
  }
}

export async function updateNotificationPreferences(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const eventReminders = formData.get('event_reminders') === 'true'
  const eventReminderMinutes = parseInt(
    formData.get('event_reminder_minutes') as string,
    10
  ) || 15
  const taskDigest = formData.get('task_digest') === 'true'
  const taskDigestTime = (formData.get('task_digest_time') as string) || '08:00'
  const quietHoursStart = (formData.get('quiet_hours_start') as string) || null
  const quietHoursEnd = (formData.get('quiet_hours_end') as string) || null

  if (!householdId) return { error: 'Missing household ID' }

  // Derive member ID from auth — never trust a client-supplied memberId
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) return { error: 'You are not a member of this household' }

  const memberId = callerMember.id

  const { error } = await admin
    .from('notification_preferences')
    .upsert(
      {
        member_id: memberId,
        event_reminders: eventReminders,
        event_reminder_minutes: eventReminderMinutes,
        task_digest: taskDigest,
        task_digest_time: taskDigestTime,
        quiet_hours_start: quietHoursStart,
        quiet_hours_end: quietHoursEnd,
      },
      { onConflict: 'member_id' }
    )

  if (error) return { error: error.message }

  revalidatePath('/household/notifications')
  return { success: true }
}
