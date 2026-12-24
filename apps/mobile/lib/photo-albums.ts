/**
 * Albums and captions on the Photos screen (issue #176), pure helpers: input
 * checks, the album delete choices, counts, grid sizing and the copy about
 * backups. No React Native imports, so they run under vitest.
 */
import { spokenDuration } from './video'
import { MAX_CAPTION_CHARS, MEDIA_TRASH_DAYS } from './media'
import { getColumns } from './layout'
import { notHereSentence, photoNotHereQuestion } from './picture-elsewhere'

/** Longest album title, in characters. */
export const MAX_ALBUM_TITLE_CHARS = 60

export type TitleCheck = { ok: true; title: string } | { ok: false; error: string }

/** Trim an album title; it must not be empty or longer than MAX_ALBUM_TITLE_CHARS. Control characters are refused. */
export function validateAlbumTitle(raw: string, existing: readonly string[] = [], currentTitle?: string): TitleCheck {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, error: 'The name cannot contain control characters.' }
  const title = raw.trim().replace(/\s+/g, ' ')
  if (!title) return { ok: false, error: 'Give the album a name.' }
  if (title.length > MAX_ALBUM_TITLE_CHARS) {
    return { ok: false, error: `Use at most ${MAX_ALBUM_TITLE_CHARS} characters for the name.` }
  }
  const key = title.toLowerCase()
  if (key !== currentTitle?.trim().toLowerCase() && existing.some((t) => t.trim().toLowerCase() === key)) {
    return { ok: false, error: 'An album with that name already exists.' }
  }
  return { ok: true, title }
}

export type CaptionCheck = { ok: true; caption: string | null } | { ok: false; error: string }

/** A caption is optional: blank clears it. At most MAX_CAPTION_CHARS characters (as the repository counts them). */
export function validateCaption(raw: string): CaptionCheck {
  const caption = raw.trim()
  if (caption.length > MAX_CAPTION_CHARS) {
    return { ok: false, error: `A caption can be at most ${MAX_CAPTION_CHARS} characters (it has ${caption.length}).` }
  }
  return { ok: true, caption: caption === '' ? null : caption }
}

/** '1 photo', '0 photos', '1,204 photos'. */
export function photoCountLabel(n: number): string {
  return n === 1 ? '1 photo' : `${n.toLocaleString('en-US')} photos`
}

export interface AlbumDeleteChoice {
  key: 'cancel' | 'keep' | 'delete' | 'confirm'
  label: string
  destructive?: boolean
}

export interface AlbumDeletePlan {
  title: string
  message: string
  /** In the order an alert shows them; 'cancel' is always present. */
  choices: AlbumDeleteChoice[]
}

/**
 * What the delete-album alert asks. An empty album just needs a confirm. An
 * album with photos asks whether they move to All photos (the default and the
 * safe choice) or are deleted too (never recoverable from a backup).
 *
 * With household sharing on (section 9, #345 round 2) the deletion reaches every
 * device: the album goes from every device whichever choice is made, and deleted
 * photos go from every device too, so the question says so, and it names the photos
 * whose file is not on this device yet (`notHere`), as the photo delete questions do.
 */
