/**
 * Freshness handling for screensaver photo URLs.
 *
 * Every URL the server hands out is a signed URL that expires after one hour
 * (Supabase `createSignedUrl(path, 3600)`, Google Photos `baseUrl`s similarly).
 * A wall display loads the dashboard once and then sits there for days, so the
 * URLs fetched at page load are dead by the time the screensaver first runs.
 */

/**
 * While the screensaver is OFF, refresh once the URLs are this old. Swapping a
 * URL on a slide that is on screen makes the browser reload it (a black flash),
 * so the swap is done when nobody is looking.
 */
export const PHOTO_URL_MAX_AGE_MS = 30 * 60 * 1000

/**
 * While the screensaver is ON, only refresh when the URLs are about to expire
 * (they live one hour): a long idle night must not run out of loadable slides.
 * Re-downloads are bounded by these two ages, not by every poll.
 */
export const PHOTO_URL_HARD_MAX_AGE_MS = 50 * 60 * 1000

export function shouldRefreshPhotoUrls(
  fetchedAt: number,
  now: number,
  screensaverActive = false
): boolean {
  // fetchedAt 0 means "never fetched successfully".
  if (fetchedAt <= 0) return true
  // Clock went backwards: age is unknowable, refresh to be safe.
  if (now < fetchedAt) return true
  const maxAge = screensaverActive ? PHOTO_URL_HARD_MAX_AGE_MS : PHOTO_URL_MAX_AGE_MS
  return now - fetchedAt >= maxAge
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
 * are kept as they are.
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

export function samePhotoSet(prev: { id: string }[], fresh: { id: string }[]): boolean {
  if (prev.length !== fresh.length) return false
  const ids = new Set(prev.map((p) => p.id))
  return fresh.every((p) => ids.has(p.id))
}

export interface ReconcileResult<T> {
  photos: T[]
  /** The photo set changed but could not be applied now; apply it once the screensaver is off. */
  needsReplace: boolean
}

/**
 * Decide how freshly fetched photos replace the current list.
 *
 *  - Same set of ids: merge the new URLs in place (order and position kept).
 *  - Set changed (a photo was added or deleted) and the screensaver is off, or
 *    the list is empty, or `forceReplace`: replace with the fresh list in the
 *    configured order. A deleted photo no longer lingers with a dead URL and a
 *    new one actually appears.
 *  - Set changed while the screensaver is showing: only merge, and report
 *    `needsReplace` so the caller applies the new list when it goes off.
 *    Replacing under a visible slideshow would restart it.
 */
export function reconcilePhotos<T extends RefreshablePhoto>(
  prev: T[],
  fresh: T[],
  opts: { screensaverActive: boolean; forceReplace?: boolean; order: (items: T[]) => T[] }
): ReconcileResult<T> {
  const canReplace = !opts.screensaverActive || prev.length === 0
  if (opts.forceReplace && canReplace) {
    return { photos: opts.order(fresh), needsReplace: false }
  }
  if (samePhotoSet(prev, fresh)) {
    return { photos: mergeFreshPhotoUrls(prev, fresh), needsReplace: false }
  }
  if (canReplace) {
    return { photos: opts.order(fresh), needsReplace: false }
  }
  return { photos: mergeFreshPhotoUrls(prev, fresh), needsReplace: true }
}
