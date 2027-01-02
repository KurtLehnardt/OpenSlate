'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveDriveToken } from '@/lib/google-drive'
import {
  MEDIA_TIMEOUT_MS,
  downloadGoogleImage,
  importImageType,
  readLimitedBody,
} from '@/lib/google-media-fetch'
import { decrypt } from '@/lib/crypto'
import {
  checkPhotoCount,
  checkUploadSize,
  getEntitlement,
  photoQuota,
} from '@/lib/entitlements'
import type { Media } from '@/types/database'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getAuthUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

async function verifyMembership(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  userId: string,
  requireAdmin = false
) {
  const { data: member } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', userId)
    .single()

  if (!member) return { error: 'You are not a member of this household' }
  if (requireAdmin && member.role !== 'admin') return { error: 'Only admins can perform this action' }
  return { member }
}

// ---------------------------------------------------------------------------
// Albums
// ---------------------------------------------------------------------------

export async function getAlbums(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', albums: [] }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error, albums: [] }

  const { data: albums, error } = await admin
    .from('albums')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })

  if (error) return { error: error.message, albums: [] }

  return { albums: albums ?? [] }
}

export async function createAlbum(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const title = formData.get('title') as string

  if (!title?.trim()) return { error: 'Title is required' }

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const { data: album, error } = await admin
    .from('albums')
    .insert({
      household_id: householdId,
      title: title.trim(),
    })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true, album }
}

export async function updateAlbum(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const albumId = formData.get('albumId') as string
  const title = formData.get('title') as string | null
  const isScreensaverStr = formData.get('is_screensaver') as string | null

  const { data: existingAlbum } = await admin
    .from('albums')
    .select('household_id')
    .eq('id', albumId)
    .single()

  if (!existingAlbum) return { error: 'Album not found' }

  const membership = await verifyMembership(admin, existingAlbum.household_id, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const updateData: Record<string, unknown> = {}
  if (title !== null) updateData.title = title.trim()
  if (isScreensaverStr !== null) updateData.is_screensaver = isScreensaverStr === 'true'

  const { data: album, error } = await admin
    .from('albums')
    .update(updateData)
    .eq('id', albumId)
    .select()
    .single()

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true, album }
}

export async function deleteAlbum(albumId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: existingAlbum } = await admin
    .from('albums')
    .select('household_id')
    .eq('id', albumId)
    .single()

  if (!existingAlbum) return { error: 'Album not found' }

  const membership = await verifyMembership(admin, existingAlbum.household_id, user.id, true)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const { error } = await admin.from('albums').delete().eq('id', albumId)

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true }
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

/**
 * Renditions requested from Supabase Storage's image transformer.
 *
 * `createSignedUrl(path, expiresIn, { transform })` signs a URL against the
 * `/render/image/sign/` endpoint instead of `/object/sign/`, so Storage does
 * the resize and re-encode (WebP, quality 80 by default) and only the small
 * result crosses the wire. The transform parameters are covered by the
 * signature, which is why this cannot be bolted on client-side — the URL has
 * to be signed with the size baked in.
 *
 * Note the plural `createSignedUrls()` accepts only `{ download }` — no
 * transform option exists on it (see @supabase/storage-js `StorageFileApi`).
 * Batching and downscaling are therefore mutually exclusive, and downscaling
 * is worth roughly an order of magnitude more than the saved round trips.
 */
const SCREENSAVER_WIDTH = 1920
const GRID_THUMB_WIDTH = 400

