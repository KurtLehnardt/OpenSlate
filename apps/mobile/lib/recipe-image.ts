/**
 * Recipe pictures (issue #170), pure helpers.
 *
 * recipes.image_url holds 'file:<name>' for a picture copied into
 * <documents>/recipe-images/<name>, or null for none. Only the file NAME is
 * stored: the documents folder path changes between installs, so it is
 * resolved at render time (recipe-image-files). Anything else a restored
 * backup might hold (a web address, a path, '..') is treated as no picture;
 * the app never loads a picture from the network.
 *
 * A picked picture is shrunk on the device to MAX_RECIPE_IMAGE_SIDE pixels
 * on its longest side and saved as a JPEG before it is copied.
 */
import { FILE_PREFIX, isSafeRewardImageName } from './reward-image'

/** Folder under the app's documents directory. */
export const RECIPE_IMAGE_DIR = 'recipe-images'

/** Longest side, in pixels, of a stored recipe picture. */
export const MAX_RECIPE_IMAGE_SIDE = 1600

/** JPEG quality of the shrunk copy. */
export const RECIPE_IMAGE_JPEG_QUALITY = 0.85

export const RECIPE_IMAGE_UNREADABLE_MESSAGE = 'That picture could not be read. Choose a different one.'

/** The file name a stored image_url value points at, or null (none, a web address, an unsafe name). */
export function recipeImageFileNameOf(value: string | null | undefined): string | null {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v.startsWith(FILE_PREFIX)) return null
  const name = v.slice(FILE_PREFIX.length)
  return isSafeRewardImageName(name) ? name : null
}

/** The image_url value for a stored file name. Throws on an unsafe name. */
export function buildRecipeImageValue(name: string): string {
  if (!isSafeRewardImageName(name)) throw new Error(`Invalid recipe picture name: ${name}`)
  return `${FILE_PREFIX}${name}`
}

/** Unique stored name for a new picture: '<uniqueId>.jpg' (the copy is always a JPEG). */
export function recipeImageFileName(uniqueId: string): string {
  const name = `${uniqueId}.jpg`
  buildRecipeImageValue(name)
  return name
}

/**
 * Size to shrink a picture of width x height to, or null when it already fits
 * (or has no usable size, which the caller reports as unreadable). The longest
 * side becomes MAX_RECIPE_IMAGE_SIDE; the other follows.
 */
export function recipeImageTarget(width: number, height: number): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  if (Math.max(width, height) <= MAX_RECIPE_IMAGE_SIDE) return null
  const scale = MAX_RECIPE_IMAGE_SIDE / Math.max(width, height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
