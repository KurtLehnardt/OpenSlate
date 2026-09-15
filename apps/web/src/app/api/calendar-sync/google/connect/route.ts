import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createHmac, randomUUID } from 'crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function getHmacKey(): string {
  const key = process.env.ENCRYPTION_KEY
  if (!key) throw new Error('ENCRYPTION_KEY is not set')
  return key
}

// Not exported: a Next route module may only export route handlers and a fixed
// set of config values, and webpack enforces that where Turbopack does not.
// Only used here; the Kroger and Outlook connect routes keep their own copies.
function signState(payload: object): string {
  const json = JSON.stringify(payload)
  const hmac = createHmac('sha256', getHmacKey()).update(json).digest('hex')
  return Buffer.from(`${json}.${hmac}`).toString('base64url')
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const householdId = url.searchParams.get('householdId')

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const admin = createAdminClient()

  if (!householdId) {
    return NextResponse.json({ error: 'householdId query param is required' }, { status: 400 })
  }

  // Find member for this user, scoped to the specified household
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
    return NextResponse.json({ error: 'Only admins can connect calendars' }, { status: 403 })
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  const appUrl = process.env.NEXT_PUBLIC_APP_URL

  if (!clientId || !appUrl) {
    return NextResponse.json(
      { error: 'Google OAuth not configured' },
      { status: 500 }
    )
  }

  const redirectUri = `${appUrl}/api/calendar-sync/google/callback`

  const statePayload = {
    memberId: member.id,
    householdId: member.household_id,
    nonce: randomUUID(),
    ts: Date.now(),
  }
  const state = signState(statePayload)

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/calendar.events',
    access_type: 'offline',
    prompt: 'consent',
    state,
  })

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`

  return NextResponse.redirect(authUrl)
}
