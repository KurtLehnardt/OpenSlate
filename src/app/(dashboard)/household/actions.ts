'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function createHousehold(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const name = formData.get('name') as string
  const timezone = formData.get('timezone') as string
  const location = formData.get('location') as string

  if (!name?.trim()) {
    return { error: 'Household name is required' }
  }

  // Create household
  const { data: household, error: householdError } = await admin
    .from('households')
    .insert({
      name: name.trim(),
      timezone: timezone || 'America/New_York',
      location_name: location?.trim() || null,
    })
    .select()
    .single()

  if (householdError) {
    return { error: householdError.message }
  }

  // Create admin member for current user
  const userName =
    user.user_metadata?.name || user.email?.split('@')[0] || 'Admin'

  const { error: memberError } = await admin.from('members').insert({
    household_id: household.id,
    user_id: user.id,
    name: userName,
    email: user.email,
    role: 'admin',
    color: '#3B82F6',
  })

  if (memberError) {
    // Clean up household if member creation fails
    await admin.from('households').delete().eq('id', household.id)
    return { error: memberError.message }
  }

  revalidatePath('/', 'layout')
  redirect('/household/members')
}

export async function updateHousehold(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const name = formData.get('name') as string
  const timezone = formData.get('timezone') as string
  const location = formData.get('location') as string
  const sleepStart = formData.get('sleep_start') as string | null
  const sleepEnd = formData.get('sleep_end') as string | null

  if (!name?.trim()) {
    return { error: 'Household name is required' }
  }

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  const { error } = await admin
    .from('households')
    .update({
      name: name.trim(),
      timezone: timezone || 'America/New_York',
      location_name: location?.trim() || null,
      sleep_start: sleepStart?.trim() || null,
      sleep_end: sleepEnd?.trim() || null,
    })
    .eq('id', householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  return { success: true }
}

export async function deleteHousehold(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can delete a household' }
  }

  // Delete all members first
  await admin.from('members').delete().eq('household_id', householdId)

  // Delete household
  const { error } = await admin
    .from('households')
    .delete()
    .eq('id', householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  redirect('/household/create')
}

export async function updateParentalLockPin(
  householdId: string,
  pinHash: string | null
) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can manage parental lock' }
  }

  const { error } = await admin
    .from('households')
    .update({ parental_lock_pin_hash: pinHash })
    .eq('id', householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  return { success: true }
}
