/**
 * The screensaver entries of Photos library albums (docs/specs/photos-library-albums.md).
 *
 * `libraryPlaylist(refs, port)` is THE seam: "the albums for this screen" is a
 * list of album references, and this turns any such list into playlist entries.
 * Today the list is the device's own choice (settings.libraryAlbums); a later
 * household album, set by an admin and synced, can pass its references to the
 * same function, with `matchByTitle` (matchAlbum then finds an album by title
 * and type where the ids differ).
 *
 * Built for a 2 GB iPad: the assets are read a page at a time, only the few
 * fields an entry needs are kept (ids, uri, kind, length), and the whole list is
 * capped at MAX_LIBRARY_ENTRIES, shared fairly between the albums, newest first.
 * Nothing is decoded or downloaded here: a photo is shown straight from its
 * `ph://` uri by expo-image (at screen size), and a video's file is fetched one
 * ahead by lib/photos-library/prefetch.
 *
 * It never asks for access: without it (or with no albums chosen) it reads
 * nothing and answers an empty list. A failing album is left out; the others
 * still play.
 *
 * An album deleted while it is being read: expo-media-library then reads the
 * WHOLE library for that album id, without an error (getAssetsAsync falls back to
 * all assets when the collection is not found). So after the pages are read the
 * album list is read again, and the entries of any album that is gone are dropped:
 * the screensaver never shows photos nobody chose.
 */
import type { PlaylistEntry } from '../screensaver/playlist'
import { SELECTED_PHOTOS_ID, matchAlbum, pickerAlbums, renamedTitles, type LibraryAlbumRef } from './albums'
import type { LibraryPort, NativeAssetLike } from './native'
import { getLibraryAccess } from './permission'

/** Items read per call. */
export const LIBRARY_PAGE_SIZE = 200

/** The most library items in one playlist, from all library albums together. */
export const MAX_LIBRARY_ENTRIES = 2000

/** The most pages read from one album in one read (an album of long videos, all left out, cannot keep it reading). */
export const MAX_PAGES_PER_ALBUM = 20

/**
 * Longer library videos are left out of the screensaver (they stay in Photos).
 * The same as the slideshow's hold ceiling for a stored video (LEGACY_MAX_VIDEO_SECONDS),
 * so a library video that never reports its end is still moved past in time.
 * The 60 second and 100 MB import limits do not apply: nothing is copied.
 */
export const LIBRARY_MAX_VIDEO_SECONDS = 120

/** How often the albums are read again while the screensaver shows (iCloud Photos may have added photos). Also on return to the foreground. */
export const LIBRARY_REFRESH_MS = 10 * 60_000

/** A return to the foreground reads again only when the last read is older than this (a quick app switch reads nothing). */
export const LIBRARY_FOREGROUND_GAP_MS = 60_000

/** The id prefix of a library entry, so it never matches an imported photo's id. */
export const LIBRARY_ENTRY_PREFIX = 'lib:'

/**
 * Video subtypes left out: slow motion, Cinematic and spatial videos come back from
 * PhotoKit as compositions, which expo-media-library would export as a new copy
 * into the app's cache to play (and the screensaver copies nothing).
 */
export const EXCLUDED_VIDEO_SUBTYPES: readonly string[] = ['highFrameRate', 'videoCinematic', 'spatialMedia']

/**
 * The entry for one asset, or null when the screensaver does not show it: not a
 * photo or video, a video longer than LIBRARY_MAX_VIDEO_SECONDS, or a video of an
 * EXCLUDED_VIDEO_SUBTYPES kind.
 */
