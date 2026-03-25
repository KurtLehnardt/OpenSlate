import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const householdId = url.searchParams.get('householdId')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.redirect(`${appUrl}/photos?error=not_authenticated`)
  }

  if (!householdId) {
    return NextResponse.redirect(`${appUrl}/photos?error=missing_household_id`)
  }

  const admin = createAdminClient()

  // Find member for this user
  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('user_id', user.id)
    .eq('household_id', householdId)
    .single()

  if (!member) {
    return NextResponse.redirect(`${appUrl}/photos?error=member_not_found`)
  }

  // Clear photos tokens from google_drive_connections
  const { error } = await admin
    .from('google_drive_connections')
    .update({
      photos_oauth_token: null,
      photos_oauth_refresh_token: null,
      photos_connected: false,
    })
    .eq('member_id', member.id)
    .eq('household_id', householdId)

  if (error) {
    console.error('Failed to disconnect Google Photos:', error)
    return NextResponse.redirect(`${appUrl}/photos?error=google_photos_disconnect_failed`)
  }

  return NextResponse.redirect(`${appUrl}/photos`)
}
