import { createClient } from '@/lib/supabase/server'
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
  const supabase = await createClient()
  const token = await generateInviteToken()
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + 7) // 7 day expiry

  const { data, error } = await supabase
    .from('household_invites')
    .insert({
      household_id: householdId,
      email,
      token,
      role,
      expires_at: expiresAt.toISOString(),
      created_by: createdBy,
    })
    .select()
    .single()

  if (error) throw error

  const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/invite/accept?token=${token}&household=${householdId}`

  return { invite: data, inviteUrl }
}