export async function getMedia(householdId: string, albumId?: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', media: [] }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error, media: [] }

  let query = admin
    .from('media')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })

  if (albumId) {
    query = query.eq('album_id', albumId)
  }

  const { data: media, error } = await query

  if (error) return { error: error.message, media: [] }

  // Generate signed URLs in batch (bucket is private)
  const items = media ?? []
  const paths = items.map((m) => m.storage_path)
  const thumbEntries = items
    .map((m, i) => ({ index: i, path: m.thumbnail_path }))
    .filter((e): e is { index: number; path: string } => !!e.path)
  const thumbPaths = thumbEntries.map((e) => e.path)

  const [{ data: signedUrls }, { data: thumbSignedUrls }] = await Promise.all([
    paths.length > 0
      ? admin.storage.from('media').createSignedUrls(paths, 3600)
      : Promise.resolve({ data: [] as { signedUrl: string }[] }),
    thumbPaths.length > 0
      ? admin.storage.from('media').createSignedUrls(thumbPaths, 3600)
      : Promise.resolve({ data: [] as { signedUrl: string }[] }),
  ])

  // Build a map from thumb path to signed URL
  const thumbUrlMap = new Map<string, string>()
  if (thumbSignedUrls) {
    thumbEntries.forEach((entry, i) => {
      const signed = thumbSignedUrls[i]
      if (signed?.signedUrl) thumbUrlMap.set(entry.path, signed.signedUrl)
    })
  }

  /**
   * Rows with no stored `thumbnail_path` used to leave `thumbnailUrl` empty,
   * and the grid fell back to `url` — the full-size original — for a ~160px
   * tile. A 200-photo grid pulled roughly 400 MB instead of roughly 7 MB.
   *
   * Sign a transformed rendition for those instead. Only images: the render
   * endpoint cannot transform a video, and a video without a thumbnail is left
   * with an empty `thumbnailUrl` so the grid draws its placeholder rather than
   * downloading the video file into an <img>.
   */
  const needsDerivedThumb = items.filter(
    (m) => !m.thumbnail_path && !m.google_photos_id && m.type !== 'video'
  )
  const derivedThumbMap = new Map<string, string>()
  await Promise.all(
    needsDerivedThumb.map(async (m) => {
      const { data } = await admin.storage
        .from('media')
        .createSignedUrl(m.storage_path, 3600, {
          transform: { width: GRID_THUMB_WIDTH },
        })
      if (data?.signedUrl) derivedThumbMap.set(m.id, data.signedUrl)
    })
  )

  const mediaWithUrls = items.map((m: any, i: number) => {
    // Google Photos reference — proxy through our thumbnail endpoint
    if (m.google_photos_id && m.google_photos_base_url) {
      return {
        ...m,
        url: `/api/import/google-docs/thumbnail?url=${encodeURIComponent(m.google_photos_base_url + '=w2048-h2048')}`,
        thumbnailUrl: `/api/import/google-docs/thumbnail?url=${encodeURIComponent(m.google_photos_base_url + '=w400-h400-c')}`,
      }
    }
    // Regular Supabase storage file
    return {
      ...m,
      url: signedUrls?.[i]?.signedUrl ?? '',
      thumbnailUrl: m.thumbnail_path
        ? (thumbUrlMap.get(m.thumbnail_path) ?? '')
        : (derivedThumbMap.get(m.id) ?? ''),
    }
  })

  return { media: mediaWithUrls }
}

