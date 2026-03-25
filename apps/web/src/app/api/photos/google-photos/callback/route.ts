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

    // Replay protection: reject if older than 10 minutes
    if (typeof payload.ts !== 'number' || Date.now() - payload.ts > STATE_MAX_AGE_MS) {
      return null
    }

    if (!payload.memberId || !payload.householdId) return null

    return { memberId: payload.memberId, householdId: payload.householdId }
  } catch {
    return null
  }
}

interface GoogleTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  token_type: string
  scope: string
}

interface GoogleUserInfo {
  email?: string
  name?: string
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const stateParam = searchParams.get('state')
  const errorParam = searchParams.get('error')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  if (errorParam) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_auth_denied`
    )
  }

  if (!code || !stateParam) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_auth_missing_params`
    )
  }

  // Verify HMAC-signed state
  const stateData = verifyState(stateParam)
  if (!stateData) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_auth_invalid_state`
    )
  }

  const { memberId, householdId } = stateData

  // Authenticate the callback — verify the logged-in user owns the member
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_auth_not_authenticated`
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
      `${appUrl}/photos?error=google_photos_auth_forbidden`
    )
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const redirectUri = `${appUrl}/api/photos/google-photos/callback`

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_not_configured`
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
      console.error('Google Photos token exchange failed:', errBody)
      return NextResponse.redirect(
        `${appUrl}/photos?error=google_photos_token_exchange_failed`
      )
    }

    tokens = await tokenRes.json()
  } catch (err) {
    console.error('Google Photos token exchange error:', err)
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_token_exchange_failed`
    )
  }

  if (!tokens.refresh_token) {
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_no_refresh_token`
    )
  }

  // Encrypt both tokens
  const encryptedAccessToken = encrypt(tokens.access_token)
  const encryptedRefreshToken = encrypt(tokens.refresh_token)

  // Fetch user email for reference
  let googleEmail: string | null = null
  try {
    const userInfoRes = await fetch(
      `https://www.googleapis.com/oauth2/v1/userinfo?access_token=${tokens.access_token}`
    )
    if (userInfoRes.ok) {
      const userInfo: GoogleUserInfo = await userInfoRes.json()
      googleEmail = userInfo.email || null
    }
  } catch (err) {
    console.error('Failed to fetch Google user info:', err)
  }

  // Update or insert photos tokens into google_drive_connections
  // Try update first (row may already exist from Drive connection)
  const { data: existingConn } = await admin
    .from('google_drive_connections')
    .select('id')
    .eq('household_id', householdId)
    .eq('member_id', memberId)
    .single()

  let upsertError: any = null
  if (existingConn) {
    // Row exists — just update the photos columns
    const { error } = await admin
      .from('google_drive_connections')
      .update({
        google_email: googleEmail || undefined,
        photos_oauth_token: encryptedAccessToken,
        photos_oauth_refresh_token: encryptedRefreshToken,
        photos_connected: true,
      } as any)
      .eq('id', existingConn.id)
    upsertError = error
  } else {
    // No row — create with dummy Drive tokens (NOT NULL constraint)
    const { error } = await admin.from('google_drive_connections').insert({
      household_id: householdId,
      member_id: memberId,
      google_email: googleEmail,
      oauth_token: 'placeholder', // Drive token — will be set when Drive is connected
      oauth_refresh_token: 'placeholder',
      photos_oauth_token: encryptedAccessToken,
      photos_oauth_refresh_token: encryptedRefreshToken,
      photos_connected: true,
    } as any)
    upsertError = error
  }

  if (upsertError) {
    console.error('Failed to save google_drive_connections (photos):', upsertError)
    return NextResponse.redirect(
      `${appUrl}/photos?error=google_photos_save_failed`
    )
  }

  return NextResponse.redirect(
    `${appUrl}/photos?success=google_photos_connected`
  )
}
