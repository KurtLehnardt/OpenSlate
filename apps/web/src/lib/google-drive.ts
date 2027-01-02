import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt, decrypt } from '@/lib/crypto'

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * Decrypts and returns a member's Google Drive OAuth token.
 *
 * `householdId` MUST be a household the caller has already been authorized
 * against. It is re-checked here so that a caller who is authorized for one
 * household can never obtain a token belonging to a member of another. This is
 * defense in depth -- call sites are still responsible for their own authz.
 */
export async function getActiveDriveToken(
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
    .select('id, oauth_token, oauth_refresh_token')
    // Filtering on household_id as well lets the lookup use the UNIQUE
    // (household_id, member_id) index instead of scanning the table; the
    // order of the .eq() calls does not matter. Same rows: the member was
    // checked against householdId above.
    .eq('household_id', householdId)
    .eq('member_id', memberId)
    .single()

  if (!conn) return null

  // Try decrypting existing token
  try {
    const token = decrypt(conn.oauth_token)
    // Validate token by making a simple API call
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) return token
  } catch {
    // Token decryption or validation failed, proceed to refresh
  }

  // Token expired, refresh it
  try {
    const refreshToken = decrypt(conn.oauth_refresh_token)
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

    // Store refreshed token
    await admin
      .from('google_drive_connections')
      .update({ oauth_token: encrypt(data.access_token) })
      .eq('id', conn.id)

    return data.access_token
  } catch {
    return null
  }
}

export async function listGoogleDocs(accessToken: string, pageToken?: string) {
  const params = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.document'",
    fields: 'files(id,name,modifiedTime,iconLink),nextPageToken',
    orderBy: 'modifiedTime desc',
    pageSize: '20',
  })
  if (pageToken) params.set('pageToken', pageToken)

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) throw new Error('Failed to list Google Docs')
  return res.json() as Promise<{
    files: Array<{ id: string; name: string; modifiedTime: string; iconLink?: string }>
    nextPageToken?: string
  }>
}

export async function exportGoogleDocAsText(accessToken: string, docId: string): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docId)}/export?mimeType=text/plain`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (!res.ok) throw new Error('Failed to export Google Doc')
  return res.text()
}
