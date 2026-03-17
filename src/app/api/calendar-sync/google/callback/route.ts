import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt } from '@/lib/crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface GoogleTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  token_type: string
  scope: string
}

interface GoogleCalendarListEntry {
  id: string
  summary: string
  backgroundColor?: string
  primary?: boolean
  accessRole: string
}

interface GoogleCalendarListResponse {
  items: GoogleCalendarListEntry[]
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const stateParam = searchParams.get('state')
  const errorParam = searchParams.get('error')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  if (errorParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=google_auth_denied`
    )
  }

  if (!code || !stateParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=google_auth_missing_params`
    )
  }

  let memberId: string
  let householdId: string

  try {
    const decoded = JSON.parse(
      Buffer.from(stateParam, 'base64url').toString('utf-8')
    )
    memberId = decoded.memberId
    householdId = decoded.householdId
  } catch {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=google_auth_invalid_state`
    )
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const redirectUri = `${appUrl}/api/calendar-sync/google/callback`

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=google_not_configured`
    )
  }

  // Exchange code for tokens
  let tokens: GoogleTokenResponse
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    })

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text()
      console.error('Google token exchange failed:', errBody)
      return NextResponse.redirect(
        `${appUrl}/household/settings?error=google_token_exchange_failed`
      )
    }

    tokens = await tokenRes.json()
  } catch (err) {
    console.error('Google token exchange error:', err)
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=google_token_exchange_failed`
    )
  }

  // Encrypt tokens
  const encryptedAccessToken = encrypt(tokens.access_token)
  const encryptedRefreshToken = tokens.refresh_token
    ? encrypt(tokens.refresh_token)
    : null

  // Fetch calendar list
  let calendars: GoogleCalendarListEntry[] = []
  try {
    const calRes = await fetch(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList',
      {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    )

    if (calRes.ok) {
      const calData: GoogleCalendarListResponse = await calRes.json()
      calendars = calData.items || []
    } else {
      console.error('Failed to fetch calendar list:', await calRes.text())
    }
  } catch (err) {
    console.error('Calendar list fetch error:', err)
  }

  // Store calendars in synced_calendars
  const admin = createAdminClient()

  for (const cal of calendars) {
    const { error } = await admin.from('synced_calendars').upsert(
      {
        household_id: householdId,
        member_id: memberId,
        provider: 'google',
        external_id: cal.id,
        display_name: cal.summary,
        color: cal.backgroundColor || null,
        oauth_token: encryptedAccessToken,
        oauth_refresh_token: encryptedRefreshToken,
        is_active: true,
      },
      { onConflict: 'household_id,provider,external_id' }
    )

    if (error) {
      console.error(`Failed to upsert calendar ${cal.id}:`, error)
    }
  }

  // If no calendars found, still store a primary entry so tokens are saved
  if (calendars.length === 0) {
    await admin.from('synced_calendars').insert({
      household_id: householdId,
      member_id: memberId,
      provider: 'google',
      external_id: 'primary',
      display_name: 'Google Calendar',
      oauth_token: encryptedAccessToken,
      oauth_refresh_token: encryptedRefreshToken,
      is_active: true,
    })
  }

  return NextResponse.redirect(
    `${appUrl}/household/settings?success=google_connected`
  )
}
