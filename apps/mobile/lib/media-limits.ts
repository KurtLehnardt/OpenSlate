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

/** Longest side, in pixels, of a stored photo or reward picture (the long edge of the largest iPad screen, so a wall photo is not upscaled). Bigger ones are shrunk on import. */
export const MAX_IMAGE_LONG_EDGE = 2732

/** Longest side, in pixels, of a stored recipe picture (it is only ever shown small). */
export const RECIPE_IMAGE_LONG_EDGE = 1600

/** JPEG quality (0 to 1) of every picture that is shrunk and re-encoded. */
export const IMAGE_JPEG_QUALITY = 0.85

/** Largest picture file the app will read at all, before shrinking. */
export const MAX_SOURCE_IMAGE_BYTES = 50 * MB

/**
 * Largest picture, in pixels (width x height), the app will decode. A decode
 * costs 4 bytes a pixel, so 100 MP is about 400 MB: a 48 MP phone photo fits,
 * a 20000 x 20000 flat PNG (a few MB on disk, 1.6 GB decoded) does not.
 */
export const MAX_SOURCE_IMAGE_PIXELS = 100_000_000

/**
 * Safety cap on a reward or recipe picture after it was shrunk (a 2732 px
 * JPEG at 0.85 is normally 1 to 3 MB). Kept under the restore limit for one
 * picture (MAX_ARCHIVE_REWARD_IMAGE_BYTES, 8 MB) so a stored picture can
 * always be restored from a backup.
 */
export const MAX_STORED_IMAGE_BYTES = 6 * MB

/** Largest video file one import accepts. Matches the proposed MAX_SYNC_FILE_BYTES, so a video is never "too large to share". */
export const MAX_VIDEO_BYTES = 100 * MB

/** Longest video one import accepts, in seconds. Longer clips are refused, not cut. */
export const MAX_VIDEO_SECONDS = 60

/**
 * The longest clip any earlier version accepted (120 s). Clips already stored
 * or restored from a backup may be this long, so the screensaver hold ceiling
 * uses this, never MAX_VIDEO_SECONDS.
 */
export const LEGACY_MAX_VIDEO_SECONDS = 120

/** Whole megabytes in a byte count, for messages. */
export const megabytes = (bytes: number): number => Math.round(bytes / MB)

export const IMAGE_UNREADABLE_MESSAGE = 'That file could not be read as a picture.'
export const sourceImageTooBigMessage = (): string =>
  `That picture is larger than ${megabytes(MAX_SOURCE_IMAGE_BYTES)} MB. Choose a smaller one.`
export const sourceImagePixelsMessage = (): string =>
  `That picture is too large (over ${MAX_SOURCE_IMAGE_PIXELS / 1_000_000} megapixels). Choose a smaller one.`
export const storedImageTooBigMessage = (): string =>
  `That picture is still larger than ${megabytes(MAX_STORED_IMAGE_BYTES)} MB after shrinking it. Choose a different one.`
export const videoTooLongMessage = (): string => `Videos can be at most ${MAX_VIDEO_SECONDS} seconds long.`
export const videoTooBigMessage = (): string => `Videos can be at most ${megabytes(MAX_VIDEO_BYTES)} MB.`

/** A picked picture in the app's caches, and the size that the picker gives. Zero or no size: not known. */
export interface PickedPicture {
  uri: string
  width?: number
  height?: number
}

/** The same without what else a picker says of a picture. */
export const pickedPicture = ({ uri, width, height }: PickedPicture): PickedPicture => ({ uri, width, height })

/** True when a picked picture file is over the source cap. A missing or odd size is not refused here. */
export function isSourceImageTooBig(bytes: number | null | undefined): boolean {
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > MAX_SOURCE_IMAGE_BYTES
}

/** True when a picture of this size has more pixels than the app will decode. Unknown sizes are not refused here. */
export function isSourceImageTooManyPixels(width: number | null | undefined, height: number | null | undefined): boolean {
  return (
    typeof width === 'number' && typeof height === 'number' && Number.isFinite(width) && Number.isFinite(height) &&
    width > 0 && height > 0 && width * height > MAX_SOURCE_IMAGE_PIXELS
  )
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