export async function uploadPhoto(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const file = formData.get('file') as Blob | null
  const householdId = formData.get('householdId') as string
  const albumId = (formData.get('albumId') as string) || null
  const memberId = formData.get('memberId') as string
  const thumbnail = formData.get('thumbnail') as Blob | null
  const mediaType = (formData.get('mediaType') as string) || 'photo'
  const durationStr = formData.get('duration') as string | null
  const duration = durationStr ? parseInt(durationStr, 10) : null

  if (!file) return { error: 'File is required' }
  if (!householdId) return { error: 'Household ID is required' }

  // Tier limits, from the one place they are defined.
  const { effectiveTier: tier } = await getEntitlement(householdId)
  const isVideo = mediaType === 'video'

  if (!photoQuota(tier).unlimited) {
    const { count } = await admin
      .from('media')
      .select('id', { count: 'exact', head: true })
      .eq('household_id', householdId)

    const check = checkPhotoCount(tier, count ?? 0, 1)
    if (!check.allowed) return { error: check.error.message }
  }

  const sizeCheck = checkUploadSize(tier, file.size, isVideo)
  if (!sizeCheck.allowed) return { error: sizeCheck.error.message }

  // MIME type validation
  const allowedImageTypes = ['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/heic', 'image/heif']
  const allowedVideoTypes = ['video/mp4', 'video/webm', 'video/quicktime']

  if (isVideo) {
    if (!file.type?.startsWith('video/') || !allowedVideoTypes.includes(file.type)) {
      return { error: 'Invalid video type. Allowed: MP4, WebM, QuickTime.' }
    }
  } else {
    if (!file.type?.startsWith('image/') || !allowedImageTypes.includes(file.type)) {
      return { error: 'Invalid file type. Only images are allowed.' }
    }
  }

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const uuid = crypto.randomUUID()

  // Determine file extension and content type for storage
  const ext = isVideo
    ? (file.type === 'video/webm' ? 'webm' : 'mp4')
    : 'webp'
  const contentType = isVideo ? file.type : 'image/webp'

  const storagePath = `media/${householdId}/${uuid}.${ext}`
  const thumbPath = `media/${householdId}/thumbs/${uuid}.webp`

  // Upload full file
  const { error: uploadError } = await admin.storage
    .from('media')
    .upload(storagePath, file, { contentType, upsert: false })

  if (uploadError) return { error: uploadError.message }

  // Upload thumbnail
  let thumbnailPath: string | null = null
  if (thumbnail) {
    const { error: thumbError } = await admin.storage
      .from('media')
      .upload(thumbPath, thumbnail, { contentType: 'image/webp', upsert: false })

    if (!thumbError) {
      thumbnailPath = thumbPath
    }
  }

  // Insert media row
  const { data: media, error: insertError } = await admin
    .from('media')
    .insert({
      household_id: householdId,
      type: isVideo ? 'video' : 'photo',
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      file_size_bytes: file.size,
      duration_seconds: isVideo ? duration : null,
      album_id: albumId,
      uploaded_by: memberId || null,
    })
    .select()
    .single()

  if (insertError) return { error: insertError.message }

  revalidatePath('/photos')
  return { success: true, media: media as Media }
}

export async function deletePhoto(mediaId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: media } = await admin
    .from('media')
    .select('*')
    .eq('id', mediaId)
    .single()

  if (!media) return { error: 'Media not found' }

  const membership = await verifyMembership(admin, media.household_id, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // Delete from storage (full + thumb)
  const pathsToDelete = [media.storage_path]
  if (media.thumbnail_path) {
    pathsToDelete.push(media.thumbnail_path)
  }

  await admin.storage.from('media').remove(pathsToDelete)

  // Delete DB row
  const { error } = await admin.from('media').delete().eq('id', mediaId)

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true }
}

export async function assignPhotoToAlbum(mediaId: string, albumId: string | null) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: media } = await admin
    .from('media')
    .select('household_id')
    .eq('id', mediaId)
    .single()

  if (!media) return { error: 'Media not found' }

  const membership = await verifyMembership(admin, media.household_id, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const { data: updated, error } = await admin
    .from('media')
    .update({ album_id: albumId })
    .eq('id', mediaId)
    .select()
    .single()

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true, media: updated }
}

export async function assignPhotosToAlbum(mediaIds: string[], albumId: string | null, householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // Verify all media belong to the same household
  const { data: mediaRows, error: fetchError } = await admin
    .from('media')
    .select('id, household_id')
    .in('id', mediaIds)

  if (fetchError) return { error: fetchError.message }
  if (!mediaRows || mediaRows.length === 0) return { error: 'No media found' }

  const foreignRows = mediaRows.filter((m) => m.household_id !== householdId)
  if (foreignRows.length > 0) return { error: 'Some media do not belong to this household' }

  const { error } = await admin
    .from('media')
    .update({ album_id: albumId })
    .in('id', mediaIds)

  if (error) return { error: error.message }

  revalidatePath('/photos')
  return { success: true, count: mediaRows.length }
}

