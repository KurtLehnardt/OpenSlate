'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function createHouseholdOnboarding(data: {
  name: string
  timezone: string
  location: string
}) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  if (!data.name?.trim()) {
    return { error: 'Household name is required' }
  }

  // Use service role to bypass RLS for initial household + member creation
  const adminClient = createAdminClient()

  // Create household
  const { data: household, error: householdError } = await adminClient
    .from('households')
    .insert({
      name: data.name.trim(),
      timezone: data.timezone || 'America/New_York',
      location_name: data.location?.trim() || null,
    })
    .select()
    .single()

  if (householdError) {
    return { error: householdError.message }
  }

  // Create admin member for current user
  const userName =
    user.user_metadata?.name || user.email?.split('@')[0] || 'Admin'

  const { data: member, error: memberError } = await adminClient
    .from('members')
    .insert({
      household_id: household.id,
      user_id: user.id,
      name: userName,
      email: user.email,
      role: 'admin',
      color: '#3B82F6',
    })
    .select()
    .single()

  if (memberError) {
    await adminClient.from('households').delete().eq('id', household.id)
    return { error: memberError.message }
  }

  revalidatePath('/', 'layout')
  return { success: true, householdId: household.id, member }
}

export async function addMemberOnboarding(data: {
  householdId: string
  name: string
  role: 'admin' | 'member' | 'child'
  color: string
}) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  if (!data.name?.trim()) {
    return { error: 'Name is required' }
  }

  if (!data.color) {
    return { error: 'Color is required' }
  }

  const adminClient = createAdminClient()

  // Verify the caller is an admin of the target household
  const { data: callerMember, error: memberCheckError } = await adminClient
    .from('members')
    .select('role')
    .eq('household_id', data.householdId)
    .eq('user_id', user.id)
    .single()

  if (memberCheckError || !callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can add members' }
  }

  const { error } = await adminClient.from('members').insert({
    household_id: data.householdId,
    name: data.name.trim(),
    role: data.role || 'member',
    color: data.color,
  })

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  return { success: true }
}

export async function updateHouseholdSleep(data: {
  householdId: string
  sleepStart: string | null
  sleepEnd: string | null
}) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const adminClient = createAdminClient()

  // Verify caller is an admin of the target household
  const { data: callerMember } = await adminClient
    .from('members')
    .select('role')
    .eq('household_id', data.householdId)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  if (callerMember.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  const { error } = await adminClient
    .from('households')
    .update({
      sleep_start: data.sleepStart || null,
      sleep_end: data.sleepEnd || null,
    })
    .eq('id', data.householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  return { success: true }
}