export function planAlbumDelete(
  title: string,
  mediaCount: number,
  opts: { sharingOn?: boolean; notHere?: number; isPad?: boolean } = {}
): AlbumDeletePlan {
  const shared = opts.sharingOn === true
  if (mediaCount <= 0) {
    return {
      title: `Delete "${title}"?`,
      message: shared ? 'The album is empty. It is removed from every device in the household.' : 'The album is empty.',
      choices: [
        { key: 'cancel', label: 'Cancel' },
        { key: 'confirm', label: 'Delete album', destructive: true },
      ],
    }
  }
  if (!shared) {
    return {
      title: `Delete "${title}"?`,
      message:
        `It has ${photoCountLabel(mediaCount)}. Keep them and they move to All photos, ` +
        'or delete them too. Deleted photos are removed from this device and cannot be recovered from a backup. This does not touch your Photos library or iCloud Photos.',
      choices: [
        { key: 'cancel', label: 'Cancel' },
        { key: 'keep', label: 'Keep photos' },
        { key: 'delete', label: `Delete album and ${photoCountLabel(mediaCount)}`, destructive: true },
      ],
    }
  }
  const notHere = Math.max(0, Math.min(opts.notHere ?? 0, mediaCount))
  const away = notHere > 0 ? ` ${notHereSentence({ isPad: opts.isPad === true, count: notHere, total: mediaCount })}` : ''
  return {
    title: `Delete "${title}"?`,
    message:
      `It has ${photoCountLabel(mediaCount)}.${away} The album is removed from every device in the household. ` +
      'Keep the photos and they move to All photos, or delete them too: deleted photos are removed from every device in the household and cannot be recovered from a backup. This does not touch your Photos library or iCloud Photos.',
    choices: [
      { key: 'cancel', label: 'Cancel' },
      { key: 'keep', label: 'Keep photos' },
      { key: 'delete', label: `Delete album and ${photoCountLabel(mediaCount)} everywhere`, destructive: true },
    ],
  }
}

/** Alert text for deleting photos. */
export function photoDeleteMessage(count: number, kind: 'photo' | 'video' = 'photo'): { title: string; message: string } {
  const one = kind === 'video' ? 'video' : 'photo'
  const what = count === 1 ? `this ${one}` : `these ${count} photos`
  return {
    title: count === 1 ? `Delete this ${one}?` : `Delete ${count} photos?`,
    message: `${count === 1 ? 'It is' : 'They are'} removed from this device and cannot be recovered from a backup. Deleting ${what} does not touch your Photos library or iCloud Photos.`,
  }
}

/**
 * The question before deleting photos (one in the viewer, several in the grid). With
 * household sharing on the deletion reaches every device (section 9), so the message says
 * so, and when some of them are not on this device yet it asks first: "This photo is not on
 * this iPhone yet. Delete it on every device?" (photoNotHereQuestion).
 */
export function photoDeleteQuestion(opts: {
  count: number
  kind?: 'photo' | 'video'
  sharingOn: boolean
  /** How many of them have no file on this device. */
  notHere: number
  isPad: boolean
}): { title: string; message: string; confirm: string } {
  if (opts.sharingOn && opts.notHere > 0) {
    return photoNotHereQuestion({ isPad: opts.isPad, kind: opts.kind, count: opts.notHere, total: opts.count })
  }
  const { title, message } = photoDeleteMessage(opts.count, opts.kind)
  if (!opts.sharingOn) return { title, message, confirm: 'Delete' }
  const one = opts.kind === 'video' ? 'video' : 'photo'
  const what = opts.count === 1 ? `This ${one} is` : 'They are'
  return {
    title,
    message: `${what} removed from every device in the household and cannot be recovered from a backup. Deleting does not touch your Photos library or iCloud Photos.`,
    confirm: 'Delete',
  }
}

/** Shown on the Photos screen wherever backups are explained (issue 175 copy requirements; the Include photos option is issue 207). */
export const PHOTOS_STAY_NOTE = 'Photos and videos stay on this device. They are never uploaded.'

/**
 * The same note in a build with household sync (phase 5): Household sharing with Include photos and videos stores
 * them in the household's iCloud, which is its owner's iCloud account (also for an invited parent's photos).
 */
export const PHOTOS_SHARED_NOTE =
  "Photos and videos stay on this device unless Household sharing is on with Include photos and videos: then they are stored in the household's iCloud (its owner's iCloud account) and on its devices. They are never uploaded anywhere else."

/** The note for this build: the sharing wording only in a build with household sync. */
export const photosStayNote = (syncAvailable: boolean): string => (syncAvailable ? PHOTOS_SHARED_NOTE : PHOTOS_STAY_NOTE)
export const PHOTOS_BACKUP_NOTE =
  'Backup files do not include the photos yet, only the albums, captions, dates and file names, until an Include photos option is added. ' +
  `Restoring an older backup keeps photos it does not list for ${MEDIA_TRASH_DAYS} days, in case you restore a newer one.`

