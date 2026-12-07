/**
 * Reward pictures (issue #72), pure helpers.
 *
 * rewards.image_url keeps its column and holds one of:
 *   'icon:<key>'   a default icon from REWARD_ICONS
 *   'file:<name>'  a picture copied into <documents>/reward-images/<name>
 *   'https://...'  an address saved by an older version (read, never written)
 *   null           none: shown as the default star
 *
 * Only the file NAME is stored. The documents folder path changes between
 * installs and updates, so it is resolved at render time (reward-image-files).
 */
import type { ComponentProps } from 'react'
import type { MaterialCommunityIcons } from '@expo/vector-icons'

export type RewardIconName = ComponentProps<typeof MaterialCommunityIcons>['name']

export interface RewardIcon {
  key: string
  label: string
  /** MaterialCommunityIcons glyph. */
  icon: RewardIconName
  /** Glyph colour; the circle behind it uses the same colour, faded. */
  color: string
}

/** The default choices, in the order the form shows them. */
export const REWARD_ICONS: readonly RewardIcon[] = [
  { key: 'ice-cream', label: 'Ice cream', icon: 'ice-cream', color: '#DB2777' },
  { key: 'movie-night', label: 'Movie night', icon: 'movie-open', color: '#7C3AED' },
  { key: 'screen-time', label: 'Screen time', icon: 'television-play', color: '#2563EB' },
  { key: 'video-game', label: 'Video game', icon: 'gamepad-variant', color: '#4F46E5' },
  { key: 'toy', label: 'Toy', icon: 'toy-brick', color: '#DC2626' },
  { key: 'outing', label: 'Outing or park', icon: 'tree', color: '#16A34A' },
  { key: 'money', label: 'Money', icon: 'cash', color: '#15803D' },
  { key: 'treat', label: 'Treat or candy', icon: 'candy', color: '#E11D48' },
  { key: 'pizza', label: 'Pizza', icon: 'pizza', color: '#EA580C' },
  { key: 'sleepover', label: 'Sleepover', icon: 'bed', color: '#0891B2' },
  { key: 'book', label: 'Book', icon: 'book-open-variant', color: '#B45309' },
  { key: 'music', label: 'Music', icon: 'music-note', color: '#9333EA' },
  { key: 'bike', label: 'Bike', icon: 'bike', color: '#0D9488' },
  { key: 'pet', label: 'Pet', icon: 'paw', color: '#A16207' },
  { key: 'trophy', label: 'Trophy', icon: 'trophy', color: '#CA8A04' },
  { key: 'star', label: 'Star', icon: 'star', color: '#D97706' },
  { key: 'gift', label: 'Gift', icon: 'gift', color: '#C026D3' },
]

/** What a reward with no picture shows. */
export const DEFAULT_REWARD_ICON: RewardIcon = REWARD_ICONS.find((i) => i.key === 'star')!

export const ICON_PREFIX = 'icon:'
export const FILE_PREFIX = 'file:'

/** Folder under the app's documents directory. */
export const REWARD_IMAGE_DIR = 'reward-images'

/** Largest picture the form accepts. */
export const MAX_REWARD_IMAGE_BYTES = 2 * 1024 * 1024

/** Longest side, in pixels, the form accepts. */
export const MAX_REWARD_IMAGE_SIDE = 4096

/** Extensions the form accepts and the viewer will open (lower case). */
export const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif'] as const
export type ImageExtension = (typeof ALLOWED_IMAGE_EXTENSIONS)[number]

const MIME_EXTENSION: Readonly<Record<string, ImageExtension>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

export const IMAGE_TOO_LARGE_MESSAGE = 'That picture is larger than 2 MB. Choose a smaller one.'
export const IMAGE_DIMENSIONS_MESSAGE = 'That picture is too large (over 4096 pixels on a side). Choose a smaller one.'
export const IMAGE_UNREADABLE_MESSAGE = 'That file could not be read as a picture.'
export const IMAGE_TYPE_MESSAGE = 'Choose a JPG, PNG, GIF, WebP or HEIC picture.'

export type ParsedRewardImage =
  | { kind: 'none' }
  | { kind: 'icon'; key: string; icon: RewardIcon }
  | { kind: 'file'; name: string }
  | { kind: 'url'; url: string }

