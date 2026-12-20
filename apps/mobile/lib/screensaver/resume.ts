/**
 * Where the slideshow stopped, for the next time the overlay appears (#178).
 *
 * With shuffle off the photos play in a fixed order, and every time the
 * overlay came up it started again at the first one, so the family only ever
 * saw the newest few. Now it resumes at the photo that was showing when it
 * was dismissed. With shuffle on there is nothing to resume (a new order each
 * time), so nothing is kept.
 *
 * One id in memory for the life of the app: no storage, no growth. It is lost
 * on a restart, which just means starting at the first photo.
 */
let lastShownId: string | null = null

export const slideshowResume = {
  /** The photo to start at, or null for the beginning. Always null with shuffle on. */
  startId(shuffle: boolean): string | null {
    return shuffle ? null : lastShownId
  },
  /** Remember the photo on screen (ignored with shuffle on). */
  shown(id: string | null, shuffle: boolean): void {
    if (!shuffle && id !== null) lastShownId = id
  },
  reset(): void {
    lastShownId = null
  },
}
