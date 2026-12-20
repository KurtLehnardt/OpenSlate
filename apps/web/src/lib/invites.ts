import { createAdminClient } from '@/lib/supabase/admin'
import crypto from 'crypto'

export async function generateInviteToken(): Promise<string> {
  return crypto.randomBytes(32).toString('hex')
}

export async function createInvite({
  householdId,
  email,
  role = 'member',
  createdBy,
}: {
  householdId: string
  email: string
  role?: 'admin' | 'member' | 'child'
  createdBy: string
}) {
  const admin = createAdminClient()
  const token = await generateInviteToken()
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + 7) // 7 day expiry

  const { data, error } = await admin
    .from('household_invites')
    .insert({
      household_id: householdId,
      email,
      token,
      role,
      expires_at: expiresAt.toISOString(),
      created_by: createdBy,
    })
    // Not the token: it is already in inviteUrl, and the row need not carry it.
    .select('id, email, role, expires_at')
    .single()

  if (error) throw error

  const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/invite/accept?token=${token}&household=${householdId}`

  return { invite: data, inviteUrl }
}
