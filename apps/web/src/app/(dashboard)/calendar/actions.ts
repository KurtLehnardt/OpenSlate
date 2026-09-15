'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  pushEventToGoogle,
  updateEventOnGoogle,
  deleteEventOnGoogle,
} from '@/lib/google-calendar-write'
import type { Event, SyncedCalendar } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'
import { assertParentalUnlocked } from '@/lib/parental-lock'

/**
 * Find a write-back-enabled Google calendar for a household.
 */
async function findWriteBackCalendar(
  householdId: string,
  admin: SupabaseClient
): Promise<SyncedCalendar | null> {
  const { data } = await admin
    .from('synced_calendars')
    .select('*')
    .eq('household_id', householdId)
    .eq('provider', 'google')
    .eq('write_back_enabled', true)
    .eq('is_active', true)
    .limit(1)
    .single()

  return data ?? null
}

export async function createEvent(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const startTime = formData.get('start_time') as string
  const endTime = formData.get('end_time') as string | null
  const allDay = formData.get('all_day') === 'true'
  const memberId = formData.get('member_id') as string | null
  const location = formData.get('location') as string | null
  const colorOverride = formData.get('color_override') as string | null
  const recurrenceRule = formData.get('recurrence_rule') as string | null
  const reminderMinutesRaw = formData.get('reminder_minutes') as string | null
  const reminderMinutes = reminderMinutesRaw ? parseInt(reminderMinutesRaw, 10) : null
  const memberIdsRaw = formData.get('member_ids') as string | null
  const memberIds: string[] = memberIdsRaw ? JSON.parse(memberIdsRaw) : []

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  if (!startTime) {
    return { error: 'Start time is required' }
  }

  // Verify caller belongs to household
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(householdId, user.id)
  if (locked) return locked

  const { data: event, error } = await admin
    .from('events')
    .insert({
      household_id: householdId,
      title: title.trim(),
      description: description?.trim() || null,
      start_time: startTime,
      end_time: endTime || null,
      all_day: allDay,
      member_id: memberId || null,
      location: location?.trim() || null,
      color_override: colorOverride || null,
      recurrence_rule: recurrenceRule || null,
      reminder_minutes: Number.isFinite(reminderMinutes) ? reminderMinutes : null,
    })
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  // Insert into event_members junction table for multi-member assignment
  if (event && memberIds.length > 0) {
    const eventMemberRows = memberIds.map((mid: string) => ({
      event_id: event.id,
      member_id: mid,
    }))
    await admin.from('event_members').insert(eventMemberRows)
  }

  // Write-back: push to Google if write-back enabled (awaited to survive serverless)
  if (event) {
    try {
      const cal = await findWriteBackCalendar(householdId, admin)
      if (cal) {
        await pushEventToGoogle(event as Event, cal, admin)
      }
    } catch (err) {
      console.error('Write-back to Google failed:', err)
    }
  }

  revalidatePath('/calendar')
  return { success: true, event }
}

