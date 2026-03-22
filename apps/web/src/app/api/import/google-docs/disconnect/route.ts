import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.redirect(`${appUrl}/import?error=not_authenticated`)
  }

  const admin = createAdminClient()

  // Find the member for the current user
  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) {
    return NextResponse.redirect(`${appUrl}/import?error=member_not_found`)
  }

  // Find the google_drive_connections row
  const { data: conn } = await admin
    .from('google_drive_connections')
    .select('id, oauth_token')
    .eq('member_id', member.id)
    .single()

  if (!conn) {
    return NextResponse.redirect(`${appUrl}/import?error=no_drive_connection`)
  }

  // Optionally revoke the token
  try {
    const token = decrypt(conn.oauth_token)
    await fetch(`https://oauth2.googleapis.com/revoke?token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
  } catch (err) {
    // Revocation failure is non-fatal
    console.warn('Failed to revoke Google Drive token:', err)
  }

  // Delete the connection row
  await admin
    .from('google_drive_connections')
    .delete()
    .eq('id', conn.id)

  return NextResponse.redirect(`${appUrl}/import`)
}