const NONE: ParsedRewardImage = { kind: 'none' }
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/

export function getRewardIcon(key: string): RewardIcon | undefined {
  return REWARD_ICONS.find((i) => i.key === key)
}

/** Lower-case extension of a file name or path, or null. */
export function imageExtensionOf(name: string): string | null {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name.split(/[\\/]/).pop() ?? '')
  return m ? m[1].toLowerCase() : null
}

export function isAllowedImageExtension(ext: string | null | undefined): ext is ImageExtension {
  return !!ext && (ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext.toLowerCase())
}

/**
 * A stored file name is accepted only if it is a bare name with an allowed
 * image extension. Backups are untrusted input, so 'file:../x' or
 * 'file:a/b.png' must never reach the file system.
 */
export function isSafeRewardImageName(name: string): boolean {
  return SAFE_NAME.test(name) && !name.includes('..') && isAllowedImageExtension(imageExtensionOf(name))
}

/** Read a stored image_url value. Never throws; anything unknown is 'none'. */
export function parseRewardImage(value: string | null | undefined): ParsedRewardImage {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v) return NONE
  if (v.startsWith(ICON_PREFIX)) {
    const key = v.slice(ICON_PREFIX.length)
    const icon = getRewardIcon(key)
    return icon ? { kind: 'icon', key, icon } : NONE
  }
  if (v.startsWith(FILE_PREFIX)) {
    const name = v.slice(FILE_PREFIX.length)
    return isSafeRewardImageName(name) ? { kind: 'file', name } : NONE
  }
  if (/^https?:\/\/\S+$/i.test(v)) return { kind: 'url', url: v }
  return NONE
}

export function buildIconValue(key: string): string {
  if (!getRewardIcon(key)) throw new Error(`Unknown reward icon: ${key}`)
  return `${ICON_PREFIX}${key}`
}

export function buildFileValue(name: string): string {
  if (!isSafeRewardImageName(name)) throw new Error(`Invalid reward picture name: ${name}`)
  return `${FILE_PREFIX}${name}`
}

/** Unique stored name for a picked picture: '<uniqueId>.<ext>' (ext 'jpeg' is kept as 'jpg'). */
export function rewardImageFileName(uniqueId: string, ext: string): string {
  const e = ext.toLowerCase() === 'jpeg' ? 'jpg' : ext.toLowerCase()
  return buildFileValue(`${uniqueId}.${e}`).slice(FILE_PREFIX.length)
}

export interface PickedImageInfo {
  name?: string | null
  size?: number | null
  mimeType?: string | null
}

export type PickedImageCheck = { ok: true; ext: ImageExtension } | { ok: false; error: string }

/** Check a picked file before copying: a common image type and at most 2 MB. */
export function checkPickedImage(info: PickedImageInfo): PickedImageCheck {
  const fromName = imageExtensionOf(info.name ?? '')
  const fromMime = info.mimeType ? MIME_EXTENSION[info.mimeType.toLowerCase()] : undefined
  const ext = isAllowedImageExtension(fromName) ? fromName : fromMime
  if (!ext) return { ok: false, error: IMAGE_TYPE_MESSAGE }
  if (typeof info.size === 'number' && info.size > MAX_REWARD_IMAGE_BYTES) {
    return { ok: false, error: IMAGE_TOO_LARGE_MESSAGE }
  }
  return { ok: true, ext }
}

/** True when `bytes` is within the size cap (used again on the copied file). */
export function isWithinImageSizeCap(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes <= MAX_REWARD_IMAGE_BYTES
}

/** The file name a stored value points at, or null (for icons, urls, none). */
export function rewardImageFileNameOf(value: string | null | undefined): string | null {
  const p = parseRewardImage(value)
  return p.kind === 'file' ? p.name : null
}

/** Error text when a picture is over 4096 pixels on a side or has no usable size, else null. */
export function imageDimensionsError(width: number, height: number): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return IMAGE_UNREADABLE_MESSAGE
  return width > MAX_REWARD_IMAGE_SIDE || height > MAX_REWARD_IMAGE_SIDE ? IMAGE_DIMENSIONS_MESSAGE : null
}
