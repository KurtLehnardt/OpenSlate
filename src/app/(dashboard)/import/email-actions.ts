'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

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

async function verifyMembership(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  userId: string
) {
  const { data: member } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', userId)
    .single()

  if (!member) return { error: 'You are not a member of this household' }
  return { member }
}

// ---------------------------------------------------------------------------
// Get or Create Forwarding Address
// ---------------------------------------------------------------------------

export async function getOrCreateForwardingAddress(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // Check if forwarding address already exists
  const { data: existing } = await admin
    .from('email_forwarding')
    .select('*')
    .eq('household_id', householdId)
    .single()

  if (existing) {
    return { forwarding: existing }
  }

  // Create new forwarding address: import-{first8chars}@import.skylite.app
  const prefix = householdId.replace(/-/g, '').slice(0, 8)
  const forwardingAddress = `import-${prefix}@import.skylite.app`

  const { data: newForwarding, error } = await admin
    .from('email_forwarding')
    .insert({
      household_id: householdId,
      forwarding_address: forwardingAddress,
      is_active: true,
    })
    .select()
    .single()

  if (error || !newForwarding) {
    return { error: error?.message ?? 'Failed to create forwarding address' }
  }

  revalidatePath('/import/email')
  return { forwarding: newForwarding }
}

// ---------------------------------------------------------------------------
// Get Email Import History
// ---------------------------------------------------------------------------

export async function getEmailImportHistory(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', imports: [] }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error, imports: [] }

  const { data: imports, error } = await admin
    .from('imports')
    .select('*, import_items(id)')
    .eq('household_id', householdId)
    .eq('source', 'email')
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) return { error: error.message, imports: [] }

  const result = (imports ?? []).map((imp) => ({
    ...imp,
    item_count: Array.isArray(imp.import_items) ? imp.import_items.length : 0,
    import_items: undefined,
  }))

  return { imports: result }
}

// ---------------------------------------------------------------------------
// Toggle Email Forwarding (admin only)
// ---------------------------------------------------------------------------

export async function toggleEmailForwarding(householdId: string, isActive: boolean) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // Admin only
  if (membership.member!.role !== 'admin') {
    return { error: 'Only admins can toggle email forwarding' }
  }

  const { error } = await admin
    .from('email_forwarding')
    .update({ is_active: isActive })
    .eq('household_id', householdId)

  if (error) return { error: error.message }

  revalidatePath('/import/email')
  return { success: true }
}