export async function getScreensaverPhotos(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', photos: [] }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error, photos: [] }

  // Get albums marked as screensaver
  const { data: screensaverAlbums } = await admin
    .from('albums')
    .select('id')
    .eq('household_id', householdId)
    .eq('is_screensaver', true)

  let mediaQuery = admin
    .from('media')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })

  if (screensaverAlbums && screensaverAlbums.length > 0) {
    // Show photos from screensaver-enabled albums
    const albumIds = screensaverAlbums.map((a) => a.id)
    mediaQuery = mediaQuery.in('album_id', albumIds)
  }
  // If no screensaver albums exist, show ALL household photos as fallback

  const { data: media, error } = await mediaQuery

  if (error) return { error: error.message, photos: [] }

  // Attach URLs — use Google Photos baseUrl for references, Supabase signed URLs for uploads
  const photosWithUrls = await Promise.all(
    (media ?? []).map(async (m: any) => {
      // Google Photos reference — use baseUrl with size param
      if (m.google_photos_id && m.google_photos_base_url) {
        const googleUrl = `${m.google_photos_base_url}=w2048-h2048`
        return {
          ...m,
          url: googleUrl,
          // Google does its own sizing; no Supabase transform, nothing to fall
          // back from. Same URL so the client's fallback is a no-op.
          original_url: googleUrl,
          thumbnail_url: `${m.google_photos_base_url}=w400-h400-c`, // cropped thumbnail
        }
      }

      /**
       * Regular Supabase storage file.
       *
       * The screensaver paints `photo.url` as a full-bleed background, so it
       * was streaming the untouched original — a ~2 MB camera JPEG — every
       * time a slide advanced. On a wall display cycling every 30s that is
       * ~17 GB/day, ~518 GB/month, per display: the largest single line in the
       * product's infrastructure cost, against a $7.99/mo plan.
       *
       * `transform: { width: 1920 }` makes Storage serve a WebP downscaled to
       * display width instead, around 200 KB — roughly a tenth of the bytes
       * with no visible difference at viewing distance. `thumbnail_url` is
       * still signed because callers read it, but the screensaver does not
       * render it; a 400px thumbnail stretched across a TV would look awful,
       * so the fix is to shrink the main URL rather than switch to the thumb.
       *
       * Videos are deliberately excluded: `/render/image/` only handles
       * images, and screensaver.tsx feeds `photo.url` straight into a
       * `<video src>`, so transforming it would break playback outright.
       */
      const isVideo = m.type === 'video'

      /**
       * Both URLs are signed, not just the transformed one.
       *
       * Supabase Storage image transformations are a **paid feature** — Pro
       * plan and above. On Free the `/render/image/` endpoint rejects, and
       * since signing is a local-ish operation that succeeds either way, the
       * server cannot tell which case it is in without making a real request.
       * Shipping only the transformed URL would therefore trade a cost problem
       * for a blank wall display on a Free project, which is strictly worse.
       *
       * So the client gets both and swaps to `original_url` if the transformed
       * one fails to load (see PhotoSlide in components/screensaver). That
       * makes the change a pure win on Pro and an exact no-op on Free.
       *
       * Signing costs no egress — it is the fetch that costs — so the second
       * signature is close to free.
       */
      const [{ data: urlData }, { data: originalUrlData }, { data: thumbUrlData }] =
        await Promise.all([
          admin.storage
            .from('media')
            .createSignedUrl(
              m.storage_path,
              3600,
              isVideo ? undefined : { transform: { width: SCREENSAVER_WIDTH } }
            ),
          // Untransformed fallback. Skipped for videos, whose primary URL is
          // already untransformed — nothing to fall back from.
          isVideo
            ? Promise.resolve({ data: null })
            : admin.storage.from('media').createSignedUrl(m.storage_path, 3600),
          m.thumbnail_path
            ? admin.storage.from('media').createSignedUrl(m.thumbnail_path, 3600)
            : Promise.resolve({ data: null }),
        ])

      const url = urlData?.signedUrl ?? null

      return {
        ...m,
        url,
        original_url: originalUrlData?.signedUrl ?? url,
        thumbnail_url: thumbUrlData?.signedUrl ?? null,
      }
    })
  )

  return { photos: photosWithUrls }
}

// ---------------------------------------------------------------------------
// Cloud Import: Google Drive
// ---------------------------------------------------------------------------