export function libraryEntryOf(asset: NativeAssetLike): PlaylistEntry | null {
  if (!asset || typeof asset.id !== 'string' || asset.id === '' || typeof asset.uri !== 'string' || asset.uri === '') return null
  const base = { id: `${LIBRARY_ENTRY_PREFIX}${asset.id}`, fileName: '', caption: null, assetId: asset.id, assetUri: asset.uri }
  if (asset.mediaType === 'photo') return { ...base, kind: 'photo', durationSeconds: null }
  if (asset.mediaType !== 'video') return null
  if (asset.mediaSubtypes?.some((t) => EXCLUDED_VIDEO_SUBTYPES.includes(t))) return null
  const d = typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration >= 0 ? asset.duration : null
  if (d !== null && d > LIBRARY_MAX_VIDEO_SECONDS) return null
  return { ...base, kind: 'video', durationSeconds: d === null ? null : Math.round(d) }
}

/**
 * The PhotoKit album ids to read for `refs` (a null id is the Selected photos
 * stand-in: every item the app may see). With full access each reference finds
 * its album by id (and by title and type too with `matchByTitle`, for references
 * from another device) and Selected photos is ignored (it would be the whole
 * library). With Selected Photos access iOS lists no albums: only Selected photos plays.
 */
export async function resolveAlbumIds(refs: readonly LibraryAlbumRef[], port: LibraryPort, options: { matchByTitle?: boolean } = {}): Promise<(string | null)[]> {
  if (refs.length === 0) return []
  const access = await getLibraryAccess(port)
  if (access === 'limited') return refs.some((r) => r.id === SELECTED_PHOTOS_ID) ? [null] : []
  if (access !== 'full') return []
  const named = refs.filter((r) => r.id !== SELECTED_PHOTOS_ID)
  if (named.length === 0) return []
  let albums
  try {
    albums = pickerAlbums(await port.getAlbums())
  } catch {
    return []
  }
  const ids: string[] = []
  for (const r of named) {
    const a = matchAlbum(r, albums, { byTitle: options.matchByTitle })
    if (a && !ids.includes(a.id)) ids.push(a.id)
  }
  return ids
}

export interface LibraryPlaylistOptions {
  pageSize?: number
  maxEntries?: number
  /** Also match references by title and type (references made on another device: the household album of #344). */
  matchByTitle?: boolean
  /** Called with id -> current title when chosen albums were renamed in Photos (found by id), so the stored titles can be refreshed. */
  onRenamed?: (titles: Record<string, string>) => void
}

/**
 * The playlist entries of the albums `refs` name, read page by page. Empty when
 * nothing is chosen or there is no access. Throws only when the album list cannot
 * be read again after the pages (then nobody can tell whether an album vanished
 * mid-read, so the caller keeps the list it had: createLibraryFeed does).
 */
export async function libraryPlaylist(refs: readonly LibraryAlbumRef[], port: LibraryPort, options: LibraryPlaylistOptions = {}): Promise<PlaylistEntry[]> {
  const pageSize = Math.max(1, options.pageSize ?? LIBRARY_PAGE_SIZE)
  const max = Math.max(0, options.maxEntries ?? MAX_LIBRARY_ENTRIES)
  let albumIds: (string | null)[]
  try {
    albumIds = await resolveAlbumIds(refs, port, { matchByTitle: options.matchByTitle })
  } catch {
    return []
  }
  if (albumIds.length === 0 || max === 0) return []
  const out: PlaylistEntry[] = []
  // Which albums each entry was read from (null: the Selected photos stand-in).
  const sources = new Map<string, Set<string | null>>()
  for (let k = 0; k < albumIds.length; k++) {
    const albumId = albumIds[k]
    // A fair share of what is left, so one huge album (Recents) cannot crowd out a small one; what a small album leaves goes to the next ones.
    const share = Math.max(1, Math.floor((max - out.length) / (albumIds.length - k)))
    let taken = 0
    let pages = 0
    let after: string | undefined
    for (;;) {
      if (out.length >= max || taken >= share || pages >= MAX_PAGES_PER_ALBUM) break
      pages += 1
      let page
      try {
        page = await port.getAssets({ albumId, first: Math.min(pageSize, share - taken, max - out.length), after })
      } catch {
        break // this album stops here; what was read of it still plays
      }
      for (const asset of page.assets) {
        if (out.length >= max || taken >= share) break
        const entry = libraryEntryOf(asset)
        if (!entry) continue
        const from = sources.get(entry.id)
        if (from) {
          from.add(albumId)
          continue
        }
        sources.set(entry.id, new Set([albumId]))
        out.push(entry)
        taken += 1
      }
      if (!page.hasNextPage || page.assets.length === 0 || page.endCursor === after) break
      after = page.endCursor
    }
  }
  if (!albumIds.some((id) => id !== null)) return out
  // Read the album list again: an album deleted during the read was read as the whole library.
  const now = await port.getAlbums()
  const present = new Set(now.map((a) => a?.id))
  const kept = out.filter((e) => [...(sources.get(e.id) ?? [])].some((id) => id === null || present.has(id)))
  if (options.onRenamed) {
    const titles = renamedTitles(refs, now)
    if (Object.keys(titles).length > 0) options.onRenamed(titles)
  }
  return kept
}