export async function updateEvent(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const eventId = formData.get('eventId') as string
  const title = formData.get('title') as string
  const description = formData.get('description') as string | null
  const startTime = formData.get('start_time') as string
  const endTime = formData.get('end_time') as string | null
  const allDay = formData.get('all_day') === 'true'
  const memberId = formData.get('member_id') as string | null
  const location = formData.get('location') as string | null
  const colorOverride = formData.get('color_override') as string | null
  const recurrenceRule = formData.get('recurrence_rule') as string | null
  const reminderMinutesRaw = formData.get('reminder_minutes') as string | null
  const reminderMinutes = reminderMinutesRaw ? parseInt(reminderMinutesRaw, 10) : null
  const memberIdsRaw = formData.get('member_ids') as string | null
  const memberIds: string[] = memberIdsRaw ? JSON.parse(memberIdsRaw) : []

  if (!title?.trim()) {
    return { error: 'Title is required' }
  }

  if (!startTime) {
    return { error: 'Start time is required' }
  }

  // Verify the event exists and caller has access
  const { data: existingEvent } = await admin
    .from('events')
    .select('household_id')
    .eq('id', eventId)
    .single()

  if (!existingEvent) {
    return { error: 'Event not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', existingEvent.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingEvent.household_id, user.id)
  if (locked) return locked

  const { data: event, error } = await admin
    .from('events')
    .update({
      title: title.trim(),
      description: description?.trim() || null,
      start_time: startTime,
      end_time: endTime || null,
      all_day: allDay,
      member_id: memberId || null,
      location: location?.trim() || null,
      color_override: colorOverride || null,
      recurrence_rule: recurrenceRule || null,
      reminder_minutes: Number.isFinite(reminderMinutes) ? reminderMinutes : null,
    })
    .eq('id', eventId)
    .select()
    .single()

  if (error) {
    return { error: error.message }
  }

  // Sync event_members junction table: delete old, insert new
  if (event) {
    await admin.from('event_members').delete().eq('event_id', eventId)
    if (memberIds.length > 0) {
      const eventMemberRows = memberIds.map((mid: string) => ({
        event_id: eventId,
        member_id: mid,
      }))
      await admin.from('event_members').insert(eventMemberRows)
    }
  }

  // Write-back: update on Google if two-way linked (awaited to survive serverless)
  if (event && (event as Event).google_event_id) {
    try {
      const typedEvent = event as Event
      const cal = await findWriteBackCalendar(existingEvent.household_id, admin)
      if (cal && typedEvent.google_event_id) {
        await updateEventOnGoogle(typedEvent, typedEvent.google_event_id, cal, admin)
      }
    } catch (err) {
      console.error('Write-back update to Google failed:', err)
    }
  }

  revalidatePath('/calendar')
  return { success: true, event }
}

export async function deleteEvent(eventId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify the event exists and caller has access — also read google_event_id for write-back
  const { data: existingDeleteEvent } = await admin
    .from('events')
    .select('household_id, google_event_id')
    .eq('id', eventId)
    .single()

  if (!existingDeleteEvent) {
    return { error: 'Event not found' }
  }

  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', existingDeleteEvent.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can delete events' }
  }

  // PARENTAL LOCK. Enforced here, in the server action, because this is the
  // only place it cannot be stepped over: the client provider's `withPinCheck`
  // decides what gets rendered, not what the database accepts. Returns an error
  // when the household has a PIN set and this session holds no valid unlock
  // cookie, and falls through after one indexed lookup when no PIN is set.
  const locked = await assertParentalUnlocked(existingDeleteEvent.household_id, user.id)
  if (locked) return locked

  const savedGoogleEventId = existingDeleteEvent.google_event_id
  const savedHouseholdId = existingDeleteEvent.household_id

  const { error } = await admin.from('events').delete().eq('id', eventId)

  if (error) {
    return { error: error.message }
  }

  // Write-back: delete from Google if two-way linked (awaited to survive serverless)
  if (savedGoogleEventId) {
    try {
      const cal = await findWriteBackCalendar(savedHouseholdId, admin)
      if (cal) {
        await deleteEventOnGoogle(savedGoogleEventId, cal, admin)
      }
    } catch (err) {
      console.error('Write-back delete from Google failed:', err)
    }
  }

  revalidatePath('/calendar')
  return { success: true }
}

export async function getEvents(
  householdId: string,
  startDate: string,
  endDate: string
) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', events: [] }
  }

  const admin = createAdminClient()

  // Parallelize: verify membership while fetching events
  const recurringLowerBound = new Date(new Date(startDate).getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()
  const [{ data: callerMember }, { data: events, error }] = await Promise.all([
    admin
      .from('members')
      .select('id')
      .eq('household_id', householdId)
      .eq('user_id', user.id)
      .single(),
    admin
      .from('events')
      .select('*, member:members!member_id(id, name, color), event_members(member_id, member:members!member_id(id, name, color))')
      .eq('household_id', householdId)
      .or(
        `and(start_time.gte.${startDate},start_time.lte.${endDate}),and(recurrence_rule.not.is.null,start_time.gte.${recurringLowerBound})`
      )
      .order('start_time', { ascending: true }),
  ])

  if (!callerMember) {
    return { error: 'You are not a member of this household', events: [] }
  }

  if (error) {
    return { error: error.message, events: [] }
  }

  return { events: events ?? [] }
}

export async function getSyncedEvents(
  householdId: string,
  startDate: string,
  endDate: string
) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', syncedEvents: [] }
  }

  const admin = createAdminClient()

  // Parallelize: verify membership while fetching synced events
  const [{ data: callerMember }, { data: syncedEvents, error }] = await Promise.all([
    admin
      .from('members')
      .select('id')
      .eq('household_id', householdId)
      .eq('user_id', user.id)
      .single(),
    admin
      .from('synced_events')
      .select('*, synced_calendar:synced_calendars!synced_calendar_id(id, provider, color, display_name, is_active)')
      .eq('household_id', householdId)
      .gte('start_time', startDate)
      .lte('start_time', endDate)
      .order('start_time', { ascending: true }),
  ])

  if (!callerMember) {
    return { error: 'You are not a member of this household', syncedEvents: [] }
  }

  if (error) {
    return { error: error.message, syncedEvents: [] }
  }

  // Filter out events from inactive calendars
  const activeEvents = (syncedEvents ?? []).filter(
    (e: any) => e.synced_calendar?.is_active !== false
  )

  return { syncedEvents: activeEvents }
}