export async function importFromGoogleDrive(
  householdId: string,
  memberId: string,
  fileIds: string[]
): Promise<{ imported: number; error?: string }> {
  const user = await getAuthUser()
  if (!user) return { imported: 0, error: 'Not authenticated' }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { imported: 0, error: membership.error }

  // `memberId` selects whose stored Google OAuth token gets decrypted, so it
  // must be the caller's own member record -- not an arbitrary id supplied by
  // the client, which would let any member borrow another member's token.
  const actingMemberId: string | undefined = membership.member?.id
  if (!actingMemberId || (memberId && memberId !== actingMemberId)) {
    return { imported: 0, error: 'You are not a member of this household' }
  }

  // Tier limits, from the one place they are defined.
  const { effectiveTier: driveTier } = await getEntitlement(householdId)

  if (!photoQuota(driveTier).unlimited) {
    const { count } = await admin
      .from('media')
      .select('id', { count: 'exact', head: true })
      .eq('household_id', householdId)

    const check = checkPhotoCount(driveTier, count ?? 0, fileIds.length)
    if (!check.allowed) return { imported: 0, error: check.error.message }
  }

  const accessToken = await getActiveDriveToken(actingMemberId, householdId)
  if (!accessToken) return { imported: 0, error: 'Google Drive not connected' }

  let imported = 0

  for (const fileId of fileIds) {
    try {
      const fileUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`
      const request = {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
      }

      // Get file metadata to determine mime type
      const metaRes = await fetch(`${fileUrl}?fields=name,mimeType,size`, request)
      if (!metaRes.ok) continue
      const meta = await metaRes.json()
      const type = importImageType(meta.mimeType)
      if (!type) continue

      // Download file content
      const dlRes = await fetch(`${fileUrl}?alt=media`, request)
      if (!dlRes.ok) continue
      const bytes = await readLimitedBody(dlRes)
      if (!bytes) continue

      const blob = new Blob([bytes], { type: type.contentType })
      const uuid = crypto.randomUUID()
      const storagePath = `media/${householdId}/${uuid}.${type.extension}`

      // Upload to Supabase Storage
      const { error: uploadError } = await admin.storage
        .from('media')
        .upload(storagePath, blob, {
          contentType: type.contentType,
          upsert: false,
        })
      if (uploadError) continue

      // Insert media record
      const { error: insertError } = await admin
        .from('media')
        .insert({
          household_id: householdId,
          type: 'photo' as const,
          storage_path: storagePath,
          thumbnail_path: null,
          file_size_bytes: blob.size,
          uploaded_by: actingMemberId,
        })

      if (!insertError) imported++
    } catch (err) {
      console.error('Failed to import Drive file %s:', JSON.stringify(fileId), err)
    }
  }

  revalidatePath('/photos')
  return { imported }
}

// ---------------------------------------------------------------------------
// Cloud Import: Google Photos
// ---------------------------------------------------------------------------

export async function importFromGooglePhotos(
  householdId: string,
  memberId: string,
  mediaItems: { id: string; baseUrl: string; filename: string; mimeType: string }[]
): Promise<{ imported: number; error?: string }> {
  const user = await getAuthUser()
  if (!user) return { imported: 0, error: 'Not authenticated' }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { imported: 0, error: membership.error }

  // `memberId` selects whose stored Google OAuth token gets decrypted, so it
  // must be the caller's own member record -- not an arbitrary id supplied by
  // the client, which would let any member borrow another member's token.
  const actingMemberId: string | undefined = membership.member?.id
  if (!actingMemberId || (memberId && memberId !== actingMemberId)) {
    return { imported: 0, error: 'You are not a member of this household' }
  }

  // Tier limits, from the one place they are defined.
  const { effectiveTier: photosTier } = await getEntitlement(householdId)

  if (!photoQuota(photosTier).unlimited) {
    const { count } = await admin
      .from('media')
      .select('id', { count: 'exact', head: true })
      .eq('household_id', householdId)

    const check = checkPhotoCount(photosTier, count ?? 0, mediaItems.length)
    if (!check.allowed) {
      if (check.remaining <= 0) return { imported: 0, error: check.error.message }
      // Partial win: import what fits rather than failing the whole picker
      // selection. This is what the previous inline copy of the arithmetic did.
      mediaItems = mediaItems.slice(0, check.remaining)
    }
  }

  let imported = 0

  // Download photos NOW while the Picker session baseUrls are still valid.
  // Picker API baseUrls are short-lived (~30 min) and can't be refreshed,
  // so we must download and store them at import time.
  // Get the Photos token for authenticated download
  const { getActivePhotosToken } = await import('@/lib/google-photos')
  const token = await getActivePhotosToken(actingMemberId, householdId)

  for (const item of mediaItems) {
    try {
      // Download the photo using the baseUrl (add size param for reasonable quality)
      const downloadUrl = `${item.baseUrl}=d` // =d for original, =w2048-h2048 for sized
      const download = await downloadGoogleImage(downloadUrl, token)
      if (!download.ok && download.reason === 'address') {
        console.error(
          'Google Photos item %s: address not accepted, host %s',
          JSON.stringify(item.id),
          JSON.stringify(download.host)
        )
        continue
      }
      if (!download.ok) {
        console.error(
          'Failed to download Google Photos item %s: %s',
          JSON.stringify(item.id),
          download.status ?? download.reason
        )
        continue
      }

      // The type is the one Google answered with, not the one the client named.
      const blob = new Blob([download.bytes], { type: download.contentType })
      const uuid = crypto.randomUUID()
      const storagePath = `media/${householdId}/${uuid}.${download.extension}`

      const { error: uploadError } = await admin.storage
        .from('media')
        .upload(storagePath, blob, {
          contentType: download.contentType,
          upsert: false,
        })
      if (uploadError) {
        console.error('Failed to upload Google Photos item %s:', JSON.stringify(item.id), uploadError)
        continue
      }

      const { error: insertError } = await admin
        .from('media')
        .insert({
          household_id: householdId,
          type: 'photo' as const,
          storage_path: storagePath,
          thumbnail_path: null,
          file_size_bytes: blob.size,
          uploaded_by: actingMemberId,
        })

      if (!insertError) imported++
    } catch (err) {
      console.error('Failed to import Google Photos item %s:', JSON.stringify(item.id), err)
    }
  }

  revalidatePath('/photos')
  return { imported }
}

/**
 * Refresh expired Google Photos URLs for a household.
 * Called before rendering the screensaver or photo grid.
 * Batches up to 50 IDs per Google Photos API call.
 */
export async function refreshGooglePhotosUrls(
  householdId: string,
  memberId: string
): Promise<{ refreshed: number }> {
  // This is an exported server action and therefore a live HTTP endpoint --
  // it must authenticate and authorize like every other action in this file.
  const user = await getAuthUser()
  if (!user) return { refreshed: 0 }

  const admin = createAdminClient()

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { refreshed: 0 }

  // Never use a member id the client supplied for another household's member:
  // it selects whose stored Google OAuth token gets decrypted below.
  const actingMemberId: string | undefined = membership.member?.id
  if (!actingMemberId || (memberId && memberId !== actingMemberId)) {
    return { refreshed: 0 }
  }

  // Find media with expired or missing Google Photos URLs
  const { data: expired } = await admin
    .from('media')
    .select('id, google_photos_id')
    .eq('household_id', householdId)
    .not('google_photos_id', 'is', null)
    .or(`google_photos_url_expires_at.is.null,google_photos_url_expires_at.lt.${new Date().toISOString()}`)
    .limit(50)

  if (!expired || expired.length === 0) return { refreshed: 0 }

  // Get active Photos token
  const { getActivePhotosToken } = await import('@/lib/google-photos')
  const token = await getActivePhotosToken(actingMemberId, householdId)
  if (!token) return { refreshed: 0 }

  // Batch fetch fresh URLs from Google Photos API
  const ids = expired.map((m: any) => m.google_photos_id).filter(Boolean)
  const res = await fetch('https://photoslibrary.googleapis.com/v1/mediaItems:batchGet?' +
    ids.map((id: string) => `mediaItemIds=${id}`).join('&'), {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!res.ok) return { refreshed: 0 }

  const data = await res.json()
  const results = data.mediaItemResults ?? []
  let refreshed = 0
  const expiresAt = new Date(Date.now() + 55 * 60 * 1000).toISOString()

  for (const result of results) {
    if (result.mediaItem?.baseUrl) {
      const mediaRow = expired.find((m: any) => m.google_photos_id === result.mediaItem.id)
      if (mediaRow) {
        await admin
          .from('media')
          .update({
            google_photos_base_url: result.mediaItem.baseUrl,
            google_photos_url_expires_at: expiresAt,
          } as any)
          .eq('id', mediaRow.id)
        refreshed++
      }
    }
  }

  return { refreshed }
}
