'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAndParseICS, syncICSCalendar } from '@/lib/ics-sync'
import type { SyncedCalendar } from '@/types/database'

async function requireHouseholdMember(householdId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Not authenticated')
  }

  const admin = createAdminClient()
  const { data: member } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    throw new Error('You are not a member of this household')
  }

  return { user, member, admin }
}

export async function getSyncedCalendars(householdId: string) {
  const { admin } = await requireHouseholdMember(householdId)

  const { data, error } = await admin
    .from('synced_calendars')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: true })

  if (error) {
    return { error: error.message, calendars: [] }
  }

  return { calendars: data ?? [] }
}

function validateICSUrl(url: string): { valid: boolean; error?: string } {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS URLs are allowed' }
    }
    const hostname = parsed.hostname.toLowerCase()
    if (
      hostname === 'localhost' ||
      hostname.startsWith('127.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      hostname === '169.254.169.254' ||
      hostname.startsWith('172.') ||
      hostname === '[::1]'
    ) {
      return { valid: false, error: 'Internal URLs are not allowed' }
    }
    return { valid: true }
  } catch {
    return { valid: false, error: 'Invalid URL' }
  }
}

export async function addICSCalendar(formData: FormData) {
  const householdId = formData.get('householdId') as string
  const url = formData.get('url') as string
  const displayName = formData.get('displayName') as string
  const color = (formData.get('color') as string) || null

  if (!householdId || !url || !displayName?.trim()) {
    return { error: 'Household ID, URL, and display name are required' }
  }

  // S1: SSRF prevention — validate URL before fetching
  const urlCheck = validateICSUrl(url)
  if (!urlCheck.valid) {
    return { error: urlCheck.error }
  }

  const { member, admin } = await requireHouseholdMember(householdId)

  // Validate the URL by actually fetching and parsing it
  try {
    await fetchAndParseICS(url)
  } catch {
    return { error: 'Could not fetch or parse the ICS URL. Please verify the URL is a valid ICS feed.' }
  }

  // Create the synced_calendars row
  const { data: calendar, error: insertError } = await admin
    .from('synced_calendars')
    .insert({
      household_id: householdId,
      member_id: member.id,
      provider: 'ics',
      external_id: url,
      display_name: displayName.trim(),
      color,
      is_active: true,
    })
    .select()
    .single()

  if (insertError) {
    return { error: insertError.message }
  }

  // Trigger initial sync
  try {
    await syncICSCalendar(calendar as SyncedCalendar, admin)
  } catch {
    // Calendar was created but initial sync failed — not fatal
  }

  revalidatePath('/household/settings')
  revalidatePath('/calendar')
  return { success: true, calendar }
}

export async function removeSyncedCalendar(calendarId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Look up the calendar and verify membership
  const { data: calendar } = await admin
    .from('synced_calendars')
    .select('household_id')
    .eq('id', calendarId)
    .single()

  if (!calendar) {
    return { error: 'Calendar not found' }
  }

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('household_id', calendar.household_id)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    return { error: 'You are not a member of this household' }
  }

  const { error } = await admin
    .from('synced_calendars')
    .delete()
    .eq('id', calendarId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/settings')
  revalidatePath('/calendar')
  return { success: true }
}

export async function updateSyncedCalendarColor(calendarId: string, color: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: calendar } = await admin
    .from('synced_calendars')
    .select('household_id')
    .eq('id', calendarId)
    .single()

  if (!calendar) {
    return { error: 'Calendar not found' }
  }

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('household_id', calendar.household_id)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    return { error: 'You are not a member of this household' }
  }

  const { error } = await admin
    .from('synced_calendars')
    .update({ color })
    .eq('id', calendarId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/settings')
  revalidatePath('/calendar')
  return { success: true }
}

export async function toggleSyncedCalendar(calendarId: string, isActive: boolean) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: calendar } = await admin
    .from('synced_calendars')
    .select('household_id')
    .eq('id', calendarId)
    .single()

  if (!calendar) {
    return { error: 'Calendar not found' }
  }

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('household_id', calendar.household_id)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    return { error: 'You are not a member of this household' }
  }

  const { error } = await admin
    .from('synced_calendars')
    .update({ is_active: isActive })
    .eq('id', calendarId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/settings')
  revalidatePath('/calendar')
  return { success: true }
}

export async function selectGoogleCalendars(formData: FormData) {
  const householdId = formData.get('householdId') as string
  const selectedIdsRaw = formData.get('selectedCalendarIds') as string

  if (!householdId || !selectedIdsRaw) {
    return { error: 'Household ID and selected calendar IDs are required' }
  }

  const { admin } = await requireHouseholdMember(householdId)

  const selectedIds: string[] = JSON.parse(selectedIdsRaw)

  // Fetch all Google calendars for this household
  const { data: googleCalendars, error: fetchError } = await admin
    .from('synced_calendars')
    .select('id')
    .eq('household_id', householdId)
    .eq('provider', 'google')

  if (fetchError) {
    return { error: fetchError.message }
  }

  // Remove unselected Google calendars
  const toRemove = (googleCalendars ?? [])
    .filter((cal) => !selectedIds.includes(cal.id))
    .map((cal) => cal.id)

  if (toRemove.length > 0) {
    const { error: deleteError } = await admin
      .from('synced_calendars')
      .delete()
      .in('id', toRemove)

    if (deleteError) {
      return { error: deleteError.message }
    }
  }

  revalidatePath('/household/settings')
  revalidatePath('/calendar')
  return { success: true }
}
