/**
 * Photos and videos (issue #175), pure helpers.
 *
 * A media row stores a FILE NAME only (media.file_name), never a path or a
 * uri. The file lives in <documents>/photos/<file_name>; the documents folder
 * path changes between installs and updates, so it is resolved at render time
 * (lib/media-files.ts), as reward pictures are (lib/reward-image.ts).
 *
 * Backups are untrusted input, so a name is accepted only when it is a bare
 * name of safe characters with a known extension that matches the media type:
 * 'a/b.jpg', '../x.jpg' or 'x.exe' must never reach the file system. The
 * schema CHECK on media.file_name repeats the character rule as a second line
 * of defence.
 */
import { ALLOWED_IMAGE_EXTENSIONS, imageExtensionOf } from './reward-image'

/** Folder under the app's documents directory. */
export const MEDIA_DIR = 'photos'

export type MediaType = 'photo' | 'video'
export const MEDIA_TYPES: readonly MediaType[] = ['photo', 'video']

/** Photo extensions: the same list reward pictures accept (lower case). */
export const PHOTO_EXTENSIONS = ALLOWED_IMAGE_EXTENSIONS
/** Video extensions (#179), lower case. */
export const VIDEO_EXTENSIONS = ['mov', 'mp4', 'm4v'] as const

/** The same bare-name rule as reward pictures (lib/reward-image.ts): at most 121 characters. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/

export function isMediaType(v: unknown): v is MediaType {
  return v === 'photo' || v === 'video'
}

/** The media type a file extension belongs to, or null for an unknown extension. */
export function mediaTypeOfExtension(ext: string | null | undefined): MediaType | null {
  if (!ext) return null
  const e = ext.toLowerCase()
  if ((PHOTO_EXTENSIONS as readonly string[]).includes(e)) return 'photo'
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(e)) return 'video'
  return null
}

/**
 * True when `name` is safe to join to the photos folder: a bare name (no '/',
 * no '\', no '..', starting with a letter or digit, at most 121 characters)
 * with a photo or video extension. With `type`, the extension must also be of
 * that type (a 'photo' row never names a .mov).
 */
export function isSafeMediaFileName(name: unknown, type?: MediaType): name is string {
  if (typeof name !== 'string' || !SAFE_NAME.test(name) || name.includes('..')) return false
  const kind = mediaTypeOfExtension(imageExtensionOf(name))
  return kind !== null && (type === undefined || kind === type)
}

/**
 * Unique stored name for a picked item: '<uniqueId>.<ext>' ('jpeg' is kept
 * as 'jpg'). Throws when the result is not a safe name (bad id or extension).
 */
export function mediaFileName(uniqueId: string, ext: string): string {
  const e = ext.toLowerCase() === 'jpeg' ? 'jpg' : ext.toLowerCase()
  const name = `${uniqueId}.${e}`
  if (!isSafeMediaFileName(name)) throw new Error(`Invalid media file name: ${name}`)
  return name
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** True for the stored timestamp shape, e.g. 2026-12-05T17:04:11.123Z (a real instant). */
export function isIsoUtc(v: unknown): v is string {
  return typeof v === 'string' && ISO_UTC.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v
}

/**
 * Normalise a taken-at value for storage: a Date, epoch milliseconds or any
 * string Date.parse reads becomes ISO-8601 UTC with millis and Z; null and
 * undefined stay as they are. Throws on anything unreadable.
 */
export function toTakenAt(v: Date | number | string | null | undefined): string | null | undefined {
  if (v === null || v === undefined) return v
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v)
  const iso = Number.isFinite(t) && Math.abs(t) <= 8.64e15 ? new Date(t).toISOString() : null
  // Years outside 0000-9999 format as '+010000-...', which the column CHECK rejects.
  if (!isIsoUtc(iso)) throw new Error(`Invalid taken_at: ${String(v)}`)
  return iso
}

/** Longest caption, in characters (UTF-16 code units, as String.length counts). */
export const MAX_CAPTION_CHARS = 500

/** Most media items one household may hold. Backups refuse more (lib/db/backup.ts), so the repository does too. */
export const MAX_MEDIA_ITEMS = 20_000

/** Days a file stays in photos-trash (lib/media-files.ts) before it is purged. */
export const MEDIA_TRASH_DAYS = 30