export const PHOTO_MISSING_LABEL = 'Photo not on this device'

/** Space between thumbnails, in points. */
export const GRID_GAP = 4
/** Smallest thumbnail edge, in points; the grid fits as many columns as this allows. */
export const MIN_THUMB = 120

export interface GridLayout {
  columns: number
  /** Edge of one square thumbnail (floor, so a row never overflows). */
  size: number
}

/**
 * Square thumbnails filling `width` (the list's width), minThumb or larger.
 * Each cell carries gap / 2 of margin on every side, so a row is
 * columns * (size + gap) wide and never overflows.
 */
export function photoGridLayout(width: number, minThumb = MIN_THUMB, gap = GRID_GAP): GridLayout {
  const w = Number.isFinite(width) && width > 0 ? width : minThumb + gap
  const columns = Math.min(8, Math.max(1, Math.floor(w / (minThumb + gap))))
  return { columns, size: Math.max(1, Math.floor(w / columns - gap)) }
}

/** Album cards per row (cover plus title and count). */
export function albumGridLayout(width: number): GridLayout {
  const w = Number.isFinite(width) && width > 0 ? width : 160
  const gap = 12
  const columns = getColumns(w, 150, 5, gap)
  return { columns, size: Math.max(1, Math.floor((w - gap * (columns - 1)) / columns)) }
}

/** Where a photo in a list goes after a swipe: the index clamped to the list. */
export function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0
  return Math.min(Math.max(Math.floor(index), 0), length - 1)
}

/**
 * The index to show after the item at `removed` left a list of `length`
 * (before the removal): the same place, or the new last item.
 */
export function indexAfterRemoval(removed: number, length: number): number {
  return clampIndex(removed, length - 1)
}

/** Rows drawn first, and rows drawn per batch, in the photo grid (FlatList counts rows, not cells, when numColumns > 1). */
export const GRID_INITIAL_ROWS = 5
export const GRID_BATCH_ROWS = 3

/** Rows needed for `itemCount` cells in `columns` columns. */
export function gridRowCount(itemCount: number, columns: number): number {
  return itemCount <= 0 ? 0 : Math.ceil(itemCount / Math.max(1, columns))
}

/**
 * FlatList getItemLayout for the photo grid. With numColumns > 1 the list
 * asks for the layout of a ROW, so `rowIndex` is a row number, every row is
 * `rowHeight` tall, and the offset is rowHeight * rowIndex (not by cell).
 */
export function gridRowLayout(rowHeight: number, rowIndex: number): { length: number; offset: number; index: number } {
  return { length: rowHeight, offset: rowHeight * rowIndex, index: rowIndex }
}

/**
 * VoiceOver label for a grid cell: 'Photo 3 of 40, taken 12 March 2025, Beach day'.
 * A video says 'Video 3 of 40, 12 seconds, ...' (#179). The date is taken_at,
 * else 'added' with created_at; `index` is 0-based.
 */
export function photoAccessibilityLabel(
  item: { taken_at: string | null; created_at: string; caption: string | null; type?: 'photo' | 'video'; duration_seconds?: number | null },
  index: number,
  total: number,
  locale?: string,
  timeZone?: string
): string {
  const iso = item.taken_at ?? item.created_at
  const d = new Date(iso)
  let date = ''
  if (!Number.isNaN(d.getTime())) {
    try {
      date = d.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone })
    } catch {
      date = ''
    }
  }
  const video = item.type === 'video'
  const parts = [`${video ? 'Video' : 'Photo'} ${index + 1} of ${total}`]
  if (video) {
    const length = spokenDuration(item.duration_seconds)
    if (length) parts.push(length)
  }
  if (date) parts.push(`${item.taken_at ? 'taken' : 'added'} ${date}`)
  const caption = item.caption?.trim()
  if (caption) parts.push(caption)
  return parts.join(', ')
}
