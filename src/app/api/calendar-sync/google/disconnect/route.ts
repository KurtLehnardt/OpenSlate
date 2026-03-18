import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const admin = createAdminClient()

  let householdId: string | undefined
  let calendarId: string | undefined
  try {
    const body = await request.json()
    householdId = body.householdId
    calendarId = body.calendarId
  } catch {
    // body parse failed
  }

  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }

  // Find member scoped to household
  const { data: member } = await admin
    .from('members')
    .select('id, household_id, role')
    .eq('user_id', user.id)
    .eq('household_id', householdId)
    .single()

  if (!member) {
    return NextResponse.json({ error: 'Member not found' }, { status: 404 })
  }

  if (member.role !== 'admin') {
    return NextResponse.json({ error: 'Only admins can disconnect calendars' }, { status: 403 })
  }

  // Build query to find synced calendars
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (admin
    .from('synced_calendars') as any)
    .select('id')
    .eq('household_id', member.household_id)
    .eq('member_id', member.id)
    .eq('provider', 'google')

  if (calendarId) {
    query = query.eq('id', calendarId)
  }

  const { data: calendars, error: fetchError } = await query

  if (fetchError) {
    console.error('Failed to fetch synced calendars:', fetchError)
    return NextResponse.json(
      { error: 'Failed to fetch calendars' },
      { status: 500 }
    )
  }

  if (!calendars || calendars.length === 0) {
    return NextResponse.json(
      { error: 'No Google calendars found' },
      { status: 404 }
    )
  }

  // Revoke token (only need to do this once since all calendars share the same token)
  // Read token from synced_calendar_tokens
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const firstCalendar = calendars[0] as any
  const { data: tokenRow } = await admin
    .from('synced_calendar_tokens')
    .select('oauth_token')
    .eq('synced_calendar_id', firstCalendar.id)
    .single()

  if (tokenRow?.oauth_token) {
    try {
      const accessToken = decrypt(tokenRow.oauth_token)
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(accessToken)}`,
        { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
    } catch (err) {
      // Token revocation is best-effort — continue even if it fails
      console.error('Token revocation failed:', err)
    }
  }

  // Delete synced_calendar rows (cascade will delete synced_events and synced_calendar_tokens)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calendarIds = calendars.map((c: any) => c.id)
  const { error: deleteError } = await admin
    .from('synced_calendars')
    .delete()
    .in('id', calendarIds)

  if (deleteError) {
    console.error('Failed to delete synced calendars:', deleteError)
    return NextResponse.json(
      { error: 'Failed to disconnect calendars' },
      { status: 500 }
    )
  }

  return NextResponse.json({ success: true, disconnected: calendarIds.length })
}
