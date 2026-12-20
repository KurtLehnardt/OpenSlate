import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt, decrypt } from '@/lib/crypto'

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * Decrypts and returns a member's Google Photos OAuth token.
 *
 * `householdId` MUST be a household the caller has already been authorized
 * against. It is re-checked here so that a caller who is authorized for one
 * household can never obtain a token belonging to a member of another. This is
 * defense in depth -- call sites are still responsible for their own authz.
 */
export async function getActivePhotosToken(
  memberId: string,
  householdId: string
): Promise<string | null> {
  const admin = createAdminClient()

  if (!memberId || !householdId) return null

  const { data: tokenOwner } = await admin
    .from('members')
    .select('household_id')
    .eq('id', memberId)
    .single()

  if (!tokenOwner || tokenOwner.household_id !== householdId) return null

  const { data: conn } = await admin
    .from('google_drive_connections')
    .select('id, photos_oauth_token, photos_oauth_refresh_token, photos_connected')
    // Filtering on household_id as well lets the lookup use the UNIQUE
    // (household_id, member_id) index instead of scanning the table; the
    // order of the .eq() calls does not matter. Same rows: the member was
    // checked against householdId above.
    .eq('household_id', householdId)
    .eq('member_id', memberId)
    .single()

  if (!conn?.photos_connected || !conn.photos_oauth_token) return null

  // Try existing token
  try {
    const token = decrypt(conn.photos_oauth_token)
    const tokenInfo = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${token}`)
    if (tokenInfo.ok) return token
  } catch {
    // Token invalid or expired — fall through to refresh
  }

  // Refresh
  try {
    const refreshToken = decrypt(conn.photos_oauth_refresh_token)
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    })
    if (!res.ok) return null
    const data = await res.json()
    await admin
      .from('google_drive_connections')
      .update({ photos_oauth_token: encrypt(data.access_token) })
      .eq('id', conn.id)
    return data.access_token
  } catch {
    return null
  }
}

export async function createPickerSession(token: string): Promise<{
  id: string
  pickerUri: string
  expireTime: string
}> {
  const res = await fetch('https://photospicker.googleapis.com/v1/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('Picker session creation failed:', res.status, body)
    throw new Error(`Failed to create picker session: ${res.status}`)
  }
  return res.json()
}

export async function pollPickerSession(token: string, sessionId: string): Promise<{
  id: string
  mediaItemsSet: boolean
}> {
  const res = await fetch(`https://photospicker.googleapis.com/v1/sessions/${sessionId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`Picker poll API ${res.status}:`, body)
    throw new Error('Failed to poll picker session')
  }
  return res.json()
}

export async function getPickerMediaItems(token: string, sessionId: string): Promise<{
  mediaItems: Array<{
    id: string
    type: string
    createTime: string
    mediaFile: {
      baseUrl: string
      mimeType: string
      filename: string
    }
  }>
}> {
  // The Picker API media items endpoint uses dot notation, not slash
  const res = await fetch(`https://photospicker.googleapis.com/v1/mediaItems?sessionId=${sessionId}&pageSize=100`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`Picker mediaItems API ${res.status}:`, body)
    throw new Error(`Failed to get picker media items: ${res.status}`)
  }
  return res.json()
}

export async function downloadGooglePhoto(token: string, baseUrl: string, width = 2048, height = 2048): Promise<ArrayBuffer> {
  const url = `${baseUrl}=w${width}-h${height}`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error('Failed to download photo')
  return res.arrayBuffer()
}
