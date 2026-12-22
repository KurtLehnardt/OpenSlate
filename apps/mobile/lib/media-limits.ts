/**
 * Size limits for the photos and videos people add, in one place.
 *
 * Every import path reads these (photo albums, rewards, recipe pictures and
 * the photo readers for recipe and event import). They are tuned for a wall
 * display on an older device with 2 GB of memory and for sharing files between
 * the household's devices later (docs/specs/household-sync.md,
 * MAX_SYNC_FILE_BYTES, proposed 100 MB). Stored media from before these
 * limits is left as it is.
 */

const MB = 1024 * 1024

/** Longest side, in pixels, of a stored photo or reward picture. Bigger ones are shrunk on import. */
export const MAX_IMAGE_LONG_EDGE = 2048

/** Longest side, in pixels, of a stored recipe picture (it is only ever shown small). */
export const RECIPE_IMAGE_LONG_EDGE = 1600

/** JPEG quality (0 to 1) of every picture that is shrunk and re-encoded. */
export const IMAGE_JPEG_QUALITY = 0.85

/** Largest picture file the app will read at all, before shrinking. */
export const MAX_SOURCE_IMAGE_BYTES = 50 * MB

/** Safety cap on a picture after it was shrunk (a 2048 px JPEG is normally under 2 MB). */
export const MAX_STORED_IMAGE_BYTES = 10 * MB

/** Largest video file one import accepts. Matches the proposed MAX_SYNC_FILE_BYTES, so a video is never "too large to share". */
export const MAX_VIDEO_BYTES = 100 * MB

/** Longest video one import accepts, in seconds. Longer clips are refused, not cut. */
export const MAX_VIDEO_SECONDS = 60

/** Whole megabytes in a byte count, for messages. */
export const megabytes = (bytes: number): number => Math.round(bytes / MB)

export const IMAGE_UNREADABLE_MESSAGE = 'That file could not be read as a picture.'
export const sourceImageTooBigMessage = (): string =>
  `That picture is larger than ${megabytes(MAX_SOURCE_IMAGE_BYTES)} MB. Choose a smaller one.`
export const STORED_IMAGE_TOO_BIG_MESSAGE = 'That picture is still too large after shrinking it. Choose a different one.'
export const videoTooLongMessage = (): string => `Videos can be at most ${MAX_VIDEO_SECONDS} seconds long.`
export const videoTooBigMessage = (): string => `Videos can be at most ${megabytes(MAX_VIDEO_BYTES)} MB.`

/** True when a picked picture file is over the source cap. A missing or odd size is not refused here. */
export function isSourceImageTooBig(bytes: number | null | undefined): boolean {
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > MAX_SOURCE_IMAGE_BYTES
}

/**
 * The size with the longest side at most `maxEdge` and the same aspect ratio
 * (each side at least 1), or null when the picture already fits or has no
 * usable size. Orientation is the caller's: pass the displayed width and height.
 */
export function fitLongEdge(
  width: number,
  height: number,
  maxEdge: number = MAX_IMAGE_LONG_EDGE
): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const longest = Math.max(width, height)
  if (longest <= maxEdge) return null
  const k = maxEdge / longest
  return {
    width: Math.max(1, Math.min(maxEdge, Math.round(width * k))),
    height: Math.max(1, Math.min(maxEdge, Math.round(height * k))),
  }
}
