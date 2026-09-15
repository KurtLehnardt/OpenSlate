'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createInvite } from '@/lib/invites'

export async function addMember(formData: FormData) {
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
  const email = formData.get('email') as string
  const role = formData.get('role') as string
  const color = formData.get('color') as string

  if (!name?.trim()) {
    return { error: 'Name is required' }
  }

  if (!color) {
    return { error: 'Color is required' }
  }

  // Verify caller is admin
  const { data: callerMember } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (callerMember?.role !== 'admin') {
    return { error: 'Only admins can add members' }
  }

  const { error } = await admin.from('members').insert({
    household_id: householdId,
    name: name.trim(),
    email: email?.trim() || null,
    role: (role as 'admin' | 'member' | 'child') || 'member',
    color,
  })

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/members')
  return { success: true }
}

export async function updateMember(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const memberId = formData.get('memberId') as string
  const name = formData.get('name') as string
  const email = formData.get('email') as string
  const role = formData.get('role') as string
  const color = formData.get('color') as string

  if (!name?.trim()) {
    return { error: 'Name is required' }
  }

  // Derive the household from the TARGET row rather than trusting the
  // client-supplied householdId. Otherwise an admin of household A could
  // pass a memberId from household B and grant themselves admin there.
  const { data: targetMember } = await admin
    .from('members')
    .select('household_id')
    .eq('id', memberId)
    .single()

  if (!targetMember) {
    return { error: 'Member not found' }
  }

  // Verify caller is admin of the target's household, or editing self
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', targetMember.household_id)
    .eq('user_id', user.id)
    .single()

  if (callerMember?.role !== 'admin' && callerMember?.id !== memberId) {
    return { error: 'Only admins can edit other members' }
  }

  const updateData: Record<string, unknown> = {
    name: name.trim(),
    email: email?.trim() || null,
    color,
  }

  // Only admins can change roles
  if (callerMember?.role === 'admin' && role) {
    updateData.role = role
  }

  const { error } = await admin
    .from('members')
    .update(updateData)
    .eq('id', memberId)
    .eq('household_id', targetMember.household_id)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/members')
  return { success: true }
}

export async function removeMember(memberId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get the member to be removed
  const { data: targetMember } = await admin
    .from('members')
    .select('household_id')
    .eq('id', memberId)
    .single()

  if (!targetMember) {
    return { error: 'Member not found' }
  }

  // Verify caller is admin
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', targetMember.household_id)
    .eq('user_id', user.id)
    .single()

  if (callerMember?.role !== 'admin') {
    return { error: 'Only admins can remove members' }
  }

  if (callerMember.id === memberId) {
    return { error: 'You cannot remove yourself' }
  }

  const { error } = await admin.from('members').delete().eq('id', memberId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/members')
  return { success: true }
}

export async function inviteMember(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const email = formData.get('email') as string
  const role = (formData.get('role') as 'admin' | 'member' | 'child') || 'member'

  if (!email?.trim()) {
    return { error: 'Email is required' }
  }

  // Verify caller is admin
  const { data: callerMember } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (callerMember?.role !== 'admin') {
    return { error: 'Only admins can invite members' }
  }

  try {
    const { inviteUrl } = await createInvite({
      householdId,
      email: email.trim(),
      role,
      createdBy: callerMember.id,
    })

    revalidatePath('/household/members')
    return { success: true, inviteUrl }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to create invite' }
  }
}
