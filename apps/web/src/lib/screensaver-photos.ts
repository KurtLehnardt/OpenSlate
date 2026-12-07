/**
 * Freshness handling for screensaver photo URLs.
 *
 * Every URL the server hands out is a signed URL that expires after one hour
 * (Supabase `createSignedUrl(path, 3600)`, Google Photos `baseUrl`s similarly).
 * A wall display loads the dashboard once and then sits there for days, so the
 * URLs fetched at page load are dead by the time the screensaver first runs.
 */

/** Refresh well inside the one-hour expiry. */
export const PHOTO_URL_MAX_AGE_MS = 30 * 60 * 1000

export function shouldRefreshPhotoUrls(
  fetchedAt: number,
  now: number,
  maxAgeMs: number = PHOTO_URL_MAX_AGE_MS
): boolean {
  // fetchedAt 0 means "never fetched successfully".
  if (fetchedAt <= 0) return true
  // Clock went backwards: age is unknowable, refresh to be safe.
  if (now < fetchedAt) return true
  return now - fetchedAt >= maxAgeMs
}

interface RefreshablePhoto {
  id: string
  url: string
  original_url: string | null
  thumbnail_url: string | null
}

/**
 * Swap fresh signed URLs into the photos already on screen, keeping their
 * order (and therefore the slideshow position). Photos missing from `fresh`
 * were deleted or moved out of the screensaver album and are kept until the
 * next full fetch rather than yanked mid-slideshow.
 */
export function mergeFreshPhotoUrls<T extends RefreshablePhoto>(prev: T[], fresh: T[]): T[] {
  const byId = new Map(fresh.map((p) => [p.id, p]))
  return prev.map((p) => {
    const f = byId.get(p.id)
    return f
      ? { ...p, url: f.url, original_url: f.original_url, thumbnail_url: f.thumbnail_url }
      : p
  })
}