/** Same entries in the same order (the library was read again and nothing changed): the slideshow keeps the list it has. */
export function sameEntries(a: readonly PlaylistEntry[], b: readonly PlaylistEntry[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.id !== y.id || x.kind !== y.kind || x.durationSeconds !== y.durationSeconds || x.assetUri !== y.assetUri) return false
  }
  return true
}

export interface LibraryFeedTimers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface LibraryFeed {
  /** Read now, then again every refreshMs. Idempotent. */
  start: () => void
  /** Stop: no timer, and a read still running is ignored. */
  stop: () => void
  /** The app came back to the foreground: read again now (the timer starts over), unless the last read is under LIBRARY_FOREGROUND_GAP_MS old. */
  foreground: () => void
}

/**
 * The library entries while the screensaver shows: read when it starts, every
 * `refreshMs`, and on return to the foreground (at most once a
 * LIBRARY_FOREGROUND_GAP_MS). One timer at most, one read at a time (a read asked
 * for while one runs waits for it), and `onEntries` is called only when the list
 * changed. With no albums chosen it never reads and never arms a timer.
 */
export function createLibraryFeed(deps: {
  refs: readonly LibraryAlbumRef[]
  load: (refs: readonly LibraryAlbumRef[]) => Promise<PlaylistEntry[]>
  onEntries: (entries: PlaylistEntry[]) => void
  /** After every read, changed or not, failed or not (the first one tells the screensaver the library part is known). */
  onSettled?: () => void
  refreshMs?: number
  timers?: LibraryFeedTimers
  now?: () => number
}): LibraryFeed {
  const timers: LibraryFeedTimers = deps.timers ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  }
  const now = deps.now ?? Date.now
  const refreshMs = Math.max(60_000, deps.refreshMs ?? LIBRARY_REFRESH_MS)
  let lastReadAt = -Infinity
  let running = false
  let handle: unknown = null
  let reading = false
  let again = false
  let generation = 0
  let last: PlaylistEntry[] = []

  const clear = () => {
    if (handle !== null) {
      timers.clearTimeout(handle)
      handle = null
    }
  }
  const arm = () => {
    clear()
    if (running) handle = timers.setTimeout(() => {
      handle = null
      read()
    }, refreshMs)
  }
  function read(): void {
    if (!running || deps.refs.length === 0) return
    if (reading) {
      again = true
      return
    }
    reading = true
    lastReadAt = now()
    const mine = generation
    Promise.resolve()
      .then(() => deps.load(deps.refs))
      .catch(() => last)
      .then((entries) => {
        reading = false
        if (mine !== generation || !running) return
        if (!sameEntries(last, entries)) {
          last = entries
          deps.onEntries(entries)
        }
        deps.onSettled?.()
        if (again) {
          again = false
          read()
          return
        }
        arm()
      })
  }
  return {
    start() {
      if (running) return
      running = true
      read()
    },
    stop() {
      running = false
      generation += 1
      reading = false
      again = false
      clear()
    },
    foreground() {
      if (!running || reading || now() - lastReadAt < LIBRARY_FOREGROUND_GAP_MS) return
      clear()
      read()
    },
  }
}
