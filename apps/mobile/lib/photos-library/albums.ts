/**
 * Photos library albums for the screensaver (docs/specs/photos-library-albums.md),
 * pure: what a chosen album is, how a stored list is read back, how a reference
 * finds its album among the albums of this device, and the picker's list.
 *
 * A chosen album is an album REFERENCE, never a copy: `{ kind, id, title, type }`.
 * The id is PhotoKit's identifier on this device. The title and type are kept so
 * that the same album can be found on another device, where the ids differ (a
 * later household album, set by an admin and synced, names its albums this way:
 * matchAlbum with `byTitle`). In this version every device chooses from its own
 * library, matching is by id only, and nothing is synced.
 */

/**
 * The kinds of album a reference can name: a normal album (one the person made,
 * also inside a folder), a smart album (Favorites, Videos, Recents and the like),
 * or a shared iCloud album. expo-media-library lists no shared albums, and it
 * reads only the assets of the person's own library (PHAssetSourceType
 * typeUserLibrary), never those of a shared album, so this version never creates
 * a 'shared-cloud' reference. The type is accepted when read back, so a later
 * version (or the household album of issue #344) can add it without a migration.
 */
export const LIBRARY_ALBUM_TYPES = ['album', 'smart', 'shared-cloud'] as const
export type LibraryAlbumType = (typeof LIBRARY_ALBUM_TYPES)[number]

export interface LibraryAlbumRef {
  kind: 'library'
  /** PhotoKit's album identifier on the device that chose it. */
  id: string
  /** The album's name when it was chosen, for display and to find it on another device. */
  title: string
  type: LibraryAlbumType
}

/**
 * The stand-in album for "Selected Photos" access (iOS 14 and later): iOS then
 * gives an app the photos the person selected and no albums at all, so the
 * picker offers those photos as one album. It plays only while access is
 * limited: with full access it would be the whole library, so it plays nothing.
 */
export const SELECTED_PHOTOS_ID = 'selected-photos'
export const SELECTED_PHOTOS_TITLE = 'Selected photos'
export const SELECTED_PHOTOS_REF: Readonly<LibraryAlbumRef> = Object.freeze({
  kind: 'library',
  id: SELECTED_PHOTOS_ID,
  title: SELECTED_PHOTOS_TITLE,
  type: 'smart',
})

/** Most library albums kept in settings (a family chooses a handful; this bounds a corrupt value). */
export const MAX_LIBRARY_ALBUMS = 50
const MAX_ID_CHARS = 200
const MAX_TITLE_CHARS = 200

/** The list of chosen albums in a stored settings object: each item checked on its own, bad ones dropped, duplicates (by id) dropped. */
export function normalizeAlbumRefs(raw: unknown): LibraryAlbumRef[] {
  if (!Array.isArray(raw)) return []
  const out: LibraryAlbumRef[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (out.length >= MAX_LIBRARY_ALBUMS) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const r = item as Record<string, unknown>
    if (r.kind !== 'library') continue
    if (typeof r.id !== 'string' || r.id === '' || r.id.length > MAX_ID_CHARS) continue
    if (typeof r.title !== 'string' || r.title.length > MAX_TITLE_CHARS) continue
    if (typeof r.type !== 'string' || !(LIBRARY_ALBUM_TYPES as readonly string[]).includes(r.type)) continue
    if (seen.has(r.id)) continue
    seen.add(r.id)
    out.push({ kind: 'library', id: r.id, title: r.title, type: r.type as LibraryAlbumType })
  }
  return out
}

/** An album as the picker and the playlist see it (the fields they need from expo-media-library's Album). */
export interface LibraryAlbum {
  id: string
  title: string
  type: LibraryAlbumType
  /** About how many items it holds (PhotoKit's estimate). */
  count: number
  /** The folder it is in, or null at the top level. */
  folder: string | null
}

/** The album fields expo-media-library reports (folderName is reported on iOS but not in its types). */
export interface NativeAlbumLike {
  id: string
  title?: string | null
  assetCount?: number | null
  type?: string | null
  folderName?: string | null
}

/** Our type for one of expo-media-library's album types, or null for one the screensaver does not offer (moments). Android reports none: an album. */
export function albumTypeOf(type: string | null | undefined): LibraryAlbumType | null {
  if (type === 'smartAlbum') return 'smart'
  if (type === 'album' || type === undefined || type === null) return 'album'
  return null
}

/** The albums to offer: no moments, no empty smart albums (Hidden reads as empty), user albums first (by folder, then name), then smart albums by name. */
export function pickerAlbums(albums: readonly NativeAlbumLike[]): LibraryAlbum[] {
  const out: LibraryAlbum[] = []
  const seen = new Set<string>()
  for (const a of albums) {
    if (!a || typeof a.id !== 'string' || a.id === '' || seen.has(a.id)) continue
    const type = albumTypeOf(a.type)
    if (type === null) continue
    const count = typeof a.assetCount === 'number' && Number.isFinite(a.assetCount) && a.assetCount > 0 ? Math.floor(a.assetCount) : 0
    if (type === 'smart' && count === 0) continue
    seen.add(a.id)
    out.push({ id: a.id, title: (a.title ?? '').trim(), type, count, folder: a.folderName ? a.folderName : null })
  }
  const byName = (x: string, y: string) => x.localeCompare(y, undefined, { sensitivity: 'base' })
  return out.sort((x, y) => {
    if (x.type !== y.type) return x.type === 'album' ? -1 : 1
    const f = byName(x.folder ?? '', y.folder ?? '')
    return f !== 0 ? f : byName(x.title, y.title) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
  })
}

