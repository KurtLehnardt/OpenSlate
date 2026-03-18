import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt } from '@/lib/crypto'
import crypto, { createHmac } from 'crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const STATE_MAX_AGE_MS = 10 * 60 * 1000 // 10 minutes

function getHmacKey(): string {
  const key = process.env.ENCRYPTION_KEY
  if (!key) throw new Error('ENCRYPTION_KEY is not set')
  return key
}

function verifyState(stateParam: string): { memberId: string; householdId: string } | null {
  try {
    const decoded = Buffer.from(stateParam, 'base64url').toString('utf-8')
    const dotIndex = decoded.lastIndexOf('.')
    if (dotIndex === -1) return null

    const json = decoded.slice(0, dotIndex)
    const receivedHmac = decoded.slice(dotIndex + 1)

    const expectedHmac = createHmac('sha256', getHmacKey()).update(json).digest('hex')
    const isValid = crypto.timingSafeEqual(
      Buffer.from(receivedHmac, 'hex'),
      Buffer.from(expectedHmac, 'hex')
    )
    if (!isValid) return null

    const payload = JSON.parse(json)

    if (typeof payload.ts !== 'number' || Date.now() - payload.ts > STATE_MAX_AGE_MS) {
      return null
    }

    if (!payload.memberId || !payload.householdId) return null

    return { memberId: payload.memberId, householdId: payload.householdId }
  } catch {
    return null
  }
}

interface MicrosoftTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  token_type: string
  scope: string
}

interface OutlookCalendarEntry {
  id: string
  name: string
  color?: string
  isDefaultCalendar?: boolean
  canEdit?: boolean
}

interface OutlookCalendarListResponse {
  value: OutlookCalendarEntry[]
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const stateParam = searchParams.get('state')
  const errorParam = searchParams.get('error')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  if (errorParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_auth_denied`
    )
  }

  if (!code || !stateParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_auth_missing_params`
    )
  }

  const stateData = verifyState(stateParam)
  if (!stateData) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_auth_invalid_state`
    )
  }

  const { memberId, householdId } = stateData

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_auth_not_authenticated`
    )
  }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('id', memberId)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_auth_forbidden`
    )
  }

  const clientId = process.env.MICROSOFT_CLIENT_ID
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET
  const redirectUri = `${appUrl}/api/calendar-sync/outlook/callback`

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_not_configured`
    )
  }

  // Exchange code for tokens
  let tokens: MicrosoftTokenResponse
  try {
    const tokenRes = await fetch(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          scope: 'Calendars.ReadWrite offline_access',
        }),
      }
    )

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text()
      console.error('Microsoft token exchange failed:', errBody)
      return NextResponse.redirect(
        `${appUrl}/household/settings?error=outlook_token_exchange_failed`
      )
    }

    tokens = await tokenRes.json()
  } catch (err) {
    console.error('Microsoft token exchange error:', err)
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=outlook_token_exchange_failed`
    )
  }

  // Encrypt tokens
  const encryptedAccessToken = encrypt(tokens.access_token)
  const encryptedRefreshToken = tokens.refresh_token
    ? encrypt(tokens.refresh_token)
    : null

  // Fetch calendar list from Microsoft Graph
  let calendars: OutlookCalendarEntry[] = []
  try {
    const calRes = await fetch(
      'https://graph.microsoft.com/v1.0/me/calendars',
      {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    )

    if (calRes.ok) {
      const calData: OutlookCalendarListResponse = await calRes.json()
      calendars = calData.value || []
    } else {
      console.error('Failed to fetch Outlook calendar list:', await calRes.text())
    }
  } catch (err) {
    console.error('Outlook calendar list fetch error:', err)
  }

  // Store calendars in synced_calendars, tokens in synced_calendar_tokens
  for (const cal of calendars) {
    const { data: upsertedCal, error } = await admin.from('synced_calendars').upsert(
      {
        household_id: householdId,
        member_id: memberId,
        provider: 'outlook',
        external_id: cal.id,
        display_name: cal.name,
        color: null,
        is_active: true,
      },
      { onConflict: 'household_id,provider,external_id' }
    ).select('id').single()

    if (error) {
      console.error(`Failed to upsert Outlook calendar ${cal.id}:`, error)
      continue
    }

    if (upsertedCal) {
      await admin.from('synced_calendar_tokens').upsert({
        synced_calendar_id: upsertedCal.id,
        oauth_token: encryptedAccessToken,
        oauth_refresh_token: encryptedRefreshToken,
      }, { onConflict: 'synced_calendar_id' })
    }
  }

  // If no calendars found, store a default entry so tokens are saved
  if (calendars.length === 0) {
    const { data: insertedCal } = await admin.from('synced_calendars').insert({
      household_id: householdId,
      member_id: memberId,
      provider: 'outlook',
      external_id: 'default',
      display_name: 'Outlook Calendar',
      is_active: true,
    }).select('id').single()

    if (insertedCal) {
      await admin.from('synced_calendar_tokens').insert({
        synced_calendar_id: insertedCal.id,
        oauth_token: encryptedAccessToken,
        oauth_refresh_token: encryptedRefreshToken,
      })
    }
  }

  return NextResponse.redirect(
    `${appUrl}/household/settings?success=outlook_connected`
  )
}
