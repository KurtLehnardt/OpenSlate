import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt } from '@/lib/crypto'
import crypto, { createHmac } from 'crypto'
import { exchangeAuthCode } from '@/lib/kroger'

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

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const stateParam = searchParams.get('state')
  const errorParam = searchParams.get('error')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || ''

  if (errorParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=kroger_auth_denied`
    )
  }

  if (!code || !stateParam) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=kroger_auth_missing_params`
    )
  }

  // Verify HMAC-signed state
  const stateData = verifyState(stateParam)
  if (!stateData) {
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=kroger_auth_invalid_state`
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
      `${appUrl}/household/settings?error=kroger_auth_not_authenticated`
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
      `${appUrl}/household/settings?error=kroger_auth_forbidden`
    )
  }

  const redirectUri = `${appUrl}/api/grocery/kroger/callback`

  // Exchange code for tokens via Kroger API
  let tokens: { access_token: string; refresh_token: string; expires_in: number }
  try {
    tokens = await exchangeAuthCode(code, redirectUri)
  } catch (err) {
    console.error('Kroger token exchange error:', err)
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=kroger_token_exchange_failed`
    )
  }

  // Encrypt tokens
  const encryptedAccessToken = encrypt(tokens.access_token)
  const encryptedRefreshToken = encrypt(tokens.refresh_token)

  // Upsert into walmart_connections with service_type: 'kroger'
  const { error } = await admin
    .from('walmart_connections')
    .upsert(
      {
        household_id: householdId,
        member_id: memberId,
        oauth_token: encryptedAccessToken,
        oauth_refresh_token: encryptedRefreshToken,
        is_active: true,
        service_type: 'kroger',
      },
      { onConflict: 'household_id,member_id,service_type' }
    )

  if (error) {
    console.error('Failed to store Kroger connection:', error)
    return NextResponse.redirect(
      `${appUrl}/household/settings?error=kroger_connection_save_failed`
    )
  }

  // Also set preferred_delivery_service to 'kroger' in household settings
  const { data: household } = await admin
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  const existingSettings = (household?.settings as Record<string, unknown>) ?? {}
  await admin
    .from('households')
    .update({
      settings: {
        ...existingSettings,
        preferred_delivery_service: 'kroger',
        grocery_connected: true,
      },
    })
    .eq('id', householdId)

  return NextResponse.redirect(
    `${appUrl}/household/settings?success=kroger_connected`
  )
}