export interface MatchOptions {
  /**
   * Also find an album by title and type when no album has the reference's id. Only for references
   * made on ANOTHER device, where the ids differ (the household album of issue #344). Off by default:
   * on the device that chose an album, a missing id means the album is gone, and another album that
   * happens to share its name (in another folder, say) must not start playing in its place.
   */
  byTitle?: boolean
}

/**
 * The album a reference names among this device's albums: the one with its id.
 * With `byTitle` (references from another device only), failing that, the only one
 * with the same title and type. Null when there is none, or when several share
 * that title and type (picking one would be a guess).
 */
export function matchAlbum<A extends { id: string; title: string; type: LibraryAlbumType }>(
  ref: LibraryAlbumRef,
  albums: readonly A[],
  options: MatchOptions = {}
): A | null {
  const byId = albums.find((a) => a.id === ref.id)
  if (byId || !options.byTitle) return byId ?? null
  const title = ref.title.trim()
  if (title === '') return null
  const same = albums.filter((a) => a.type === ref.type && a.title.trim() === title)
  return same.length === 1 ? same[0] : null
}

/** The reference to store for an album of this device. */
export function refOf(album: Pick<LibraryAlbum, 'id' | 'title' | 'type'>): LibraryAlbumRef {
  return { kind: 'library', id: album.id, title: album.title, type: album.type }
}

/** How many albums the list saved from the picker would hold: the ticked ones, plus the chosen ones the picker does not show (they stay). */
export function pickerSelectionSize(
  chosen: readonly LibraryAlbumRef[],
  shown: readonly Pick<LibraryAlbum, 'id' | 'title' | 'type'>[],
  ticked: ReadonlySet<string>
): number {
  return chosen.filter((r) => !matchAlbum(r, shown)).length + shown.filter((a) => ticked.has(a.id)).length
}

/**
 * The albums of `refs` that were renamed in Photos since they were chosen: their id mapped to the
 * current title (found by id only). Empty when nothing changed. The stored titles are refreshed from
 * this, so the settings show the current name and a later match by title (#344) uses it.
 */
export function renamedTitles(refs: readonly LibraryAlbumRef[], albums: readonly NativeAlbumLike[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const r of refs) {
    const a = albums.find((x) => x && x.id === r.id)
    if (!a || typeof a.title !== 'string') continue
    const title = a.title.trim().slice(0, MAX_TITLE_CHARS)
    if (title !== r.title) out[r.id] = title
  }
  return out
}

/** `list` with the titles in `titles` (by id). The same array when nothing changes. */
export function withTitles(list: readonly LibraryAlbumRef[], titles: Readonly<Record<string, string>>): readonly LibraryAlbumRef[] {
  let changed = false
  const next = list.map((r) => {
    const t = Object.prototype.hasOwnProperty.call(titles, r.id) ? titles[r.id] : undefined
    if (t === undefined || t === r.title) return r
    changed = true
    return { ...r, title: t }
  })
  return changed ? next : list
}

/** `list` without the album `id`. */
export function withoutAlbum(list: readonly LibraryAlbumRef[], id: string): LibraryAlbumRef[] {
  return list.filter((r) => r.id !== id)
}

/**
 * The list to save after the picker: the chosen albums that the picker could not
 * show (not found on this device by id, or the Selected photos album while it was
 * not offered) stay; every album the picker showed is in it exactly when it is ticked.
 * Albums already chosen keep their place; new ones are added at the end, in the
 * picker's order. At most MAX_LIBRARY_ALBUMS.
 */
export function applyPickerSelection(
  chosen: readonly LibraryAlbumRef[],
  shown: readonly Pick<LibraryAlbum, 'id' | 'title' | 'type'>[],
  ticked: ReadonlySet<string>
): LibraryAlbumRef[] {
  const shownById = new Map(shown.map((a) => [a.id, a]))
  const out: LibraryAlbumRef[] = []
  const kept = new Set<string>()
  for (const r of chosen) {
    const album = matchAlbum(r, shown)
    if (!album) {
      out.push(r)
      kept.add(r.id)
      continue
    }
    if (ticked.has(album.id) && !kept.has(album.id)) {
      out.push(refOf(album))
      kept.add(album.id)
    }
  }
  for (const a of shown) if (ticked.has(a.id) && !kept.has(a.id) && shownById.has(a.id)) {
    out.push(refOf(a))
    kept.add(a.id)
  }
  return out.slice(0, MAX_LIBRARY_ALBUMS)
}

/** How a chosen album is described under its name. */
export function albumKindLabel(ref: Pick<LibraryAlbumRef, 'id' | 'type'>): string {
  if (ref.id === SELECTED_PHOTOS_ID) return 'The photos you selected for OpenSlate (shown while Photos access is Selected Photos)'
  if (ref.type === 'smart') return 'Smart album'
  if (ref.type === 'shared-cloud') return 'Shared album'
  return 'Album'
}

/** An album's name for display (an album can be untitled). */
export function albumTitle(title: string): string {
  return title.trim() === '' ? 'Untitled album' : title.trim()
}

/** "1 item", "1,204 items" (photos and videos together). */
export function itemCountLabel(n: number): string {
  const whole = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  return whole === 1 ? '1 item' : `${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} items`
}
