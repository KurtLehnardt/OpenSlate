'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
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

  return { media: media ?? [] }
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

  if (!file) return { error: 'File is required' }
  if (!householdId) return { error: 'Household ID is required' }

  // Server-side file size validation (5 MB limit)
  if (file.size > 5 * 1024 * 1024) {
    return { error: 'File too large. Maximum size is 5MB.' }
  }

  // MIME type validation
  const allowedTypes = ['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/heic', 'image/heif']
  if (!file.type?.startsWith('image/') || !allowedTypes.includes(file.type)) {
    return { error: 'Invalid file type. Only images are allowed.' }
  }

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const uuid = crypto.randomUUID()
  const storagePath = `media/${householdId}/${uuid}.webp`
  const thumbPath = `media/${householdId}/thumbs/${uuid}.webp`

  // Upload full image
  const { error: uploadError } = await admin.storage
    .from('media')
    .upload(storagePath, file, { contentType: 'image/webp', upsert: false })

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
      type: 'photo',
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      file_size_bytes: file.size,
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

  if (!screensaverAlbums || screensaverAlbums.length === 0) {
    return { photos: [] }
  }

  const albumIds = screensaverAlbums.map((a) => a.id)

  const { data: media, error } = await admin
    .from('media')
    .select('*')
    .eq('household_id', householdId)
    .in('album_id', albumIds)
    .order('created_at', { ascending: false })

  if (error) return { error: error.message, photos: [] }

  // Attach public URLs
  const photosWithUrls = (media ?? []).map((m) => {
    const { data: urlData } = admin.storage.from('media').getPublicUrl(m.storage_path)
    const { data: thumbUrlData } = m.thumbnail_path
      ? admin.storage.from('media').getPublicUrl(m.thumbnail_path)
      : { data: null }

    return {
      ...m,
      url: urlData.publicUrl,
      thumbnail_url: thumbUrlData?.publicUrl ?? null,
    }
  })

  return { photos: photosWithUrls }
}
