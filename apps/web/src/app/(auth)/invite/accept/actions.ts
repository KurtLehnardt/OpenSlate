'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function acceptInvite(token: string, householdId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Please sign up or log in first' }
  }

  const admin = createAdminClient()

  // Look up invite by token using admin client (RLS policy was dropped)
  const { data: invite, error: inviteError } = await admin
    .from('household_invites')
    .select('id, role, expires_at')
    .eq('token', token)
    .eq('household_id', householdId)
    .is('accepted_at', null)
    .single()

  if (inviteError || !invite) {
    return { error: 'Invalid or expired invite' }
  }

  // Validate expiry
  if (new Date(invite.expires_at) < new Date()) {
    return { error: 'This invite has expired' }
  }

  // Create member row
  const { error: memberError } = await admin
    .from('members')
    .insert({
      household_id: householdId,
      user_id: user.id,
      name: user.user_metadata?.name || user.email?.split('@')[0] || 'New Member',
      email: user.email,
      role: invite.role,
      color: '#3B82F6',
    })

  if (memberError) {
    return { error: memberError.message }
  }

  // Mark invite as accepted
  await admin
    .from('household_invites')
    .update({ accepted_at: new Date().toISOString() })
    .eq('id', invite.id)

  return { success: true }
}
