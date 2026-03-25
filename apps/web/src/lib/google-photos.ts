import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt, decrypt } from '@/lib/crypto'

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const PHOTOS_API = 'https://photoslibrary.googleapis.com/v1'

export async function getActivePhotosToken(memberId: string): Promise<string | null> {
  const admin = createAdminClient()
  const { data: conn } = await admin
    .from('google_drive_connections')
    .select('id, photos_oauth_token, photos_oauth_refresh_token, photos_connected')
    .eq('member_id', memberId)
    .single()

  if (!conn?.photos_connected || !conn.photos_oauth_token) return null

  // Try existing token
  try {
    const token = decrypt(conn.photos_oauth_token)
    // Check what scopes this token actually has
    const tokenInfo = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${token}`)
    if (tokenInfo.ok) {
      const info = await tokenInfo.json()
      console.log('[Google Photos] Token scopes:', info.scope)
      console.log('[Google Photos] Token expires in:', info.expires_in, 'seconds')
    } else {
      console.log('[Google Photos] Token info check failed:', tokenInfo.status)
    }
    const res = await fetch(`${PHOTOS_API}/albums?pageSize=1`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) return token
    console.log('[Google Photos] Token validation failed:', res.status)
  } catch (e) {
    console.log('[Google Photos] Token decrypt/validation error:', e)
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

export async function listGooglePhotosAlbums(token: string, pageToken?: string) {
  const params = new URLSearchParams({ pageSize: '20' })
  if (pageToken) params.set('pageToken', pageToken)
  const res = await fetch(`${PHOTOS_API}/albums?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`Google Photos albums API ${res.status}:`, body)
    throw new Error(`Failed to list albums: ${res.status}`)
  }
  return res.json() as Promise<{
    albums?: Array<{ id: string; title: string; mediaItemsCount: string; coverPhotoBaseUrl: string }>
    nextPageToken?: string
  }>
}

export async function listGooglePhotos(token: string, albumId?: string, pageToken?: string) {
  if (albumId) {
    // Search within album
    const body: Record<string, unknown> = { albumId, pageSize: 25 }
    if (pageToken) body.pageToken = pageToken
    const res = await fetch(`${PHOTOS_API}/mediaItems:search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error('Failed to search photos')
    return res.json()
  } else {
    // List all
    const params = new URLSearchParams({ pageSize: '25' })
    if (pageToken) params.set('pageToken', pageToken)
    const res = await fetch(`${PHOTOS_API}/mediaItems?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) throw new Error('Failed to list photos')
    return res.json()
  }
}

export async function downloadGooglePhoto(token: string, baseUrl: string, width = 2048, height = 2048): Promise<ArrayBuffer> {
  const url = `${baseUrl}=w${width}-h${height}`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error('Failed to download photo')
  return res.arrayBuffer()
}
